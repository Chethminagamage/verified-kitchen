"""Live detection preview for demonstrations: the models' boxes on screen, nothing stored or sent.

Green box = compliant (glove, hairnet, mask, clean surface); red = breach. The side panel
applies the live evidence rule to the current frame: a negative class wins (one bare hand
is a breach) and an item not seen is "not seen", never a violation. The real system then
decides per 5-second window; this preview shows the per-frame detections behind that.

Run with the edge service's environment (Mac Terminal):
  cd ~/Verified-Kitchen/services/edge-service
  .venv/bin/python ../../ml/ppe/live_preview.py                # Mac camera
  .venv/bin/python ../../ml/ppe/live_preview.py --source rtsp  # IP camera (VK_RTSP_URL in .env)
  .venv/bin/python ../../ml/ppe/live_preview.py --source ~/vk-data/demo/demo_full_r01_r02.mp4
Options: --ppe-only (skip the food-prep model). Press Q or Esc in the window to quit.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

import cv2
from dotenv import dotenv_values
from ultralytics import YOLO

EDGE = Path(__file__).resolve().parents[2] / "services" / "edge-service"
sys.path.insert(0, str(EDGE / "src"))
from edge_service.vision.capture import LatestFrameCamera

GREEN, RED, GREY, WHITE = (60, 170, 40), (40, 40, 220), (150, 150, 150), (255, 255, 255)
GOOD = {"glove", "hairnet", "mask", "clean_surface"}
NAMES = {"glove": "glove", "no_glove": "NO GLOVE", "hairnet": "hairnet", "no_hairnet": "NO HAIRNET",
         "mask": "mask", "no_mask": "NO MASK", "incorrect_mask": "MASK BELOW NOSE",
         "clean_surface": "clean surface", "dirty_surface": "DIRTY SURFACE", "food_waste": "FOOD WASTE"}
FONT = cv2.FONT_HERSHEY_SIMPLEX
WIDTH = 1280  # display width; height follows the camera's aspect ratio


def text(img, s, org, scale=0.55, col=WHITE, thick=1):
    cv2.putText(img, s, org, FONT, scale, col, thick, cv2.LINE_AA)


def detect(models, frame):
    found = []
    for model, conf in models:
        r = model.predict(frame, imgsz=640, conf=conf, verbose=False)[0]
        for (x1, y1, x2, y2), c, p in zip(r.boxes.xyxy.tolist(), r.boxes.cls.tolist(), r.boxes.conf.tolist(), strict=True):
            found.append((r.names[int(c)], p, int(x1), int(y1), int(x2), int(y2)))
    return found


def draw_boxes(img, found):
    for name, p, x1, y1, x2, y2 in found:
        col = GREEN if name in GOOD else RED
        cv2.rectangle(img, (x1, y1), (x2, y2), col, 3 if name.endswith("surface") else 2)
        label = f"{NAMES.get(name, name)} {p:.0%}"
        (tw, th), _ = cv2.getTextSize(label, FONT, 0.6, 1)
        y = y1 if y1 >= 34 + th + 8 else max(y1, 34) + th + 8  # inside the box when the top bar would hide it
        cv2.rectangle(img, (x1, y - th - 8), (x1 + tw + 8, y), col, -1)
        text(img, label, (x1 + 4, y - 5), 0.6)


def verdicts(found, with_food):
    seen = {n for n, *_ in found}

    def item(good, bads):
        bad = [b for b in bads if b in seen]
        if bad:
            return ("BELOW NOSE" if bad == ["incorrect_mask"] else "NOT WORN"), RED
        return ("worn", GREEN) if good in seen else ("not seen", GREY)

    rows = [("Personal hygiene", None), ("Gloves", item("glove", ["no_glove"])),
            ("Hairnet", item("hairnet", ["no_hairnet"])), ("Mask", item("mask", ["no_mask", "incorrect_mask"]))]
    if with_food:
        surface = (("DIRTY", RED) if "dirty_surface" in seen else ("clean", GREEN) if "clean_surface" in seen
                   else ("not seen", GREY))
        waste = ("ON COUNTER", RED) if "food_waste" in seen else ("none seen", GREEN)
        rows += [("Food preparation", None), ("Cutting board", surface), ("Food waste", waste)]
    return rows


def panel(img, rows):
    w = 290
    x0, y0 = img.shape[1] - w - 10, 44
    h = 34 + 26 * len(rows)
    overlay = img.copy()
    cv2.rectangle(overlay, (x0, y0), (x0 + w, y0 + h), (25, 25, 25), -1)
    cv2.addWeighted(overlay, 0.78, img, 0.22, 0, img)
    text(img, "System reading of this frame", (x0 + 10, y0 + 22), 0.52)
    y = y0 + 22
    for label, v in rows:
        y += 26
        if v is None:
            text(img, label.upper(), (x0 + 10, y), 0.45, (200, 200, 200))
            continue
        status, col = v
        text(img, label, (x0 + 22, y), 0.52)
        cv2.circle(img, (x0 + 150, y - 5), 6, col, -1)
        text(img, status, (x0 + 163, y), 0.52, col if col != GREY else (190, 190, 190), 1 if col == GREY else 2)


def bars(img, title, ms):
    H, W = img.shape[:2]
    cv2.rectangle(img, (0, 0), (W, 34), (20, 20, 20), -1)
    text(img, title, (12, 23), 0.6)
    s = f"{ms:.0f} ms per frame (Apple Neural Engine)"
    (tw, _), _ = cv2.getTextSize(s, FONT, 0.5, 1)
    text(img, s, (W - tw - 12, 23), 0.5, (200, 200, 200))
    cv2.rectangle(img, (0, H - 30), (W, H), (20, 20, 20), -1)
    text(img, "Green = compliant   Red = breach   % = model confidence   |   live preview: nothing is saved or sent"
              "   |   Q to quit", (12, H - 10), 0.45, (220, 220, 220))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", default="0", help="'0' = Mac camera, 'rtsp' = IP camera from .env, or a video file")
    ap.add_argument("--ppe-only", action="store_true", help="run only the PPE model")
    ap.add_argument("--headless", type=int, metavar="N", help=argparse.SUPPRESS)  # test: N frames, no window
    args = ap.parse_args()

    if args.source == "rtsp":
        url = dotenv_values(EDGE / ".env").get("VK_RTSP_URL")
        if not url:
            sys.exit("VK_RTSP_URL is not set in services/edge-service/.env")
        source: int | str = url
        title = "Verified Kitchen - live detection (IP camera)"
    elif args.source.isdigit():
        source, title = int(args.source), "Verified Kitchen - live detection (Mac camera)"
    else:
        source = os.path.expanduser(args.source)
        if not os.path.exists(source):
            sys.exit(f"no such file: {source}")
        title = f"Verified Kitchen - detection on {os.path.basename(source)}"
    mirror = isinstance(source, int)  # a selfie view feels natural on a laptop camera

    models = [(YOLO(str(EDGE / "models" / "ppe_yolo26n_r02.mlpackage"), task="detect"), 0.3)]
    if not args.ppe_only:
        models.append((YOLO(str(EDGE / "models" / "foodprep_yolo26n.mlpackage"), task="detect"), 0.4))

    print("Opening the camera (the first run asks for camera permission)...", flush=True)
    cam = LatestFrameCamera(source)
    window = "Verified Kitchen - live detection (Q to quit)"
    last_id, frames, ms = 0, 0, 0.0
    try:
        while True:
            fid, frame = cam.latest()
            if frame is None or fid == last_id:
                if args.headless is None and cv2.waitKey(5) & 0xFF in (ord("q"), 27):
                    break
                if frame is None and (cam.seconds_since_frame() is None) and frames == 0:
                    time.sleep(0.05)
                continue
            last_id = fid
            if mirror:
                frame = cv2.flip(frame, 1)
            h, w = frame.shape[:2]
            img = cv2.resize(frame, (WIDTH, round(h * WIDTH / w)), interpolation=cv2.INTER_AREA)
            t0 = time.perf_counter()
            found = detect(models, img)
            ms = 0.8 * ms + 0.2 * (time.perf_counter() - t0) * 1000 if frames else (time.perf_counter() - t0) * 1000
            draw_boxes(img, found)
            bars(img, title, ms)
            panel(img, verdicts(found, with_food=not args.ppe_only))
            frames += 1
            if args.headless is not None:
                if frames >= args.headless:
                    out = Path(os.environ.get("PREVIEW_SNAPSHOT", "preview_snapshot.jpg"))
                    cv2.imwrite(str(out), img)
                    print(f"{frames} frames, {ms:.0f} ms/frame, last frame: {[f[0] for f in found]} -> {out}")
                    break
                continue
            cv2.imshow(window, img)
            if cv2.waitKey(1) & 0xFF in (ord("q"), 27):
                break
            if cv2.getWindowProperty(window, cv2.WND_PROP_VISIBLE) < 1:  # window closed with the red button
                break
    except KeyboardInterrupt:
        pass
    finally:
        cam.stop()
        cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
