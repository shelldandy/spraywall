"""Build-time check that the installed SAM 2 stack can outline a hold.

Detection falls back to boxes when SAM fails, so without this an incompatible
dependency would ship unnoticed. Run from the worker directory:
    python -m scripts.smoke_sam
"""
import os
import tempfile

import cv2
import numpy as np

from detection.segment import segment_holds


def main():
    image = np.full((256, 256, 3), 200, dtype=np.uint8)
    cv2.circle(image, (128, 128), 40, (20, 20, 180), -1)
    hold = {"bbox": {"x": 0.33, "y": 0.33, "w": 0.34, "h": 0.34}, "polygon": None, "confidence": 0.5}

    with tempfile.TemporaryDirectory() as directory:
        path = os.path.join(directory, "hold.png")
        if not cv2.imwrite(path, image):
            raise SystemExit("SAM smoke check could not write its test image")
        segment_holds(path, [hold], 256, 256)

    if not hold["polygon"]:
        raise SystemExit("SAM smoke check failed: no polygon was produced")
    print(f"SAM smoke check passed ({len(hold['polygon'])} points)")


if __name__ == "__main__":
    main()
