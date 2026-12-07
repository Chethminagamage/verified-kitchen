"""Creates the PPE labelling projects in the local Label Studio and loads the frames.

Two projects, so test frames can never be mixed into training by accident:
  "PPE - test set (label every frame)"  held-out frames (R02_E01, the end of R02_WORK01, R01_E02)
  "PPE - training"                      every other frame, the most useful first

Frames are PRE-LABELLED with the current PPE model, but only for heads and faces
(hairnet, no_hairnet, mask, no_mask, incorrect_mask), which it already finds
fairly well. Hands are left to the person labelling: the current model misses
the clear plastic gloves this kitchen uses, and wrong glove boxes accepted by
mistake would teach the new model the same error.

  uv run --project services/edge-service --extra vision python ml/ppe/label_studio_setup.py
"""

from __future__ import annotations

import argparse
import http.cookiejar
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

FRAME_TIME = re.compile(r"^(?P<video>.+)_t(?P<t>\d+(\.\d+)?)\.jpg$")

DATA_ROOT = Path("~/vk-data").expanduser()
CLASSES = ["glove", "hairnet", "incorrect_mask", "mask", "no_glove", "no_hairnet", "no_mask"]  # = current model ids
PREDICTION_VERSION = "ppe_yolo26n_best (heads and faces only)"
PRELABEL = {"hairnet", "no_hairnet", "mask", "no_mask", "incorrect_mask"}
COLOURS = {
    "glove": "#2563eb", "no_glove": "#dc2626",
    "hairnet": "#16a34a", "no_hairnet": "#ea580c",
    "mask": "#0891b2", "no_mask": "#c026d3", "incorrect_mask": "#ca8a04",
}
HOTKEYS = {"glove": "1", "no_glove": "2", "hairnet": "3", "no_hairnet": "4", "mask": "5", "no_mask": "6", "incorrect_mask": "7"}

LABEL_CONFIG = """<View>
  <Header value="Each HAND: 1 glove (clear plastic counts) / 2 no_glove (bare hand). Each HEAD: 3 hairnet / 4 no_hairnet (bare hair or a cap). Each FACE: 5 mask / 6 no_mask / 7 incorrect_mask (below the nose or on the chin). Box only people clearly visible near the counter; skip blurry background people. Hand hidden or too small? Leave it out."/>
  <Image name="image" value="$image" zoom="true" zoomControl="true" rotateControl="false"/>
  <RectangleLabels name="label" toName="image">
{labels}
  </RectangleLabels>
</View>"""


class LabelStudio:
    def __init__(self, base: str, login_file: Path) -> None:
        self.base = base
        creds = dict(line.strip().split("=", 1) for line in login_file.read_text().splitlines() if "=" in line)
        self.jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        page = self.op.open(f"{base}/user/login/").read().decode()
        csrf = re.search(r'name="csrfmiddlewaretoken" value="([^"]+)"', page)
        if csrf is None:
            raise SystemExit("Label Studio login page not recognised")
        form = {"csrfmiddlewaretoken": csrf.group(1), "email": creds["email"], "password": creds["password"]}
        self.op.open(urllib.request.Request(f"{base}/user/login/", data=urllib.parse.urlencode(form).encode(),
                                            headers={"Referer": f"{base}/user/login/"}))
        if not any(c.name == "sessionid" for c in self.jar):
            raise SystemExit("Label Studio login failed (check ~/vk-data/label-studio-login.txt)")

    def api(self, method: str, path: str, body: object | None = None) -> object:
        csrf = next((c.value for c in self.jar if c.name == "csrftoken"), "")
        req = urllib.request.Request(
            f"{self.base}{path}", method=method,
            data=None if body is None else json.dumps(body).encode(),
            headers={"Content-Type": "application/json", "X-CSRFToken": csrf, "Referer": f"{self.base}/"},
        )
        raw = self.op.open(req).read()
        return json.loads(raw) if raw else None

    def project(self, title: str, description: str, sampling: str) -> int:
        found = self.api("GET", "/api/projects?page_size=100")
        rows = found["results"] if isinstance(found, dict) else found
        labels = "\n".join(
            f'    <Label value="{c}" background="{COLOURS[c]}" hotkey="{HOTKEYS[c]}"/>'
            for c in sorted(CLASSES, key=lambda c: HOTKEYS[c])
        )
        body = {"title": title, "description": description, "label_config": LABEL_CONFIG.replace("{labels}", labels),
                "sampling": sampling, "show_collab_predictions": True,
                # Frames open with the pre-labels already in place, ready to correct.
                "model_version": PREDICTION_VERSION}
        for p in rows:
            if p["title"] == title:
                self.api("PATCH", f"/api/projects/{p['id']}", body)
                return int(p["id"])
        return int(self.api("POST", "/api/projects", body)["id"])

    def allow_local_files(self, project: int, folder: Path) -> None:
        """Registers the frame folder with the project (needed to serve local files); no sync, no copying."""
        existing = self.api("GET", f"/api/storages/localfiles?project={project}") or []
        if any(s.get("path") == str(folder) for s in existing):
            return
        self.api("POST", "/api/storages/localfiles", {
            "project": project, "title": "Camera frames", "path": str(folder),
            "regex_filter": r".*\.jpg$", "use_blob_urls": True,
        })

    def reset(self, project: int) -> None:
        """Deletes the project's frames, refusing if anything has been labelled."""
        p = self.api("GET", f"/api/projects/{project}")
        if p.get("num_tasks_with_annotations") or p.get("total_annotations_number"):
            raise SystemExit(f"project {project} already has labels; not resetting it")
        self.api("DELETE", f"/api/projects/{project}/tasks/")

    def existing_images(self, project: int) -> set[str]:
        tasks = self.api("GET", f"/api/projects/{project}/export?exportType=JSON&download_all_tasks=true") or []
        return {t["data"]["image"] for t in tasks}


def prelabel(model, image: Path, conf: float) -> list[dict]:
    r = model.predict(str(image), imgsz=1280, conf=conf, verbose=False)[0]
    h, w = r.orig_shape
    out = []
    for i, box in enumerate(r.boxes):
        name = model.names[int(box.cls)]
        if name not in PRELABEL:
            continue
        x1, y1, x2, y2 = (float(v) for v in box.xyxy[0])
        out.append({
            "id": f"p{i}", "from_name": "label", "to_name": "image", "type": "rectanglelabels",
            "original_width": w, "original_height": h, "image_rotation": 0, "score": float(box.conf),
            "value": {"x": 100 * x1 / w, "y": 100 * y1 / h, "width": 100 * (x2 - x1) / w,
                      "height": 100 * (y2 - y1) / h, "rotation": 0, "rectanglelabels": [name]},
        })
    return out


def r01_frames_at_counter(images: list[Path], detector: str, background_every: float) -> list[Path]:
    """R01 frames were taken for the food-prep model; keep those with someone at the
    counter, plus one frame per `background_every` seconds of each recording otherwise.
    The person check is cached next to the frames."""
    import sys

    import cv2

    sys.path.insert(0, str(Path(__file__).parent))
    from people import CounterWatcher

    cache_file = DATA_ROOT / "frames" / "at_counter_cache.json"
    cache = json.loads(cache_file.read_text()) if cache_file.exists() else {}
    watcher = None
    for img in images:
        if img.name not in cache:
            watcher = watcher or CounterWatcher(detector)
            cache[img.name] = watcher.at_counter(cv2.imread(str(img)))
    cache_file.write_text(json.dumps(cache, indent=0))

    kept, last_background = [], {}
    for img in sorted(images, key=lambda p: (FRAME_TIME.match(p.name)["video"], float(FRAME_TIME.match(p.name)["t"]))):
        m = FRAME_TIME.match(img.name)
        video, t = m["video"], float(m["t"])
        if cache[img.name]:
            kept.append(img)
        elif t - last_background.get(video, -1e9) >= background_every:
            kept.append(img)
            last_background[video] = t
    return kept


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="http://127.0.0.1:8091")
    ap.add_argument("--login", type=Path, default=DATA_ROOT / "label-studio-login.txt")
    ap.add_argument("--model", type=Path, default=Path("services/edge-service/models/ppe_yolo26n_best.pt"))
    ap.add_argument("--conf", type=float, default=0.35)
    ap.add_argument("--detector", default=str(DATA_ROOT / "models" / "yolo11n.pt"))
    ap.add_argument("--background-every", type=float, default=15.0)
    ap.add_argument("--reset", action="store_true", help="replace the frames of projects that have no labels yet")
    args = ap.parse_args()

    from ultralytics import YOLO

    model = YOLO(str(args.model))
    if [model.names[i] for i in range(len(model.names))] != CLASSES:
        raise SystemExit(f"unexpected model classes: {model.names}")

    frames = DATA_ROOT / "frames"
    # Training order: the new close-up PPE combinations first, then the normal work, then R01.
    priority = lambda p: (0 if "_P01_" in p.name else 1 if p.name.startswith("R02") else 2, p.name)  # noqa: E731
    r01_test = r01_frames_at_counter(sorted((frames / "test").glob("R01_E02_*.jpg")), args.detector, args.background_every)
    r01_train = r01_frames_at_counter(sorted((frames / "pool").glob("R01_*.jpg")), args.detector, args.background_every)
    sets = {
        "test": sorted([*(frames / "ppe" / "test").glob("*.jpg"), *r01_test]),
        "train": sorted([*(frames / "ppe" / "train").glob("*.jpg"), *r01_train], key=priority),
    }
    ls = LabelStudio(args.base, args.login)
    projects = {
        "test": ls.project("PPE - test set (label every frame)",
                           "Held-out frames: never used for training. Label EVERY frame so the accuracy figures are honest.",
                           "Sequential sampling"),
        "train": ls.project("PPE - training",
                            "Training frames, most useful first (R02 close-ups, then R02 work, then R01).",
                            "Sequential sampling"),
    }
    for split, images in sets.items():
        pid = projects[split]
        if args.reset:
            ls.reset(pid)
        ls.allow_local_files(pid, frames)
        have = ls.existing_images(pid)
        tasks = []
        for img in images:
            url = "/data/local-files/?d=" + urllib.parse.quote(str(img.relative_to(DATA_ROOT)))
            if url in have:
                continue
            tasks.append({"data": {"image": url, "video": img.name.split("_t")[0]},
                          "predictions": [{"model_version": PREDICTION_VERSION,
                                           "result": prelabel(model, img, args.conf)}]})
        for i in range(0, len(tasks), 100):
            ls.api("POST", f"/api/projects/{pid}/import", tasks[i:i + 100])
        print(f"{split:<5} project {pid}: {len(tasks)} new frames imported ({len(have)} already there)")


if __name__ == "__main__":
    main()
