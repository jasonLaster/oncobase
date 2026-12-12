import { createRoot } from "react-dom/client";
import { useState } from "react";
import { WikiMermaidRenderer } from "../src/mermaid";
const { samples, count, unique } = (
  window as Window &
    typeof globalThis & {
      corpus: {
        samples: typeof import("./build").samples;
        count: number;
        unique: number;
      };
    }
).corpus;
const encode = (s: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const variants = {
  proposal: {
    label: "Proposal",
    description:
      "Compact spacing from Ink, curved paths from Tide. Teal highlights decision diamonds and active tasks. Custom palettes stay distinct.",
  },
  ink: {
    label: "Ink",
    description: "Compact spacing, straight connections and neutral outlines.",
  },
  tide: {
    label: "Tide",
    description: "Roomy nodes, sweeping paths and a stronger color hierarchy.",
  },
};
type Variant = keyof typeof variants;

function example(graph: string, variant: Variant) {
  if (variant === "proposal") return graph;
  const ink = variant === "ink";
  const config = graph.startsWith("gantt")
    ? { gantt: { barHeight: ink ? 19 : 26, barGap: ink ? 5 : 10 } }
    : {
        flowchart: ink
          ? {
              curve: "linear",
              padding: 8,
              nodeSpacing: 22,
              rankSpacing: 30,
              wrappingWidth: 205,
            }
          : {
              curve: "basis",
              padding: 16,
              nodeSpacing: 46,
              rankSpacing: 60,
              wrappingWidth: 250,
            },
      };
  return "%%{init: " + JSON.stringify(config) + "}%%\n" + graph;
}
function Gallery() {
  const [variant, setVariant] = useState<Variant>("proposal");
  const [dark, setDark] = useState(false);
  const [compare, setCompare] = useState(false);
  const [fit, setFit] = useState(false);
  return (
    <>
      <header>
        <div>
          <strong>Mermaid</strong> / Reader eval
        </div>
        <div className="switch" role="group" aria-label="Design">
          {(Object.keys(variants) as Variant[]).map((key) => (
            <button
              key={key}
              aria-pressed={variant === key}
              onClick={() => setVariant(key)}
            >
              {variants[key].label}
            </button>
          ))}
        </div>
        <nav>
          <button aria-pressed={compare} onClick={() => setCompare(!compare)}>
            Compare
          </button>
          <button aria-pressed={fit} onClick={() => setFit(!fit)}>
            Fit width
          </button>
          <button
            aria-pressed={dark}
            onClick={() => {
              document.documentElement.classList.toggle("dark", !dark);
              setDark(!dark);
            }}
          >
            Dark
          </button>
        </nav>
      </header>
      <main data-design={variant} className={fit ? "fit" : ""}>
        <h1>Diagram gallery</h1>
        <p>
          Diana TNBC · {samples.length} examples from {unique} distinct diagrams
          in {count} blocks
        </p>
        <p className="description">{variants[variant].description}</p>
        <nav className="jump" aria-label="Jump to example">
          {samples.map(({ path }, i) => (
            <a key={path} href={"#case-" + (i + 1)} title={path}>
              {String(i + 1).padStart(2, "0")}
            </a>
          ))}
        </nav>
        {samples.map(
          ({ path, graph, kind, features, alternative, edges }, i: number) => (
            <section key={path} id={"case-" + (i + 1)}>
              <div className="meta">
                <a href={"#case-" + (i + 1)}>
                  {String(i + 1).padStart(2, "0")}
                </a>{" "}
                {kind} {edges > 0 && " · " + edges + " edges"}
                {features.length > 0 && " · " + features.join(" · ")}
              </div>
              <h2>
                {path.split("/").pop()!.split(".md")[0].replaceAll("-", " ")}
              </h2>
              <div className="wiki-markdown">
                {compare && <b>Mermaid.js · Wiki</b>}
                <figure
                  className="mermaid-diagram mermaid-fallback"
                  data-graph={encode(example(graph, variant))}
                />
                {compare && (
                  <>
                    <b>Beautiful Mermaid · GitHub theme</b>
                    {alternative ? (
                      <div
                        className="mermaid-diagram"
                        dangerouslySetInnerHTML={{ __html: alternative[+dark] }}
                      />
                    ) : (
                      <p>Unavailable for this source</p>
                    )}
                  </>
                )}
              </div>
              <details>
                <summary>Source</summary>
                <small>{path}</small>
                <pre>{graph}</pre>
              </details>
            </section>
          ),
        )}
        <WikiMermaidRenderer key={variant} ganttAxisReferenceYear={2026} />
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Gallery />);
