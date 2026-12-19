import { Fragment, useEffect, useId, useState, type FocusEvent, type MouseEvent } from "react";
import { formatJsonPretty, tokenizeJson } from "./json-highlight";

export type JsonValueRef = {
  href: string;
  kind: string;
  title: string;
  detail: string;
  dest?: string;
};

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
}: {
  code: string;
  emphasizeKeys?: ReadonlySet<string>;
  valueRefs?: Readonly<Record<string, JsonValueRef>>;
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
    const width = Math.min(320, window.innerWidth - 24);
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12);
    const above = rect.top > 168;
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
            const isActive = active?.tokenStart === token.start;
            return (
              <a
                key={token.start}
                href={ref.href}
                className="jh-str jh-link"
                aria-describedby={isActive ? tipId : undefined}
                {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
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
          <span className="jh-tooltip-dest">
            {active.ref.dest ?? (/^https?:/.test(active.ref.href) ? "Open source in OnCo ↗" : "Read doc →")}
          </span>
        </span>
      )}
    </>
  );
}
