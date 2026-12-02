import { PathologyReviewViewer, PathologyViewer, pathologyReviews } from "@oncobase/diagnostics/pathology";
import "./pathology-styles";
import { SpecialRouteMetadata } from "../shell/SpecialRouteMetadata";
import { assetHref } from "../wiki-assets";

export function PathologyViewerPage() {
  const reviewId = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("review");
  const review = reviewId ? pathologyReviews[reviewId] : undefined;
  return <><SpecialRouteMetadata />{review
    ? <PathologyReviewViewer review={review} resolveAsset={path => assetHref(path)} />
    : <PathologyViewer />}</>;
}
