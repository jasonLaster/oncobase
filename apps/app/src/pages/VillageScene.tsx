import { images } from "../assets/images";
import { ResponsiveImage } from "./LandingShowcase";

export function Thread() {
  return (
    <svg aria-hidden="true" viewBox="0 0 245 27">
      <path
        pathLength="1"
        d="M3 15Q56 1 144 12C209 22 204 -3 189 3S188 29 242 9"
        stroke="#d89936"
        fill="none"
        strokeLinecap="round"
        strokeWidth="2.6"
      />
    </svg>
  );
}

export function VillageScene() {
  return (
    <div className="village-scene">
      <ResponsiveImage
        image={images.village}
        sizes="(max-width:760px) 95vw, (max-width:1200px) 50vw, 620px"
        fetchPriority="high"
        alt="Felt cells reading, writing and investigating together, connected by a golden thread"
      />
    </div>
  );
}
