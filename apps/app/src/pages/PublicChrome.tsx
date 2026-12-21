import { ArrowRight, GitBranch, Menu } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PublicThemeControl } from "../PublicThemeControl";
import { DianaBrand, OncobaseBrand } from "./LandingBrands";
import { REPO_URL } from "./site";
import "./marketing-styles";

/** The id of the section nearest the top of the screen, for the header. */
export function useActiveSection(ids: readonly string[]) {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      let current: string | null = null;
      for (const id of ids) {
        const element = document.getElementById(id);
        if (element && element.getBoundingClientRect().top <= window.innerHeight * 0.35) current = id;
      }
      setActive(current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ids]);
  return active;
}

export type PublicPage = "claims" | "features";

/** oncobase.io's primary row. It never changes between that site's pages. The features page (which
 * now holds the comparison too) is labelled Knowledge Base. The Claims engine pages are still served at
 * /claims but are hidden from the header for now. */
const primaryPages: { id: PublicPage; href: string; label: string }[] = [
  { id: "features", href: "/features", label: "Knowledge Base" },
];

/**
 * The header the public pages share, with one branding per site.
 *
 * - The primary row (brand, Knowledge Base, theme, GitHub) is the same on every page. The Claims
 *   pages show only that row. The features page adds a sub header below it that lists its sections and
 *   tracks the one in view. Home and the guide use the single row too; their sections are not in the header. On phones the primary links join the sub header's single scrolling row, pinned at its left
 *   edge, so the header stays two rows tall.
 * - Diana's knowledge base is its own brand and has one row: the brand, the sections of the page
 *   (tracking the one in view), the theme toggle, and Sign in. It carries no Oncobase links up top. The
 *   sections hide on narrow screens, where the page is short enough to scroll.
 */
export function PublicHeader({
  brand = "oncobase",
  action = "github",
  current,
  navLabel,
  items = [],
}: {
  /** Diana's knowledge base (the landing page) or Oncobase (features and compare). */
  brand?: "diana" | "oncobase";
  action?: "github" | "sign-in";
  current?: PublicPage;
  navLabel?: string;
  items?: readonly (readonly [string, string])[];
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const active = useActiveSection(items.map(([id]) => id));
  const strip = useRef<HTMLElement>(null);
  // On a phone the links scroll sideways; keep the current one in view.
  useEffect(() => {
    const link = strip.current?.querySelector<HTMLElement>("[aria-current='location']");
    const bar = strip.current;
    if (link && bar && bar.scrollWidth > bar.clientWidth) {
      // On phones the primary links are pinned at the left; center the section in what is left.
      const pinned = bar.querySelector<HTMLElement>(".ft-sub-pages")?.offsetWidth ?? 0;
      bar.scrollTo({
        left: link.offsetLeft - pinned - (bar.clientWidth - pinned - link.offsetWidth) / 2,
        behavior: "smooth",
      });
    }
  }, [active]);
  const actions = (
    <div className="lp-header-actions">
      <PublicThemeControl />
      {action === "sign-in" ? (
        <a className="lp-button lp-button-small" href="/sign-in">
          Sign in <ArrowRight size={15} />
        </a>
      ) : (
        <a className="lp-button lp-button-small" href={REPO_URL} rel="noopener noreferrer" target="_blank">
          <GitBranch size={15} /> GitHub
        </a>
      )}
    </div>
  );
  if (brand === "diana") {
    return (
      <header className="lp-header-shell ft-header">
        <div className="ft-primary ft-single lp-container">
          <a className="lp-brand" href="/" aria-label="Diana TNBC home">
            <DianaBrand />
          </a>
          <nav aria-label={navLabel} className="ft-section-nav">
            {items.map(([id, label]) => (
              <a aria-current={active === id ? "location" : undefined} href={`#${id}`} key={id}>
                {label}
              </a>
            ))}
          </nav>
          {actions}
        </div>
      </header>
    );
  }
  // One row (with a menu on phones) unless the page has sections to list under the primary row.
  const compact = !current || items.length === 0;
  function closeMenu() {
    if (menu.current) menu.current.open = false;
  }
  function escapeMenu(event: React.KeyboardEvent) {
    if (event.key === "Escape" && menu.current?.open) {
      closeMenu();
      menu.current.querySelector("summary")?.focus();
    }
  }
  const links = (
    <>
      {primaryPages.map(({ id, href, label }) => (
        <a
          onClick={closeMenu}
          onKeyDown={escapeMenu}
          aria-current={current === id ? "page" : undefined}
          href={href}
          key={id}
        >
          {label}
        </a>
      ))}
      {compact &&
        items.map(([id, label]) => (
          <a
            onClick={closeMenu}
            onKeyDown={escapeMenu}
            aria-current={active === id ? "location" : undefined}
            href={`#${id}`}
            key={id}
          >
            {label}
          </a>
        ))}
    </>
  );
  return (
    <header className="lp-header-shell ft-header">
      <div className="ft-primary lp-container">
        <a className="lp-brand" href="/" aria-label="Oncobase home">
          <OncobaseBrand />
        </a>
        <nav aria-label="Main navigation" className="ft-primary-nav">
          {links}
        </nav>
        {actions}
        {compact && (
          <details
            className="ob-menu"
            ref={menu}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }}
          >
            <summary aria-label="Menu" onKeyDown={escapeMenu}>
              <Menu size={20} />
            </summary>
            <nav aria-label="Mobile navigation">{links}</nav>
          </details>
        )}
      </div>
      {!compact && (
        <div className="ft-subheader">
          <nav aria-label={navLabel} className="lp-container" ref={strip}>
            <span className="ft-sub-pages">
              {primaryPages.map(({ id, href, label }) => (
                <a aria-current={current === id ? "page" : undefined} href={href} key={id}>
                  {label}
                </a>
              ))}
            </span>
            {items.map(([id, label]) => (
              <a aria-current={active === id ? "location" : undefined} href={`#${id}`} key={id}>
                {label}
              </a>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
}
