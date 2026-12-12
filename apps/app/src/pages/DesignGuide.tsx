import { useEffect } from "react";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { designGuideMetadata } from "../special-route-metadata";
import { dianaUrl } from "../site-links";
import { ExampleAnswer } from "./ExampleAnswer";
import { PublicHeader } from "./PublicChrome";
import "./marketing-styles";

const sections = [
  ["identity", "Identity"],
  ["patterns", "Patterns"],
] as const;
const roles = ["page", "panel", "ink", "muted", "accent", "line"] as const;

function Palette() {
  return (
    <ul className="dg-colors">
      {roles.map((role) => (
        <li key={role}>
          <span style={{ background: `var(--lp-${role})` }} />
          <code>--lp-{role}</code>
        </li>
      ))}
    </ul>
  );
}

export default function DesignGuide() {
  useEffect(() => {
    updateClientRouteMetadata(designGuideMetadata());
  }, []);
  return (
    <div className="landing-page">
      <a className="lp-skip-link" href="#guide">
        Skip to content
      </a>
      <PublicHeader items={sections} navLabel="Guide sections" />
      <main className="lp-container dg" id="guide">
        <h1>Design guide</h1>
        <p>
          Two sites share a toolkit. Oncobase shows families how the software works. Diana’s site shares one
          family’s experience and invites anyone to learn alongside them.
        </p>
        <section id="identity">
          <h2>01 · Identity and color</h2>
          <p>
            Use the theme switch above to check both palettes. Reserve indigo for links, emphasis and the
            primary action. Use muted ink for supporting text.
          </p>
          <div className="dg-pair">
            <article className="ob-home">
              <a className="lp-text-link" href="/">
                Oncobase <ArrowRight size={16} />
              </a>
              <h3 className="ob-display">
                A private knowledge base <span>for your cancer care.</span>
              </h3>
              <p>
                Lead with a concrete task. Use a strong sans-serif heading, a short explanation and a working
                example.
              </p>
              <Palette />
            </article>
            <article className="village">
              <a className="lp-text-link" href={dianaUrl("/")}>
                Diana TNBC <ArrowRight size={16} />
              </a>
              <h3 className="village-display">
                It takes <span>a village.</span>
              </h3>
              <p>
                Write in the family’s voice. Pair editorial serif headlines with illustrated guides. Keep
                public learning easy to find.
              </p>
              <Palette />
            </article>
          </div>
        </section>
        <section id="patterns">
          <h2>02 · Actions and access</h2>
          <p>
            Give each section one clear next step. Name the destination. Pair a lock with explicit sign-in
            language for private pages.
          </p>
          <div className="dg-actions">
            <a className="lp-button" href={dianaUrl("/education")}>
              Explore what we’ve learned <ArrowRight size={16} />
            </a>
            <a className="lp-text-link" href={dianaUrl("/sign-in")}>
              <LockKeyhole size={15} /> Sign in to Diana’s knowledge base
            </a>
          </div>
          <h2>03 · Evidence and interaction</h2>
          <p>
            Keep the source beside the answer. Use fictional examples for demonstrations. Let readers inspect
            the original wording without leaving the page.
          </p>
          <ExampleAnswer />
        </section>
        <section>
          <h2>04 · Before shipping</h2>
          <ul>
            <li>
              Check 375, 393, 768 and 1440 pixels in both themes. Keep the home header to one row and actions
              at least 44 pixels tall.
            </li>
            <li>
              Use 16–20 pixel body text and short paragraphs. Check that the example is readable on a phone
              without zooming.
            </li>
            <li>
              Tab through every action. Verify visible focus, menu dismissal and the source disclosure with a
              keyboard.
            </li>
            <li>
              Open public links signed out. Confirm private links lead to sign-in and examples contain no
              personal records.
            </li>
          </ul>
          <p>When a pattern changes, update its shared component and the example here in the same change.</p>
          <a
            className="lp-text-link"
            href="https://github.com/jasonLaster/oncobase/blob/main/apps/app/src/pages/DesignGuide.tsx"
          >
            View guide source <ArrowRight size={16} />
          </a>
        </section>
      </main>
    </div>
  );
}
