import { Fragment, useEffect, useId, useState, type FocusEvent, type MouseEvent } from "react";
import { formatJsonPretty, tokenizeJson, tokenizePseudo } from "./json-highlight";

export type JsonRefSource = {
  file: string;
  startLine: number;
  endLine?: number;
  lang: "ts" | "json";
  code: string;
};

export type JsonRefEdge = {
  rel: string;
  to: string;
};

export type JsonRefDb = {
  store: string;
  rows: readonly (readonly [string, string])[];
};

export type JsonValueRef = {
  href: string;
  kind: string;
  title: string;
  detail: string;
  fields?: readonly (readonly [string, string])[];
  dest?: string;
  tone?: "accent" | "teal" | "violet" | "amber" | "rose";
  source?: JsonRefSource;
  db?: JsonRefDb;
  edges?: readonly JsonRefEdge[];
};

function isInspectableRef(ref: JsonValueRef | undefined): boolean {
  return Boolean(ref && (ref.source || (ref.edges && ref.edges.length > 0)));
}

type ActiveTip = {
  ref: JsonValueRef;
  tokenStart: number;
  left: number;
  top: number;
  above: boolean;
};

export function JsonCode({
  code,
  emphasizeKeys,
  valueRefs,
  onSelectRef,
}: {
  code: string;
  emphasizeKeys?: ReadonlySet<string>;
  valueRefs?: Readonly<Record<string, JsonValueRef>>;
  onSelectRef?: (id: string, ref: JsonValueRef) => void;
}) {
  const tipId = useId();
  const [active, setActive] = useState<ActiveTip | null>(null);
  const tokens = tokenizeJson(formatJsonPretty(code));

  useEffect(() => {
    if (!active) return;
    const onDismiss = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      setActive(null);
    };
    window.addEventListener("keydown", onDismiss);
    window.addEventListener("scroll", onDismiss, true);
    return () => {
      window.removeEventListener("keydown", onDismiss);
      window.removeEventListener("scroll", onDismiss, true);
    };
  }, [active]);

  function showTip(ref: JsonValueRef, tokenStart: number, el: HTMLElement) {
    const rect = el.getBoundingClientRect();
    const width = Math.min(360, window.innerWidth - 24);
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12);
    const above = rect.top > (ref.fields?.length ? 250 : 168);
    const top = above ? rect.top - 8 : rect.bottom + 8;
    setActive({ ref, tokenStart, left, top, above });
  }

  return (
    <>
      {tokens.map((token) => {
        if (token.kind === "plain") return <Fragment key={token.start}>{token.text}</Fragment>;
        if (token.kind === "str" && valueRefs) {
          const raw = token.text.slice(1, -1);
          const ref = valueRefs[raw];
          if (ref) {
            const external = /^https?:/.test(ref.href);
            const inspectable = Boolean(onSelectRef && isInspectableRef(ref));
            const isActive = active?.tokenStart === token.start;
            return (
              <a
                key={token.start}
                href={ref.href}
                className="jh-str jh-link"
                aria-describedby={isActive ? tipId : undefined}
                {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                onClick={
                  inspectable
                    ? (e: MouseEvent<HTMLAnchorElement>) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                        e.preventDefault();
                        setActive(null);
                        onSelectRef?.(raw, ref);
                      }
                    : undefined
                }
                onMouseEnter={(e: MouseEvent<HTMLAnchorElement>) => showTip(ref, token.start, e.currentTarget)}
                onMouseLeave={() => setActive((cur) => (cur?.tokenStart === token.start ? null : cur))}
                onFocus={(e: FocusEvent<HTMLAnchorElement>) => showTip(ref, token.start, e.currentTarget)}
                onBlur={() => setActive((cur) => (cur?.tokenStart === token.start ? null : cur))}
              >
                {token.text}
              </a>
            );
          }
        }
        const emphasized = token.kind === "key" && emphasizeKeys?.has(token.text.slice(1, -1));
        return (
          <span key={token.start} className={emphasized ? "jh-key ce-key" : `jh-${token.kind}`}>
            {token.text}
          </span>
        );
      })}
      {active && (
        <span
          id={tipId}
          role="tooltip"
          className="jh-tooltip"
          data-above={active.above || undefined}
          style={{ left: `${active.left}px`, top: `${active.top}px` }}
        >
          <span className="jh-tooltip-kind">{active.ref.kind}</span>
          <strong>{active.ref.title}</strong>
          <span className="jh-tooltip-detail">{active.ref.detail}</span>
          {active.ref.fields && active.ref.fields.length > 0 && (
            <span className="jh-tooltip-meta">
              {active.ref.fields.map(([label, val]) => (
                <span key={label} className="jh-tooltip-row">
                  <span className="jh-tooltip-k">{label}</span>
                  <span className="jh-tooltip-v">{val}</span>
                </span>
              ))}
            </span>
          )}
          <span className="jh-tooltip-dest">
            {onSelectRef && isInspectableRef(active.ref)
              ? "Click to inspect source & graph · ⌘-click for GitHub"
              : (active.ref.dest ?? (/^https?:/.test(active.ref.href) ? "Open source in OnCo ↗" : "Read doc →"))}
          </span>
        </span>
      )}
    </>
  );
}

export function PseudoCode({ code }: { code: string }) {
  const tokens = tokenizePseudo(code);
  return (
    <>
      {tokens.map((token) =>
        token.kind === "plain" ? (
          <Fragment key={token.start}>{token.text}</Fragment>
        ) : (
          <span key={token.start} className={`jh-${token.kind}`}>
            {token.text}
          </span>
        ),
      )}
    </>
  );
}

/** Syntax-highlighted TypeScript or JSON source excerpt with real line numbers and clickable graph IDs. */
export function SourceCodeLines({
  source,
  activeId,
  valueRefs,
  onSelectRef,
}: {
  source: JsonRefSource;
  activeId: string;
  valueRefs?: Readonly<Record<string, JsonValueRef>>;
  onSelectRef?: (id: string, ref: JsonValueRef) => void;
}) {
  const lines = source.code.split("\n");
  const exactLineCount = source.endLine !== undefined && lines.length === source.endLine - source.startLine + 1;
  const lineBase = exactLineCount ? source.startLine : 1;
  const tokenize = source.lang === "json" ? tokenizeJson : tokenizePseudo;
  return (
    <div className="ca-src-lines">
      {lines.map((line, i) => {
        const lineNo = lineBase + i;
        const tokens = tokenize(line);
        return (
          <div key={lineNo} className="ca-src-line">
            <span className="ca-src-ln" aria-hidden="true">
              {lineNo}
            </span>
            <span className="ca-src-code">
              {tokens.length === 0
                ? " "
                : tokens.map((token) => {
                    if (token.kind === "plain") return <Fragment key={token.start}>{token.text}</Fragment>;
                    if (token.kind === "str" && valueRefs && onSelectRef) {
                      const raw = token.text.slice(1, -1);
                      const target = raw !== activeId ? valueRefs[raw] : undefined;
                      if (target && isInspectableRef(target)) {
                        return (
                          <button
                            key={token.start}
                            type="button"
                            className="jh-str jh-link ca-src-hop"
                            title={`Jump to ${raw} (${target.kind})`}
                            onClick={() => onSelectRef(raw, target)}
                          >
                            {token.text}
                          </button>
                        );
                      }
                    }
                    return (
                      <span key={token.start} className={`jh-${token.kind}`}>
                        {token.text}
                      </span>
                    );
                  })}
            </span>
          </div>
        );
      })}
    </div>
  );
}
