import { claimsSections, type ClaimsSectionPath } from "./claims-sections";

/** Links between the Claims pages. Its styles are in claims.css, which every Claims page adopts. */
export function ClaimsSectionNav({ current }: { current: ClaimsSectionPath }) {
  return (
    <nav className="ce-sections lp-container" aria-label="Claims engine pages">
      <ul>
        {claimsSections.map(({ path, label }) => (
          <li key={path}>
            <a href={path} aria-current={path === current ? "page" : undefined}>{label}</a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
