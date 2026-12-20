# DICOM viewer release 01

This is a release profile for the 13 reviewed imaging exports. It produces image-only viewer copies. Keep the original diagnostic files, archives, reports and earlier staging directories private and unchanged. Never use the diagnostics directory or the parent staging directory as the upload root.

## Reproduce or verify locally

Run from `apps/app`. The marker file contains private identifiers. Keep it and the OCR evidence outside the repo and outside the upload tree. The script checks both against their expected SHA-256 digests. Use Python 3.12 and Tesseract with English data (tested with 5.5.5).

```sh
export D="$HOME/src/projects/diana-tnbc/diagnostics"
export A="$D/_analysis/2026-12-20-dicom-audit"
export ONCOBASE_DICOM_ROOT="$D/_deidentified-viewer-upload/release-01"
export DICOM_SITE_SLUG=diana
VENV="$(mktemp -d)/venv"
python3.12 -m venv "$VENV"
"$VENV/bin/python" -m pip install -r scripts/dicom-deid/requirements.txt
"$VENV/bin/python" -B -m unittest discover -s scripts/dicom-deid
"$VENV/bin/python" -B scripts/dicom-deid/stage.py "$D" --workers 2 --markers "$A/markers" --resume --ocr-receipt "$A/ocr.log"
bun run dicom:upload --dry-run --include-prefix clean-v1
```

Omit `--ocr-receipt` to OCR every retained ultrasound and secondary capture again. The receipt contains only study codes, indices, disposition, decoded-frame hash and screening result. The independent pass also decoded and screened excluded screenshots and duplicates. The default build requires a new destination. With `--resume` it reconstructs each object from its source, compares existing bytes, verifies decoded pixels and fills missing files. A mismatched partial file stops the run. Quarantine only that generated file outside the tree before resuming. Allow roughly 25 GiB for a fresh build plus working space.

The input digests bind the reviewed file order and bytes in ten existing viewer exports and three biopsy exports. Adding an export requires inventorying its classes, descriptions, geometry, pixel layouts and identifiers before adding pins. Audit all new layouts visually. Review every OCR warning. Do not promote an unreviewed manifest by updating the release digest alone.

## Audit findings

The three biopsy exports contained original identifiers. The February ultrasound and March breast biopsy also contained outside-study cover pages. Patient forms were present in those exports and both axillary biopsies. The ultrasound review found burned-in banners even where the patient tags had already been replaced. The September export also needed a lower timestamp mask.

The June 10 PET/CT (historical folder `05-10-petct`) carried an identifier in nested data in all 3,054 objects. All 6,845 June 26 MRI objects included a patient name in the de-identification method itself. The April and August MRI exports retained device serial numbers. The rebuild uses a short list of imaging fields and newly constructed metadata, including fresh study, series, instance and frame of reference UIDs. It excludes entire structured reports, presentation states and screen reports, including dose pages.

The independent OCR pass covered 3,915 frames before duplicate removal. It included 1,856 masked ultrasound frames, 2,031 clinical secondary captures, five intake pages, two covers and 21 screenshots. There were no positive screens among the masked frames or retained capture types. OCR missed one known intake page. The layout rules excluded all five. Manual review sampled ultrasound layouts, retained secondary captures and the primary MR, CT and PET series. Verification compared every decoded output frame against the source with only the specified masks applied.

## Release inventory

Counts refer to DICOM objects except in the two frame columns. The output contains 34,737 decoded frames. Exclusions comprise 34 SR or PR objects, five intake images, two covers, 21 screen reports or screenshots and 15 byte-identical duplicate images.

| Export | Input series | Input objects | Output series | Output objects | Masked US frames | Retained secondary capture frames |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 02-20-ultrasound | 4 | 25 | 1 | 21 | 656 | 0 |
| 03-13-breast-biopsy | 4 | 22 | 1 | 18 | 18 | 0 |
| 03-20-ultrasound | 2 | 12 | 1 | 11 | 11 | 0 |
| 03-23-axilla-biopsy | 4 | 36 | 1 | 14 | 14 | 0 |
| 03-27-petct | 16 | 2525 | 11 | 2509 | 0 | 608 |
| 04-01-breast-mri | 31 | 6446 | 27 | 6439 | 0 | 196 |
| 04-10-axilla-biopsy | 2 | 10 | 1 | 8 | 8 | 0 |
| 05-10-petct | 14 | 3054 | 11 | 3051 | 0 | 610 |
| 06-26-breast-mri | 28 | 6845 | 25 | 6837 | 0 | 202 |
| 07-17-breast-mri | 29 | 6260 | 25 | 6254 | 0 | 207 |
| 07-27-ct-chest | 11 | 1265 | 7 | 1261 | 0 | 0 |
| 08-24-breast-mri | 27 | 6544 | 27 | 6544 | 0 | 207 |
| 09-04-right-axillary-fna | 8 | 1135 | 8 | 1135 | 1135 | 0 |
| Total | 180 | 34179 | 146 | 34102 | 1842 | 2030 |

The local uploader dry run matched every directory, study date, image count and file digest, with 146 series, 34,102 images, zero skipped images and 13 ZIPs. A separate case-insensitive binary scan of the entire release, including the archives, CSVs, indexes and final manifest, found zero hits for the 15 private markers across 34,142 files. The cutover plan was also exercised offline with the release bytes and simulated service responses. It identified both a registered legacy image and an unregistered legacy Blob. Production inventory and verification are still required.

## Production sequence

Run from the same directory with the approved production Convex URL, backend service signing key and Blob token loaded securely. Freeze competing imaging uploads, asset syncs and metadata edits for the cutover. Deploy the Convex functions and reader guards from this commit before the purge. Deploying the guards first takes the legacy scans and downloads offline until replacement registration. The upload uses new keys in the existing public Blob store. Direct Blob links bypass the reader gate.

```sh
export DICOM_SITE_SLUG=diana
export ONCOBASE_DICOM_ROOT="$HOME/src/projects/diana-tnbc/diagnostics/_deidentified-viewer-upload/release-01"
bun run dicom:upload --dry-run --include-prefix clean-v1
bun run dicom:upload --upload --include-prefix clean-v1
bun scripts/cutover-dicom.ts --dry-run
bun scripts/cutover-dicom.ts --activate
bun scripts/seed-dicom-audit-annotations.ts
bun scripts/seed-dicom-audit-annotations.ts --write
bun scripts/cutover-dicom.ts --dry-run
```

For an interrupted upload, add `--allow-overwrite` to the scoped upload command. The uploader pins the reviewed manifest, checks the catalog and file hashes and uploads each ZIP separately. The cutover dry run reads production and requires all replacements. It lists the tenant's Blob prefixes and verifies the downloaded SHA-256 of every replacement image and archive against the pinned manifest. Activation changes only the directory and ZIP links on matching live study IDs. It preserves report links and existing metadata. The four seeded MRI rulers use the new UIDs and filenames.

Before deletion, require the second plan to show active metadata. Review its old row and object totals. Check authenticated viewer loading for each study, compare the MRI stacks and rulers, confirm the ZIPs open, and confirm prior DICOM paths with and without a cache token return 404. Confirm there are no unrelated objects under the retired prefixes. Preserve any other annotations needed for migration. The purge does not delete annotation rows.

```sh
bun scripts/cutover-dicom.ts --purge dd5362bf247f3bc663fd46d6ed593788424a631eaf5d54da144cbb71b3edcf2a
bun scripts/cutover-dicom.ts --dry-run
```

The purge repeats the full verification, removes scoped Convex image rows before their series, retires legacy file assets and deletes matching old Blob keys, including unregistered DICOMs. It requires 404 or 410 for the retired direct URLs. Repeat the plan to confirm zero remaining objects. Stop on a foreign store, mismatched URL, missing replacement, unexpected counts or a concurrent write. Reconcile any unscoped legacy storage separately. Resume an interrupted purge with the same command after resolving the cause. A new listing cannot prove that a previously deleted URL has left CDN caches. Recheck affected URLs from the private audit inventory if the final HTTP verification was interrupted or failed.

## Limits

This profile retains the study date, spatial calibration, anatomy, clinical labels and calipers. It omits SR, PR, screenshots, intake pages and other non-image content, and removes duplicate SOP instances only when byte-identical. Ultrasound masks change pixels. The September export uses the viewer's already split frames. The February export retains two multiframe objects. Study dates, recognizable anatomy, and possible OCR misses remain re-identification risks. These derivatives are unsuitable as original diagnostic records or as proof of regulatory anonymization. No PDF remediation, historical link migration, revocation of previously downloaded copies or clinical interpretation is included.
