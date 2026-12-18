import { useEffect, useState } from "react";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { designGuideMetadata } from "../marketing-route-metadata";
import { dianaUrl } from "../site-links";
import { Thread, VillageScene } from "./VillageScene";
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
  const [replay, setReplay] = useState(0);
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
        <p>Oncobase explains the software. Diana’s site tells a family’s story.</p>
        <section id="identity">
          <h2>01 · Identity and color</h2>
          <p>
            Switch themes to compare palettes. Use indigo for actions and emphasis, muted ink for supporting
            text.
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
        <section id="village" className="village village-intro dg-scene">
          <div>
            <h2>
              Diana’s handmade{" "}
              <span>
                village
                <Thread key={replay} />
              </span>
            </h2>
            <p>
              Use felt, stitched seams, folded paper and warm light. Let a scene fill the width when it tells
              a story. Give each guide one visual metaphor and keep detailed diagrams inside.
            </p>
            <p>
              Draw the golden thread once, then let the star glint. Keep motion under three seconds, respect
              reduced motion and keep clinical pages still.
            </p>
            <button type="button" className="lp-text-link" onClick={() => setReplay((n) => n + 1)}>
              Replay motion ↻
            </button>
          </div>
          <VillageScene key={replay} />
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
              Test both themes at 375, 393, 768 and 1440 pixels. Keep home headers to one row and actions at
              least 44 pixels tall.
            </li>
            <li>Use 16–20 pixel body text. Check phone legibility without zoom.</li>
            <li>Check keyboard focus, menu dismissal and source disclosure.</li>
            <li>Test links signed out. Keep personal records out of examples.</li>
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
