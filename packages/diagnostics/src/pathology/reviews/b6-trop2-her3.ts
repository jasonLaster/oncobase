import type { PathologyReview } from "../review";

/** Vault folder holding the review's derived rasters (served by /api/file). */
const ASSETS = "sources/diagnostics/11-05-trop2-her3-ihc/review";

/**
 * Block B6 (Sep 24 lumpectomy), Peninsula Pathology TROP2 / HER3 IHC with the adjacent H&E.
 * GT450 scans, 0.262778 µm/px. Slide ids are "he-" + sha256(de-identified SVS)[:20].
 * Rects are full-resolution pixels on the slide each was read on (level-2 coordinates × 16).
 * Registration: rigid fit of HER3 and H&E onto TROP2 at level 2 ÷ 4 (≈ −3.8° and ≈ +10°);
 * good for synced panning at tissue scale, not for per-duct overlay.
 */
export const b6Trop2Her3Review: PathologyReview = {
  id: "b6-trop2-her3",
  title: "B6 TROP2 and HER3",
  eyebrow: "Guided IHC review · block B6",
  summary: "Both stains mark the tumor focus and the benign-looking ducts outside it at similar intensity, so neither separates tumor from duct. Pick a region to move every pane there.",
  referencePane: "trop2",
  panes: [
    { key: "trop2", slideId: "he-0aaca4059efdc7bf5d60", stain: "TROP2", label: "TROP2 IHC" },
    { key: "her3", slideId: "he-c1c774f202e3f42ce8c8", stain: "HER3", label: "HER3 IHC",
      toReference: [1.00454891, -0.0581722264, 971.277527, 0.0671019956, 1.00318035, -4754.973984] },
    { key: "he", slideId: "he-ac9d9ee8c1fb7d924a36", stain: "H&E", label: "H&E (adjacent)",
      toReference: [0.996745451, 0.174065305, -9335.305184, -0.1775043, 0.983841154, 9172.786080] },
  ],
  annotations: [
    { id: "focus", label: "Tumor focus", color: "#d62878",
      note: "Main invasive focus, outlined on each IHC slide in its own frame.",
      rects: { trop2: { x: 20800, y: 34400, width: 17600, height: 20800 }, her3: { x: 22400, y: 36800, width: 19200, height: 22400 } },
      measurements: { trop2: [{ label: "median DAB OD", value: "0.19" }], her3: [{ label: "median DAB OD", value: "0.065" }] } },
    { id: "tumor-40x", label: "Tumor cells, 40×", color: "#d62878", power: 40,
      note: "TROP2: membrane plus heavy granular cytoplasmic stain. HER3: light-to-moderate membrane stain.",
      rects: { trop2: { x: 29792, y: 48416, width: 1600, height: 1200 }, her3: { x: 34208, y: 52416, width: 1600, height: 1200 } } },
    { id: "ducts-trop2", label: "Ducts outside the focus (TROP2)", color: "#1496e6", power: 10,
      note: "Duct cross-sections and long strands stain solid dark brown, as strongly as the tumor.",
      rects: { trop2: { x: 70400, y: 41600, width: 6000, height: 4000 } },
      measurements: { trop2: [{ label: "median DAB OD", value: "0.15" }, { label: "stained area outside focus", value: "~36%" }] } },
    { id: "ducts-her3", label: "Ducts outside the focus (HER3)", color: "#1496e6", power: 10,
      note: "Small ducts carry the same membrane pattern as the tumor at a similar intensity.",
      rects: { her3: { x: 77984, y: 52000, width: 6000, height: 4000 } },
      measurements: { her3: [{ label: "median DAB OD", value: "0.050" }, { label: "stained area outside focus", value: "~30%" }] } },
    { id: "strand-40x", label: "TROP2-positive strand, 40×", color: "#1496e6", power: 40,
      note: "Outside the focus; one strand had no clear lumen, so benign is not confirmed on H&E or p63.",
      rects: { trop2: { x: 71456, y: 42016, width: 1600, height: 1200 } } },
  ],
  findings: [
    { id: "intensity", label: "Median stain intensity (DAB OD)", detail: "Focus vs. outside the focus; each slide measured in its own frame.",
      values: [{ pane: "trop2", value: "0.19 vs 0.15" }, { pane: "her3", value: "0.065 vs 0.050" }] },
    { id: "outside-share", label: "Stained area outside the focus", detail: "Share of all stain-positive area that lies outside the tumor focus, mostly ducts.",
      values: [{ pane: "trop2", value: "~36%" }, { pane: "her3", value: "~30%" }] },
  ],
  // Pixels counted as DAB-positive (magenta inside the focus, cyan outside), each slide in its own frame.
  overlays: [
    { id: "trop2-dab", pane: "trop2", label: "TROP2 stain-positive pixels", href: `${ASSETS}/trop2-dab-mask.png`, rect: { x: 208, y: 5232, width: 96736, height: 65200 } },
    { id: "her3-dab", pane: "her3", label: "HER3 stain-positive pixels", href: `${ASSETS}/her3-dab-mask.png`, rect: { x: 0, y: 0, width: 100144, height: 88016 } },
  ],
  registrationNote: "HER3 and H&E are rigidly registered to TROP2 (tissue scale, not per duct).",
  source: "Peninsula Pathology IHC (Valius), scanned Oct 27. Measurements from the Dec 1 B6 TROP2/HER3 analysis.",
};
