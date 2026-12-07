"""Label Studio PPE projects -> YOLO dataset (and a zip for Colab).

The split is decided by PROJECT, never by random frame:
  test  = every labelled frame of "PPE - test set"   (held out when the frames were taken)
  train = labelled frames of "PPE - training", except
  val   = every 6th block of BLOCK consecutive frames of each recording (smaller
          blocks for short clips, so each one is represented), with the
          frame on each side of a val block left out (a 1-s neighbour is nearly
          the same picture and would make the validation score look better than it is)

Frames that were opened but submitted with no boxes are kept as "nothing to find"
examples. The training project can be partly labelled: only submitted frames are used.

  uv run --project services/edge-service python ml/ppe/build_dataset.py
  uv run --project services/edge-service python ml/ppe/build_dataset.py --zip   # + ppe_r02_colab.zip

The dataset folder symlinks the frames; the zip holds real copies for uploading
to a Colab session (deleted with the runtime). Nothing else leaves ~/vk-data.
"""

from __future__ import annotations

import argparse
import shutil
import sys
import urllib.parse
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from label_studio_setup import CLASSES, DATA_ROOT, FRAME_TIME, LabelStudio  # noqa: E402

TEST_PROJECT = "PPE - test set (label every frame)"
TRAIN_PROJECT = "PPE - training"


def image_path(task: dict) -> Path:
    rel = urllib.parse.parse_qs(urllib.parse.urlparse(task["data"]["image"]).query)["d"][0]
    return DATA_ROOT / rel


def final_annotation(task: dict) -> dict | None:
    done = [a for a in task.get("annotations", []) if not a.get("was_cancelled")]
    return max(done, key=lambda a: a.get("updated_at") or a.get("created_at") or "") if done else None


def yolo_lines(annotation: dict) -> list[str]:
    clamp = lambda x: min(1.0, max(0.0, x))  # noqa: E731
    lines = []
    for r in annotation.get("result", []):
        if r.get("type") != "rectanglelabels":
            continue
        v = r["value"]
        x1, y1 = clamp(v["x"] / 100), clamp(v["y"] / 100)
        x2, y2 = clamp((v["x"] + v["width"]) / 100), clamp((v["y"] + v["height"]) / 100)
        if x2 - x1 < 1e-3 or y2 - y1 < 1e-3:
            continue  # a stray click, not a box
        cls = CLASSES.index(v["rectanglelabels"][0])
        lines.append(f"{cls} {(x1 + x2) / 2:.6f} {(y1 + y2) / 2:.6f} {x2 - x1:.6f} {y2 - y1:.6f}")
    return lines


def labelled(ls: LabelStudio, title: str) -> list[tuple[Path, list[str]]]:
    found = ls.api("GET", "/api/projects?page_size=100")
    rows = found["results"] if isinstance(found, dict) else found
    pid = next((p["id"] for p in rows if p["title"] == title), None)
    if pid is None:
        raise SystemExit(f"Label Studio project not found: {title}")
    tasks = ls.api("GET", f"/api/projects/{pid}/export?exportType=JSON&download_all_tasks=true") or []
    out = []
    for t in tasks:
        ann = final_annotation(t)
        if ann is not None:
            out.append((image_path(t), yolo_lines(ann)))
    return out


def split_train_val(frames: list[tuple[Path, list[str]]], block: int, every: int) -> tuple[list, list, int]:
    by_video: dict[str, list[tuple[float, Path, list[str]]]] = defaultdict(list)
    for img, lines in frames:
        m = FRAME_TIME.match(img.name)
        if m is None:
            raise SystemExit(f"unexpected frame name: {img.name}")
        by_video[m["video"]].append((float(m["t"]), img, lines))
    train, val, dropped = [], [], 0
    for _, items in sorted(by_video.items()):
        items.sort()
        # Short clips (each PPE combination is ~15 frames) get smaller blocks, so every
        # clip, and so every PPE situation, has some validation frames.
        b = min(block, max(2, len(items) // every))
        is_val = [(i // b) % every == every // 2 for i in range(len(items))]
        for i, (_, img, lines) in enumerate(items):
            if is_val[i]:
                val.append((img, lines))
            elif any(0 <= j < len(items) and is_val[j] for j in (i - 1, i + 1)):
                dropped += 1
            else:
                train.append((img, lines))
    return train, val, dropped


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="http://127.0.0.1:8091")
    ap.add_argument("--login", type=Path, default=DATA_ROOT / "label-studio-login.txt")
    ap.add_argument("--out", type=Path, default=DATA_ROOT / "datasets" / "ppe_r02")
    ap.add_argument("--block", type=int, default=6, help="consecutive frames per validation block")
    ap.add_argument("--every", type=int, default=6, help="one validation block in this many")
    ap.add_argument("--zip", action="store_true", help="also write <out>_colab.zip for Colab")
    args = ap.parse_args()

    ls = LabelStudio(args.base, args.login)
    test = labelled(ls, TEST_PROJECT)
    train, val, dropped = split_train_val(labelled(ls, TRAIN_PROJECT), args.block, args.every)
    splits = {"train": train, "val": val, "test": test}
    overlap = {p.name for p, _ in test} & {p.name for p, _ in train + val}
    if overlap:
        raise SystemExit(f"test frames also in training: {sorted(overlap)[:5]}")

    out = args.out.expanduser()
    if out.exists():
        shutil.rmtree(out)
    counts: dict[str, Counter[str]] = defaultdict(Counter)
    for split, items in splits.items():
        (out / "images" / split).mkdir(parents=True, exist_ok=True)
        (out / "labels" / split).mkdir(parents=True, exist_ok=True)
        for img, lines in items:
            (out / "images" / split / img.name).symlink_to(img)
            (out / "labels" / split / f"{img.stem}.txt").write_text("".join(f"{x}\n" for x in lines))
            counts[split]["images"] += 1
            counts[split]["empty"] += not lines
            for x in lines:
                counts[split][CLASSES[int(x.split()[0])]] += 1
    names = "".join(f"  {i}: {c}\n" for i, c in enumerate(CLASSES))
    (out / "data.yaml").write_text(f"path: {out}\ntrain: images/train\nval: images/val\ntest: images/test\nnames:\n{names}")

    print(f"dataset -> {out}  ({dropped} frames next to validation blocks left out)")
    for split in splits:
        c = counts[split]
        print(f"  {split:5}: {c['images']:4} images ({c['empty']:3} empty) | "
              + ", ".join(f"{k} {c[k]}" for k in CLASSES))

    if args.zip:
        archive = out.with_name(f"{out.name}_colab.zip")
        root = out.name
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_STORED) as z:  # JPEGs do not compress
            z.writestr(f"{root}/data.yaml", f"path: /content/{root}\ntrain: images/train\nval: images/val\n"
                                            f"test: images/test\nnames:\n{names}")
            for f in sorted(out.rglob("*")):
                if f.is_file() and f.name != "data.yaml":
                    z.write(f.resolve(), f"{root}/{f.relative_to(out)}")
        print(f"zip -> {archive}  ({archive.stat().st_size / 1e6:.0f} MB)")


if __name__ == "__main__":
    main()
