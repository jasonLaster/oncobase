import { useRef, useState, type CSSProperties } from "react";
type Panel = "sidebar" | "footer";
const storage = "atlas.sizes";
function saved(): Partial<Record<Panel, number>> {
  try {
    return JSON.parse(localStorage.getItem(storage) || "{}") || {};
  } catch {
    return {};
  }
}
export function usePanels() {
  const [sizes, set] = useState(saved);
  function resize(panel: Panel, value: number) {
    const next = { ...sizes, [panel]: value };
    set(next);
    try {
      localStorage.setItem(storage, JSON.stringify(next));
    } catch {
      /* storage disabled */
    }
  }
  const style = {
    "--side": sizes.sidebar && sizes.sidebar + "px",
    "--bottom": sizes.footer && sizes.footer + "px",
  } as CSSProperties;
  return { style, resize };
}
export function Divider({
  panel,
  resize,
  expand,
}: {
  panel: Panel;
  resize: (panel: Panel, size: number) => void;
  expand?: () => void;
}) {
  const vertical = panel === "sidebar";
  const drag = useRef<{ offset: number; size: number } | null>(null);
  const min = vertical ? 300 : 140;
  const max = vertical
    ? Math.max(min, window.innerWidth - 610)
    : Math.max(min, window.innerHeight - 350);
  function apply(value: number) {
    expand?.();
    resize(panel, Math.min(max, Math.max(min, Math.round(value))));
  }
  const dimension = (el: HTMLElement) =>
    vertical
      ? el.clientWidth
      : el.querySelector<HTMLElement>(".tray,.eval-body")?.clientHeight || min;
  return (
    <div
      className={"divider " + panel}
      role="separator"
      tabIndex={0}
      aria-label={"Resize " + panel}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        drag.current = {
          offset: vertical ? e.clientX : e.clientY,
          size: dimension(el.parentElement!),
        };
      }}
      onPointerMove={(e) => {
        if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId))
          return;
        apply(
          drag.current.size +
            drag.current.offset -
            (vertical ? e.clientX : e.clientY),
        );
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onDoubleClick={() =>
        apply(vertical ? window.innerWidth * 0.3 : window.innerHeight * 0.3)
      }
      onKeyDown={(e) => {
        const amount = vertical
          ? { ArrowLeft: 24, ArrowRight: -24 }
          : { ArrowUp: 24, ArrowDown: -24 };
        const diff = amount[e.key as keyof typeof amount];
        if (!diff) return;
        e.preventDefault();
        apply(dimension(e.currentTarget.parentElement!) + diff);
      }}
    />
  );
}
