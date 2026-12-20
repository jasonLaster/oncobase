import { Fragment, useEffect, useId, useState, type FocusEvent, type MouseEvent, type ReactNode } from "react";
import { formatJsonPretty, tokenizeJson } from "./json-highlight";

export type JsonValueRef = {
  href: string;
  kind: string;
  title: string;
  detail: string;
  dest?: string;
};

type TipPosition = {
  left: number;
  top: number;
  above: boolean;
};

type ActiveTip = TipPosition & {
  ref: JsonValueRef;
  tokenStart: number;
};

function computeTipPosition(el: HTMLElement): TipPosition {
  const rect = el.getBoundingClientRect();
  const width = Math.min(320, window.innerWidth - 24);
  const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12);
  const above = rect.top > 168;
  const top = above ? rect.top - 8 : rect.bottom + 8;
  return { left, top, above };
}

function useDismissOnEscapeOrScroll(open: boolean, dismiss: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDismiss = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      dismiss();
    };
    window.addEventListener("keydown", onDismiss);
    window.addEventListener("scroll", onDismiss, true);
    return () => {
      window.removeEventListener("keydown", onDismiss);
      window.removeEventListener("scroll", onDismiss, true);
    };
  }, [open, dismiss]);
}

function RefTooltip({ id, refData, pos }: { id: string; refData: JsonValueRef; pos: TipPosition }) {
  return (
    <span
      id={id}
      role="tooltip"
      className="jh-tooltip"
      data-above={pos.above || undefined}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
    >
      <span className="jh-tooltip-kind">{refData.kind}</span>
      <strong>{refData.title}</strong>
      <span className="jh-tooltip-detail">{refData.detail}</span>
      <span className="jh-tooltip-dest">
        {refData.dest ?? (/^https?:/.test(refData.href) ? "Open source in OnCo ↗" : "Read doc →")}
      </span>
    </span>
  );
}

/** Inline prose link that shares the same rich hover/focus tooltip as JsonCode. */
export function RefLink({
  refData,
  children,
  className = "ca-ref-link",
}: {
  refData: JsonValueRef;
  children: ReactNode;
  className?: string;
}) {
  const tipId = useId();
  const [pos, setPos] = useState<TipPosition | null>(null);
  const dismiss = () => setPos(null);
  useDismissOnEscapeOrScroll(pos !== null, dismiss);

  const external = /^https?:/.test(refData.href);
  return (
    <>
      <a
        href={refData.href}
        className={className}
        aria-describedby={pos ? tipId : undefined}
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        onMouseEnter={(e: MouseEvent<HTMLAnchorElement>) => setPos(computeTipPosition(e.currentTarget))}
        onMouseLeave={dismiss}
        onFocus={(e: FocusEvent<HTMLAnchorElement>) => setPos(computeTipPosition(e.currentTarget))}
        onBlur={dismiss}
      >
        {children}
      </a>
      {pos && <RefTooltip id={tipId} refData={refData} pos={pos} />}
    </>
  );
}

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

  useDismissOnEscapeOrScroll(active !== null, () => setActive(null));

  function showTip(ref: JsonValueRef, tokenStart: number, el: HTMLElement) {
    setActive({ ref, tokenStart, ...computeTipPosition(el) });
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
      {active && <RefTooltip id={tipId} refData={active.ref} pos={active} />}
    </>
  );
}
