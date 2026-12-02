import { expect, test } from "bun:test";
import { affineRotation, annotationRect, applyAffine, invertAffine, mapCamera, mapPoint, resolveReview, type Affine, type ReviewPane } from "./review";
import { b6Trop2Her3Review as review } from "./reviews/b6-trop2-her3";
import type { PathologySlide } from "./model";

const rotation = (degrees: number, tx = 0, ty = 0): Affine => {
  const r = degrees * Math.PI / 180;
  return [Math.cos(r), -Math.sin(r), tx, Math.sin(r), Math.cos(r), ty];
};
const ref: ReviewPane = { key: "ref", slideId: "he-aaaaaaaaaaaaaaaaaaaa", stain: "TROP2", label: "Ref" };
const moved: ReviewPane = { key: "m", slideId: "he-bbbbbbbbbbbbbbbbbbbb", stain: "HER3", label: "Moved", toReference: rotation(10, 500, -200) };

test("affine inverse round-trips points", () => {
  const a = moved.toReference!;
  const p = applyAffine(invertAffine(a), ...Object.values(applyAffine(a, 1234, 5678)) as [number, number]);
  expect(p.x).toBeCloseTo(1234, 6); expect(p.y).toBeCloseTo(5678, 6);
});

test("synced cameras land on the same tissue and rotate followers into alignment", () => {
  const camera = mapCamera({ x: 4000, y: 3000, zoom: 0.25, rotation: 0 }, ref, moved);
  const back = applyAffine(moved.toReference!, camera.x, camera.y);
  expect(back.x).toBeCloseTo(4000, 6); expect(back.y).toBeCloseTo(3000, 6);
  expect(camera.rotation).toBeCloseTo(10, 6); expect(camera.zoom).toBeCloseTo(0.25, 6);
  const home = mapCamera(camera, moved, ref);
  expect(home.x).toBeCloseTo(4000, 6); expect(home.rotation).toBeCloseTo(0, 6);
});

test("annotations without a measured rect get a registered, approximate box", () => {
  const annotation = { id: "a", label: "A", color: "#000", note: "", rects: { ref: { x: 1000, y: 1000, width: 200, height: 100 } } };
  expect(annotationRect(annotation, ref, [ref, moved])).toEqual({ rect: annotation.rects.ref, approximate: false });
  const mapped = annotationRect(annotation, moved, [ref, moved])!;
  expect(mapped.approximate).toBe(true);
  const center = mapPoint(moved, ref, mapped.rect.x + mapped.rect.width / 2, mapped.rect.y + mapped.rect.height / 2);
  expect(center.x).toBeCloseTo(1100, 6); expect(center.y).toBeCloseTo(1050, 6);
});

test("B6 registration maps the HER3 tumor focus onto the TROP2 focus", () => {
  const [trop2, her3, he] = review.panes;
  const focus = review.annotations.find(a => a.id === "focus")!;
  const h = focus.rects.her3!, t = focus.rects.trop2!;
  const p = mapPoint(her3, trop2, h.x + h.width / 2, h.y + h.height / 2);
  // Within ~1 mm (≈3800 px) of the TROP2 focus centre: registered at tissue scale, not per duct.
  expect(Math.hypot(p.x - (t.x + t.width / 2), p.y - (t.y + t.height / 2))).toBeLessThan(3800);
  expect(affineRotation(her3.toReference!)).toBeCloseTo(3.8, 0);
  expect(annotationRect(focus, he, review.panes)?.approximate).toBe(true);
});

test("unpublished review slides are reported, not silently dropped", () => {
  const slide = { slideId: review.panes[0].slideId } as PathologySlide;
  const { resolved, missing } = resolveReview(review, [slide]);
  expect(resolved.map(r => r.pane.key)).toEqual(["trop2"]);
  expect(missing.map(p => p.key)).toEqual(["her3", "he"]);
});
