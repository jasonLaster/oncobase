import { useLayoutEffect, useRef } from "react";
import { claimsSections, type ClaimsSectionPath } from "./claims-sections";

/** Links between the Claims pages. Its styles are in claims.css, which every Claims page adopts. */
export function ClaimsSectionNav({ current }: { current: ClaimsSectionPath }) {
  const strip = useRef<HTMLUListElement>(null);
  // On a phone the strip scrolls sideways. Before the first paint, bring the current tab fully into view,
  // centred where the strip allows, so a later page's tab is never hidden past the right edge.
  useLayoutEffect(() => {
    const list = strip.current;
    const link = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !link || list.scrollWidth <= list.clientWidth) return;
    const box = list.getBoundingClientRect(), tab = link.getBoundingClientRect();
    if (tab.left >= box.left && tab.right <= box.right - 28) return;
    list.scrollLeft += tab.left - box.left - (box.width - tab.width) / 2;
  }, [current]);
  return (
    <nav className="ce-sections" aria-label="Claims engine pages">
      <ul className="lp-container" ref={strip}>
        {claimsSections.map(({ path, label }) => (
          <li key={path}>
            <a href={path} aria-current={path === current ? "page" : undefined}>{label}</a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
