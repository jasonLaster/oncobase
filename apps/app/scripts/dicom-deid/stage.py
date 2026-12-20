"""Build new, image-only viewer derivatives from pinned, locally reviewed exports."""
import argparse
import csv
import hashlib
import io
import json
import os
import struct
import zipfile
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pydicom as dicom
from pydicom.dataset import Dataset, FileMetaDataset
from pydicom.uid import ExplicitVRLittleEndian, RLELossless

from pixels import digest, masked, ocr, policy, suspicious

PINS = dict(line.split() for line in Path(__file__).with_name("sources.sha256").read_text().splitlines())
MARKER_HASH = "f58a46b081f06b83bc84b3ba518dba8d044aacd3a4f7c538ec51a308dc5e62fc"
FIELDS = set("""
SOPClassUID Modality StudyDate SeriesNumber InstanceNumber
ImagePositionPatient ImageOrientationPatient SliceLocation SliceThickness SpacingBetweenSlices
PixelSpacing ImagerPixelSpacing PixelAspectRatio Rows Columns BitsAllocated BitsStored HighBit
PixelRepresentation SamplesPerPixel PhotometricInterpretation PlanarConfiguration
RescaleSlope RescaleIntercept RescaleType WindowWidth WindowCenter PixelPaddingValue
PixelPaddingRangeLimit Units PatientPosition LossyImageCompression
NumberOfFrames FrameTime FrameIncrementPointer CineRate
EchoTime RepetitionTime FlipAngle MagneticFieldStrength EchoNumbers InversionTime
""".split())
REGION = set("""
RegionSpatialFormat RegionDataType RegionFlags RegionLocationMinX0 RegionLocationMinY0
RegionLocationMaxX1 RegionLocationMaxY1 ReferencePixelX0 ReferencePixelY0
ReferencePixelPhysicalValueX ReferencePixelPhysicalValueY PhysicalUnitsXDirection
PhysicalUnitsYDirection PhysicalDeltaX PhysicalDeltaY TransducerFrequency PulseRepetitionFrequency
""".split())
UIDS = "StudyInstanceUID SeriesInstanceUID SOPInstanceUID FrameOfReferenceUID".split()
BLANK = "PatientBirthDate PatientSex AccessionNumber StudyID ReferringPhysicianName StudyTime".split()
ALLOWED = FIELDS | set(UIDS + BLANK) | set("""
PatientName PatientID PatientIdentityRemoved DeidentificationMethod SeriesDescription
SequenceOfUltrasoundRegions PixelData BurnedInAnnotation
""".split())


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def uid(value):
    return "2.25." + str(int(sha(("viewer-v1/" + value).encode())[:32], 16))


def select(ds, fields):
    out = Dataset()
    for key in fields:
        if key in ds:
            item = ds.data_element(key)
            require(not item.tag.is_private and item.VR not in ("SQ", "UN", "PN"), "Unexpected field")
            out.add(item)
    return out


def rebuild(ds, kind):
    # No recursive copying. Even calibration items in these exports contain
    # nested patient modules. Never copy preambles, raw meta, overlays or icons.
    out = select(ds, FIELDS)
    if "SequenceOfUltrasoundRegions" in ds:
        out.SequenceOfUltrasoundRegions = [select(item, REGION) for item in ds.SequenceOfUltrasoundRegions]
    for key in BLANK:
        setattr(out, key, "")
    for key in UIDS:
        if ds.get(key):
            setattr(out, key, uid(ds.get(key)))
    out.PatientName = out.PatientID = "DEIDENTIFIED"
    out.PatientIdentityRemoved = "YES"
    out.DeidentificationMethod = "Viewer image allowlist v1"
    # Reviewed descriptions from pinned exports. Arithmetic labels include exam IDs.
    desc = ds.get("SeriesDescription", "")
    out.SeriesDescription = ("Ultrasound" if ds.Modality == "US" else
                             "Subtraction" if desc.startswith("(") else desc.replace("²", "2"))
    out.file_meta = FileMetaDataset()
    out.file_meta.MediaStorageSOPInstanceUID = out.SOPInstanceUID
    out.file_meta.MediaStorageSOPClassUID = out.SOPClassUID
    if kind == "mask":
        out.file_meta.TransferSyntaxUID = ExplicitVRLittleEndian
        out.BurnedInAnnotation = "YES"  # clinical labels remain
        if ds.SamplesPerPixel == 3:
            out.PhotometricInterpretation = "RGB"
            out.PlanarConfiguration = 0
        out.PixelData = b"".join(masked(frame).tobytes() for frame in dicom.pixels.iter_pixels(ds))
        # Native grayscale samples can incidentally spell a blocked number.
        # Preserve lossless RLE on the September derivatives, then compare
        # every decoded sample after encoding.
        if ds.file_meta.TransferSyntaxUID == RLELossless:
            if out.PixelData == ds.pixel_array.tobytes():
                out.file_meta.TransferSyntaxUID = RLELossless
                out.add(ds["PixelData"])
            else:
                out.compress(RLELossless, generate_instance_uid=False)
    else:
        out.file_meta.TransferSyntaxUID = ds.file_meta.TransferSyntaxUID
        out.add(ds["PixelData"])
    return out


def check_bytes(data, markers):
    lower = data.lower()
    require(not any(m in lower for m in markers), "Forbidden byte sequence")


def verified_ocr(path):
    # Optional receipt from the independent full-frame pass. Only exact
    # decoded-frame matches with a negative screen can skip repeat OCR.
    if path is None:
        return set()
    data = path.read_bytes()
    require(sha(data) == "16429f0eee5473679a13e38f70e1d387f098ff7c036138022e943677985bf7f8",
            "Unrecognized OCR evidence")
    return {row[4] for line in data.decode().splitlines() if
            (row := line.split())[3] in {"mask", "capture"} and row[5] == "0"}


def verify(raw, src, kind, markers, reviewed):
    check_bytes(raw, markers)
    obj = dicom.dcmread(io.BytesIO(raw))
    require(obj.preamble == bytes(128), "Preamble")
    require(all(el.keyword in ALLOWED and not el.tag.is_private for el in obj), "Unexpected tag")
    for region in obj.get("SequenceOfUltrasoundRegions", []):
        require(all(el.keyword in REGION and el.VR != "SQ" for el in region), "Unsafe calibration")
    require(all(not el.tag.is_private and (el.VR != "PN" or not el.value or
                (el.keyword == "PatientName" and str(el.value) == "DEIDENTIFIED"))
                for el in obj.iterall()), "Unexpected name or private tag")
    require(obj.PatientID == "DEIDENTIFIED" and all(not obj.get(k) for k in BLANK), "Identifier")
    require(obj.file_meta.MediaStorageSOPInstanceUID == obj.SOPInstanceUID and
            obj.file_meta.MediaStorageSOPClassUID == obj.SOPClassUID, "Meta mismatch")
    for key in UIDS:
        if src.get(key):
            require(obj.get(key) == uid(src.get(key)), "UID mismatch")
    if kind != "mask":
        require(obj.PixelData == src.PixelData, "Changed stored samples")
    count = 0
    for original, staged in zip(dicom.pixels.iter_pixels(src), dicom.pixels.iter_pixels(obj), strict=True):
        expected = masked(original) if kind == "mask" else original
        require(np.array_equal(staged, expected), "Decoded samples differ")
        if kind in ("mask", "capture") and digest(staged) not in reviewed:
            require(not suspicious(ocr(staged), markers), "OCR needs review")
        count += 1
    require(count == int(src.get("NumberOfFrames", 1)), "Frame count")
    return count


def inputs(root, slug):
    if slug.startswith("03-13"):
        folder = root / "3-13 - Biopsy"
    elif slug.startswith(("03-23", "04-10")):
        parent = "4-10 biopsy" if slug.startswith("04-10") else "3-23 - US Axilla biopsy"
        folder, = (root / parent).glob("* (1)")
    else:
        folder = root / "_deidentified-viewer-upload" / slug / "dicoms"
    return [f for f in sorted(folder.rglob("*")) if f.suffix.lower() in (".dcm", ".dicom", ".ima")
            and not f.name.startswith(".")]


def safe_zip_entry(item):
    # Python emits a ZIP64 offset after the 2 GiB boundary in the August MRI.
    # Match its exact binary structure so arbitrary metadata cannot pass.
    offset = item.header_offset
    extra = struct.pack("<HHQ", 1, 8, offset) if offset > zipfile.ZIP64_LIMIT else b""
    return not item.comment and item.extra == extra and item.compress_type == zipfile.ZIP_STORED


def build(job):
    root, release, slug, markers, resume, receipt = job
    reviewed = verified_ocr(receipt)
    dest = release / "clean-v1" / slug
    require((dest / "dicoms").resolve() == dest / "dicoms", "Unsafe destination")
    (dest / "dicoms").mkdir(parents=True, exist_ok=resume)
    rows, series, seen, counts = [], set(), {}, Counter()
    fingerprint = hashlib.sha256()
    for index, path in enumerate(inputs(root, slug), 1):
        raw = path.read_bytes()
        fingerprint.update(hashlib.sha256(raw).digest())
        ds = dicom.dcmread(io.BytesIO(raw))
        series.add(ds.SeriesInstanceUID)
        kind = policy(ds)
        counts["inputs"] += 1
        if kind in ("document", "intake", "cover", "screenshot"):
            counts[kind] += 1
            continue
        if ds.SOPInstanceUID in seen:
            require(seen[ds.SOPInstanceUID] == sha(raw), "Conflicting duplicate")
            counts["duplicate"] += 1
            continue
        seen[ds.SOPInstanceUID] = sha(raw)
        out = rebuild(ds, kind)
        name = f"dicoms/{index:06}.dcm"
        target = dest / name
        require(not target.is_symlink(), "Unexpected link")
        if target.exists():
            require(resume, "Output exists")
            rebuilt = io.BytesIO()
            out.save_as(rebuilt, enforce_file_format=True)
            data = target.read_bytes()
            require(data == rebuilt.getbuffer(), f"Partial output differs: {slug}/{name}")
            rebuilt.close()
        else:
            with target.open("xb") as stream:
                out.save_as(stream, enforce_file_format=True)
            data = target.read_bytes()
        try:
            frames = verify(data, ds, kind, markers, reviewed)
        except Exception as e:
            raise ValueError(f"{slug} {name} failed verification") from e
        counts[kind] += frames
        rows.append(dict(path=name, series=out.SeriesInstanceUID, modality=out.Modality,
                         date=out.StudyDate, description=out.SeriesDescription, frames=frames,
                         size=len(data), sha256=sha(data), pixel_sha256=sha(out.PixelData)))
    require(fingerprint.hexdigest() == PINS[slug], f"Unreviewed inputs for {slug}")
    counts.update(input_series=len(series), files=len(rows), series=len({r["series"] for r in rows}))
    require({p.name for p in (dest / "dicoms").iterdir()} == {Path(r["path"]).name for r in rows},
            "Unexpected output files")
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=rows[0])
    writer.writeheader()
    writer.writerows(rows)
    save_checked(dest / "dicom-manifest.csv", stream.getvalue(), resume)
    archive = dest / "source-files.zip"
    require(not archive.is_symlink(), "Unsafe archive")
    if not (resume and archive.exists()):
        with zipfile.ZipFile(archive, "x") as bundle:
            for row in rows:
                bundle.writestr(zipfile.ZipInfo(row["path"]), (dest / row["path"]).read_bytes())
    with zipfile.ZipFile(archive) as bundle:
        require(bundle.namelist() == [r["path"] for r in rows] and not bundle.comment and
                all(safe_zip_entry(item) for item in bundle.infolist()), "Member list")
        for row in rows:
            require(sha(bundle.read(row["path"])) == row["sha256"], "Member mismatch")
    with archive.open("rb") as stream:
        archive_hash = hashlib.file_digest(stream, "sha256").hexdigest()
    save_checked(dest / "index.md", f"# {slug}\n\nImage-only viewer export, study date {rows[0]['date']}.\n\n"
        f"{counts['files']} files in {counts['series']} series. See dicom-manifest.csv for hashes and geometry-independent frame totals.\n\n"
        f"Archive SHA-256 {archive_hash}\n", resume)
    for name in ("index.md", "dicom-manifest.csv"):
        check_bytes((dest / name).read_bytes(), markers)
    print(slug, dict(counts), flush=True)
    return dict(slug=slug, **counts, zipSha256=archive_hash, zipBytes=archive.stat().st_size,
                images={r["path"]:r["sha256"] for r in rows})


def save_checked(target, text, resume):
    require(not target.is_symlink(), "Unexpected link")
    if resume and target.exists():
        require(target.read_bytes() == text.encode(), "Existing manifest differs")
    else:
        with target.open("xb") as stream:
            stream.write(text.encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("diagnostics", type=Path)
    parser.add_argument("--markers", required=True, type=Path)
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--resume", action="store_true", help="Revalidate existing outputs and fill gaps")
    parser.add_argument("--ocr-receipt", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    data = args.markers.read_bytes()
    require(sha(data) == MARKER_HASH, "Expected reviewed private marker list")
    root = args.diagnostics.resolve(strict=True)
    release = root / "_deidentified-viewer-upload" / "release-01"
    require(release.resolve() == release, "Refusing symlink")
    release.mkdir(exist_ok=args.resume)
    jobs = [(root, release, slug, data.lower().splitlines(), args.resume, args.ocr_receipt) for slug in PINS]
    with ProcessPoolExecutor(args.workers) as pool:
        studies = list(pool.map(build, jobs))
    seal(release, studies, data.lower().splitlines(), args.resume)


def seal(release, studies, markers, resume):
    require([s["slug"] for s in studies] == list(PINS), "Missing or reordered study")
    require(sum(s["inputs"] for s in studies) == 34179, "Input count")
    for study in studies:
        removed = sum(study.get(k, 0) for k in ("document", "intake", "cover", "screenshot", "duplicate"))
        require(study["files"] == len(study["images"]) == study["inputs"] - removed, "Unaccounted object")
    require(sum(s["input_series"] for s in studies) == 180 and len(studies) == 13, "Incomplete inventory")
    manifest = json.dumps(studies, sort_keys=True).encode()
    check_bytes(manifest, markers)
    save_checked(release / "verified.json", manifest.decode(), resume)
    print("Verified release", sha(manifest))


if __name__ == "__main__":
    main()
