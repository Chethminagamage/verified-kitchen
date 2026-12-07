"""Restaurant recordings -> frames for labelling the PPE model.

Looks at one frame every --every seconds. A frame is kept when someone is
working AT THE COUNTER (ml/ppe/people.py) and the picture changed since the last
kept one; frames with nobody at the counter are kept only once per
--background-every seconds, as a few "nothing to find" examples. Saves 1280x720
JPEGs like R01's frames, named <video>_t<seconds>.jpg.

Held-out TEST frames are decided here, by recording, never by random frame:
  * every frame of the --test-videos recordings (whole clips), and
  * the last --test-fraction of every --tail-videos recording (each PPE
    combination clip included, so every situation appears in the test),
plus a buffer before that tail (--buffer seconds, at least 3 % of the clip)
that is not used at all, so no nearly identical neighbour of a test frame
ends up in training.

  uv run --project services/edge-service --extra vision python ml/ppe/prepare_frames.py \\
      --videos ~/vk-data/raw_videos/R02/R02_*.mp4 --out ~/vk-data/frames/ppe

Writes frames to <out>/train and <out>/test and a manifest.json describing them.
The recordings are only read; nothing leaves ~/vk-data.
"""

from __future__ import annotations

import argparse
import fnmatch
import json
from pathlib import Path

import cv2
import numpy as np

OUT_SIZE = (1280, 720)


def signature(frame: np.ndarray) -> np.ndarray:
    """A tiny blurred greyscale thumbnail: enough to tell 'same picture' apart."""
    small = cv2.resize(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), (64, 36), interpolation=cv2.INTER_AREA)
    return cv2.GaussianBlur(small, (3, 3), 0).astype(np.float32)


def extract(video: Path, every: float, min_change: float, max_gap: float, held_from: float | None,
            buffer: float, out: Path, whole_test: bool, watcher, background_every: float) -> list[dict]:
    cap = cv2.VideoCapture(str(video))
    fps = cap.get(cv2.CAP_PROP_FPS) or 15.0
    duration = cap.get(cv2.CAP_PROP_FRAME_COUNT) / fps
    kept: list[dict] = []
    last_sig: np.ndarray | None = None
    last_t = -1e9
    last_background = -1e9
    t = 0.0
    while t < duration:
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, frame = cap.read()
        if not ok:
            break
        if whole_test:
            split = "test"
        elif held_from is not None and t >= held_from:
            split = "test"
        elif held_from is not None and t >= held_from - buffer:
            split = None  # buffer before the held-out tail: not used
        else:
            split = "train"
        if not split:
            t += every
            continue
        sig = signature(frame)
        change = float(np.mean(np.abs(sig - last_sig))) if last_sig is not None else 1e9
        at_counter = watcher.at_counter(frame)
        if at_counter:
            keep = change >= min_change or t - last_t >= max_gap
        else:
            keep = t - last_background >= background_every
        if keep:
            name = f"{video.stem}_t{t:06.1f}.jpg"
            (out / split).mkdir(parents=True, exist_ok=True)
            cv2.imwrite(str(out / split / name), cv2.resize(frame, OUT_SIZE, interpolation=cv2.INTER_AREA),
                        [cv2.IMWRITE_JPEG_QUALITY, 92])
            kept.append({"file": f"{split}/{name}", "video": video.stem, "t": round(t, 1), "split": split,
                         "at_counter": at_counter})
            last_sig, last_t = sig, t
            if not at_counter:
                last_background = t
        t += every
    cap.release()
    return kept


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--videos", nargs="+", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--every", type=float, default=1.0, help="seconds between sampled frames")
    ap.add_argument("--background-every", type=float, default=15.0,
                    help="keep a frame with nobody at the counter at most this often (s)")
    ap.add_argument("--detector", default=str(Path("~/vk-data/models/yolo11n.pt").expanduser()))
    ap.add_argument("--min-change", type=float, default=2.5, help="mean grey-level change needed to keep a frame")
    ap.add_argument("--max-gap", type=float, default=6.0, help="keep a frame at least this often anyway (s)")
    ap.add_argument("--test-videos", nargs="*", default=["R02_E01"])
    ap.add_argument("--tail-videos", nargs="*", default=["R02_WORK01", "R02_P01_*"], help="name patterns")
    ap.add_argument("--test-fraction", type=float, default=0.3, help="end part of --tail-videos held out")
    ap.add_argument("--buffer", type=float, default=3.0, help="seconds (at least 3 %% of the clip) left unused")
    ap.add_argument("--skip", nargs="*", default=["test"], help="recording names to ignore (camera tests)")
    args = ap.parse_args()

    import sys

    sys.path.insert(0, str(Path(__file__).parent))
    from people import CounterWatcher

    watcher = CounterWatcher(args.detector)
    out = args.out.expanduser()
    manifest: list[dict] = []
    for video in sorted(v.expanduser() for v in args.videos):
        if video.stem in args.skip:
            continue
        cap = cv2.VideoCapture(str(video))
        duration = cap.get(cv2.CAP_PROP_FRAME_COUNT) / (cap.get(cv2.CAP_PROP_FPS) or 15.0)
        cap.release()
        every = args.every
        tail = any(fnmatch.fnmatch(video.stem, p) for p in args.tail_videos)
        held_from = duration * (1 - args.test_fraction) if tail else None
        buffer = max(args.buffer, 0.03 * duration)
        frames = extract(video, every, args.min_change, args.max_gap, held_from, buffer, out,
                         whole_test=video.stem in args.test_videos, watcher=watcher,
                         background_every=args.background_every)
        manifest += frames
        n_test = sum(f["split"] == "test" for f in frames)
        busy = sum(f["at_counter"] for f in frames)
        print(f"{video.stem:<14} {duration:6.0f}s  kept {len(frames):4d} frames ({busy} at the counter)  "
              f"({len(frames) - n_test} train, {n_test} test)")
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"total {len(manifest)} frames -> {out}")


if __name__ == "__main__":
    main()
