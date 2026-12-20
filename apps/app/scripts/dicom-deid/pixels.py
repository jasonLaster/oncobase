"""Pixel policy for the reviewed viewer exports. Unknown layouts are fatal."""
import hashlib
import io
import os
import re
import subprocess

import numpy as np
from PIL import Image
from pydicom.uid import SecondaryCaptureImageStorage, UltrasoundImageStorage, UltrasoundMultiFrameImageStorage

# Full-width top mask and optional bottom mask in source pixels. Keep calipers
# and anatomy labels. September stills also have a timestamp on the bottom.
MASKS = {
    (970, 1292): (86, 0),
    (898, 1182): (48, 0),
    (768, 1024): (52, 0),
    (970, 1552): (90, 0),
    (899, 1442): (72, 0),
    (1080, 1920): (130, 45),
}
RETAIN_SC = {"Fused Tra", "Fused Sag", "Fused Cor", "DCAD-MIP-Thin Slab Subtraction  Axial"}
DROP_SC = {"Screenshots", "Patient Protocol", "Dose Report", "PET Statistics", "PET Dose Report", "report"}


def policy(ds):
    if ds.Modality in ("SR", "PR"):
        return "document"
    if ds.SOPClassUID == SecondaryCaptureImageStorage:
        if ds.Modality == "US":
            if ds.get("SeriesDescription") == "Cover Image":
                return "cover"
            if (ds.Rows, ds.Columns, int(ds.InstanceNumber)) in {
                (1045, 1292, 10), (970, 1292, 10), (970, 1552, 0)
            }:
                return "intake"
        if ds.get("SeriesDescription") in DROP_SC:
            return "screenshot"
        if ds.get("SeriesDescription") in RETAIN_SC:
            return "capture"
        raise ValueError("Unreviewed secondary capture")
    if ds.Modality == "US":
        if ds.SOPClassUID not in (UltrasoundImageStorage, UltrasoundMultiFrameImageStorage):
            raise ValueError("Unreviewed ultrasound class")
        if (ds.Rows, ds.Columns) not in MASKS or ds.BitsAllocated != 8:
            raise ValueError("Unreviewed ultrasound geometry")
        return "mask"
    if ds.SOPClassUID.name != {"CT": "CT Image Storage", "PT": "Positron Emission Tomography Image Storage",
                               "MR": "MR Image Storage"}.get(ds.Modality) or ds.get("BurnedInAnnotation") == "YES":
        raise ValueError("Unreviewed image type")
    return "image"


def masked(frame):
    top, bottom = MASKS[frame.shape[:2]]
    result = frame.copy()
    result[:top] = 0
    if bottom:
        result[-bottom:] = 0
    return result


def ocr(frame):
    """Never persist recognized text. Bind the result to decoded samples."""
    image = Image.fromarray(frame)
    if image.mode not in ("L", "RGB"):
        image = image.convert("I")
        low, high = image.getextrema()
        image = Image.fromarray(((frame.astype(float) - low) * 255 / max(1, high-low)).astype(np.uint8))
    data = io.BytesIO()
    image.convert("L").save(data, format="PPM")
    result = subprocess.run(
        ["tesseract", "stdin", "stdout", "--psm", "11"], input=data.getvalue(),
        capture_output=True, check=True, timeout=120, env={**os.environ, "OMP_THREAD_LIMIT": "1"},
    )
    return result.stdout.lower()


def suspicious(text, markers):
    return any(m in text for m in markers) or bool(re.search(
        rb"\b(dob|patient|mrn|accession|birth|hospital|stanford|ucsf|sutter|medical|physician)\b|"
        rb"\d{7,}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}", text))


def digest(frame):
    return hashlib.sha256(frame.tobytes()).hexdigest()
