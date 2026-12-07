"""Is someone working at the counter in this frame?

Uses a standard COCO person detector (only to choose frames, never shipped).
"At the counter" = a person whose box overlaps the counter zone, the lower
part of the overhead view in front of the camera, by a meaningful area.
People walking along the edges or behind (legs and feet only) do not count.
"""

from __future__ import annotations

import numpy as np

# Counter zone as fractions of the frame (overhead VIGI view of the prep counter).
ZONE = (0.15, 0.55, 0.95, 1.0)  # x1, y1, x2, y2
MIN_OVERLAP = 0.03  # of the frame area


class CounterWatcher:
    def __init__(self, weights: str = "yolo11n.pt", conf: float = 0.35) -> None:
        from ultralytics import YOLO

        self.model = YOLO(weights)
        self.conf = conf

    def people(self, frame: np.ndarray) -> list[tuple[float, float, float, float]]:
        r = self.model.predict(frame, classes=[0], conf=self.conf, imgsz=960, verbose=False)[0]
        h, w = r.orig_shape
        return [(float(b[0]) / w, float(b[1]) / h, float(b[2]) / w, float(b[3]) / h) for b in r.boxes.xyxy]

    def at_counter(self, frame: np.ndarray) -> bool:
        zx1, zy1, zx2, zy2 = ZONE
        for x1, y1, x2, y2 in self.people(frame):
            ix = max(0.0, min(x2, zx2) - max(x1, zx1))
            iy = max(0.0, min(y2, zy2) - max(y1, zy1))
            if ix * iy >= MIN_OVERLAP:
                return True
        return False
