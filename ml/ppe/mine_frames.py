"""Find more training frames for a rare PPE class (default: no_mask) in the footage.

Scans the TRAINING part of each recording every --step seconds with the current
PPE model and keeps the frames where it sees the class (low confidence on purpose:
the point is to find candidates, a person labels them). Never touches held-out time:
  * recordings in --test-videos are skipped entirely (R01_E02, R02_E01), and
  * in recordings that were split by time (~/vk-data/frames/ppe/manifest.json),
    nothing after the last training frame is used.
Frames within --near seconds of an existing frame are skipped (nearly the same
picture), and the kept frames are at least --gap seconds apart.

Saves 1280x720 JPEGs to ~/vk-data/frames/ppe/train like the other frames; then
`label_studio_setup.py` imports them into "PPE - training" (after the frames
already there).

  uv run --project services/edge-service --extra vision python ml/ppe/mine_frames.py \\
      --videos ~/vk-data/raw_videos/R01/R01_WORK0*.mp4 ~/vk-data/raw_videos/R02/R02_WORK01.mp4
"""

from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict
from pathlib import Path

import cv2

DATA_ROOT = Path("~/vk-data").expanduser()
FRAME_TIME = re.compile(r"^(?P<video>.+)_t(?P<t>\d+(\.\d+)?)\.jpg$")
OUT_SIZE = (1280, 720)


def existing_times() -> dict[str, list[float]]:
    times: dict[str, list[float]] = defaultdict(list)
    for img in (DATA_ROOT / "frames").rglob("*.jpg"):
        m = FRAME_TIME.match(img.name)
        if m:
            times[m["video"]].append(float(m["t"]))
    return times


def training_limits() -> dict[str, float]:
    """For recordings split by time: the last moment that may be used for training."""
    manifest = DATA_ROOT / "frames" / "ppe" / "manifest.json"
    limits: dict[str, float] = {}
    tested: set[str] = set()
    for f in json.loads(manifest.read_text()) if manifest.exists() else []:
        if f["split"] == "train":
            limits[f["video"]] = max(limits.get(f["video"], 0.0), f["t"])
        else:
            tested.add(f["video"])
    return {v: t for v, t in limits.items() if v in tested}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--videos", nargs="+", type=Path, required=True)
    ap.add_argument("--model", type=Path, default=Path("services/edge-service/models/ppe_yolo26n_best.pt"))
    ap.add_argument("--classes", nargs="+", default=["no_mask"])
    ap.add_argument("--conf", type=float, default=0.2)
    ap.add_argument("--step", type=float, default=0.5, help="seconds between scanned frames")
    ap.add_argument("--near", type=float, default=1.5, help="skip frames this close to an existing frame (s)")
    ap.add_argument("--gap", type=float, default=4.0, help="minimum time between kept frames (s)")
    ap.add_argument("--max-per-video", type=int, default=40)
    ap.add_argument("--test-videos", nargs="*", default=["R01_E02", "R02_E01"])
    ap.add_argument("--out", type=Path, default=DATA_ROOT / "frames" / "ppe" / "train")
    args = ap.parse_args()

    from ultralytics import YOLO

    model = YOLO(str(args.model))
    wanted = {i for i, n in model.names.items() if n in args.classes}
    have, limits = existing_times(), training_limits()
    args.out.mkdir(parents=True, exist_ok=True)
    total = 0
    for video in sorted(v.expanduser() for v in args.videos):
        name = video.stem
        if name in args.test_videos or name == "test":
            print(f"{name:<14} skipped (held out)")
            continue
        cap = cv2.VideoCapture(str(video))
        fps = cap.get(cv2.CAP_PROP_FPS) or 15.0
        stride = max(1, round(args.step * fps))
        limit = limits.get(name, float("inf"))
        candidates: list[tuple[float, float]] = []  # (score, t)
        i = 0
        while True:
            if i % stride:
                if not cap.grab():
                    break
                i += 1
                continue
            ok, frame = cap.read()
            if not ok:
                break
            t = round(i / fps, 1)
            i += 1
            if t > limit:
                break
            if any(abs(t - e) < args.near for e in have[name]):
                continue
            r = model.predict(frame, imgsz=1280, conf=args.conf, verbose=False)[0]
            scores = [float(b.conf) for b in r.boxes if int(b.cls) in wanted]
            if scores:
                candidates.append((max(scores), t))
        kept: list[float] = []
        for score, t in sorted(candidates, reverse=True):
            if len(kept) >= args.max_per_video:
                break
            if all(abs(t - k) >= args.gap for k in kept):
                kept.append(t)
        for t in kept:  # read the chosen frames again (keeping every candidate in memory would not fit)
            cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
            ok, frame = cap.read()
            if ok:
                cv2.imwrite(str(args.out / f"{name}_t{t:06.1f}.jpg"),
                            cv2.resize(frame, OUT_SIZE, interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 92])
        cap.release()
        total += len(kept)
        print(f"{name:<14} {len(candidates):4d} candidate frames, kept {len(kept)}"
              + (f" (training part ends at {limit:.0f}s)" if limit != float('inf') else ""))
    print(f"total {total} new frames -> {args.out}")


if __name__ == "__main__":
    main()
