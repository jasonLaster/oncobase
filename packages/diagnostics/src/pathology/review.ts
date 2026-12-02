import type { PathologySlide, SlideCamera } from "./model";

/** Row-major 2×3 affine [a, b, tx, c, d, ty]: x' = a·x + b·y + tx, y' = c·x + d·y + ty (full-resolution pixels). */
export type Affine = [number, number, number, number, number, number];
export interface ImageRect { x: number; y: number; width: number; height: number }

export interface ReviewPane {
  key: string; slideId: string; stain: string; label: string;
  /** Maps this slide's pixels into the reference pane's pixels. Omit for the reference pane. */
  toReference?: Affine;
}
export interface ReviewMeasurement { label: string; value: string }
export interface ReviewAnnotation {
  id: string; label: string; color: string; note: string;
  /** Rects drawn on the slide they were measured on, keyed by pane key. Panes without one get a registered (approximate) rect. */
  rects: Record<string, ImageRect>;
  /** Measurement callouts shown beside the region, keyed by pane key. */
  measurements?: Record<string, ReviewMeasurement[]>;
  /** Objective power to land at when flying to the region; omit to fit the region. */
  power?: number;
}
export interface ReviewFinding { id: string; label: string; detail: string; values: Array<{ pane: string; value: string }> }
/** A raster laid over a slide in its own pixels, e.g. a stain-positive mask or a per-cell H-score map. */
export interface ReviewOverlay { id: string; pane: string; label: string; href: string; rect: ImageRect; opacity?: number }
export interface PathologyReview {
  id: string; title: string; eyebrow: string; summary: string;
  referencePane: string; panes: ReviewPane[]; annotations: ReviewAnnotation[];
  findings: ReviewFinding[]; overlays?: ReviewOverlay[];
  registrationNote: string; source: string;
}

const identity: Affine = [1, 0, 0, 0, 1, 0];
export function applyAffine([a, b, tx, c, d, ty]: Affine, x: number, y: number) {
  return { x: a * x + b * y + tx, y: c * x + d * y + ty };
}
export function invertAffine([a, b, tx, c, d, ty]: Affine): Affine {
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new Error("Affine is not invertible");
  const ia = d / det, ib = -b / det, ic = -c / det, id = a / det;
  return [ia, ib, -(ia * tx + ib * ty), ic, id, -(ic * tx + id * ty)];
}
/** Clockwise on-screen rotation (degrees, y-down) and mean scale of an affine. */
export function affineRotation([a, , , c]: Affine) { return Math.atan2(c, a) * 180 / Math.PI; }
export function affineScale([a, b, , c, d]: Affine) { return Math.sqrt(Math.abs(a * d - b * c)); }

const toRef = (pane: ReviewPane) => pane.toReference ?? identity;

/** Maps a point from one pane's pixels to another's through the reference frame. */
export function mapPoint(from: ReviewPane, to: ReviewPane, x: number, y: number) {
  const reference = applyAffine(toRef(from), x, y);
  return applyAffine(invertAffine(toRef(to)), reference.x, reference.y);
}

/**
 * Follower camera for synced panning. The registration was fitted on the images
 * themselves, so its scale already carries any pixel-size difference: zoom is
 * scaled so the same tissue spans the same screen distance in every pane, and
 * rotation adds the follower's registration angle so the tissue lines up.
 */
export function mapCamera(camera: SlideCamera, from: ReviewPane, to: ReviewPane): SlideCamera {
  const center = mapPoint(from, to, camera.x, camera.y);
  const zoom = camera.zoom * affineScale(toRef(to)) / affineScale(toRef(from));
  const rotation = camera.rotation + affineRotation(toRef(to)) - affineRotation(toRef(from));
  return { x: center.x, y: center.y, zoom, rotation: ((rotation % 360) + 360) % 360 };
}

/** The rect to show for an annotation on a pane: its own measured rect, or a registered bounding box marked approximate. */
export function annotationRect(annotation: ReviewAnnotation, pane: ReviewPane, panes: ReviewPane[]): { rect: ImageRect; approximate: boolean } | null {
  const own = annotation.rects[pane.key];
  if (own) return { rect: own, approximate: false };
  const sourceKey = Object.keys(annotation.rects).find(key => panes.some(p => p.key === key));
  const source = panes.find(p => p.key === sourceKey);
  if (!source || !sourceKey) return null;
  const r = annotation.rects[sourceKey];
  const corners = [[r.x, r.y], [r.x + r.width, r.y], [r.x, r.y + r.height], [r.x + r.width, r.y + r.height]]
    .map(([x, y]) => mapPoint(source, pane, x, y));
  const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { rect: { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }, approximate: true };
}

/** Resolves a review's panes against the slides the site has published; missing panes are reported, not dropped silently. */
export function resolveReview(review: PathologyReview, slides: PathologySlide[]) {
  const byId = new Map(slides.map(slide => [slide.slideId, slide]));
  const resolved = review.panes.flatMap(pane => { const slide = byId.get(pane.slideId); return slide ? [{ pane, slide }] : []; });
  const missing = review.panes.filter(pane => !byId.has(pane.slideId));
  return { resolved, missing };
}
