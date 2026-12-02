import type { PathologyReview } from "../review";
import { b6Trop2Her3Review } from "./b6-trop2-her3";

/** Guided reviews, opened at /tools/pathology-viewer?review=<id>. */
export const pathologyReviews: Record<string, PathologyReview> = { [b6Trop2Her3Review.id]: b6Trop2Her3Review };
