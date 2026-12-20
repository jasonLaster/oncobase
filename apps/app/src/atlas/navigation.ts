import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { select, type Selection } from "./atlasData";

// Share in-flight reads with pointer previews and keep recent history instant.
// The cache is short-lived so revisits still recheck the corpus edition.
const recent = new Map<
  string,
  { expires: number; value: Promise<Selection> }
>();
function record(key: string) {
  const existing = recent.get(key);
  if (existing && existing.expires > Date.now()) return existing.value;
  recent.delete(key);
  if (recent.size >= 12) recent.delete(recent.keys().next().value!);
  const value = select(key, AbortSignal.timeout(15000));
  recent.set(key, { expires: Date.now() + 30000, value });
  value.catch(() => {
    if (recent.get(key)?.value === value) recent.delete(key);
  });
  return value;
}

export function warmRecord(key: string) {
  void record(key);
}

function findNeighbor(root: HTMLElement, key: string) {
  return Array.from(
    root.querySelectorAll<HTMLElement>(".stack [data-record]"),
  ).find((node) => node.dataset.record === key);
}

// Name just the two moving cards. The remaining links crossfade in place,
// including when a record occurs more than once in the same neighborhood.
function moveFocus(root: HTMLElement, key: string, commit: () => void) {
  const center = root.querySelector<HTMLElement>(".center");
  const previous = center?.dataset.record;
  if (
    !center ||
    !previous ||
    !document.startViewTransition ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    commit();
    return;
  }
  for (const node of root.querySelectorAll<HTMLElement>(".node"))
    node.style.viewTransitionName = "";
  const source = findNeighbor(root, key);
  if (source) source.style.viewTransitionName = "atlas-focus";
  center.style.viewTransitionName = "atlas-return";
  const transition = document.startViewTransition(() => {
    flushSync(commit);
    const next = root.querySelector<HTMLElement>(".center");
    if (next?.dataset.record !== key) return;
    next.style.viewTransitionName = "atlas-focus";
    const neighbor = findNeighbor(root, previous);
    if (neighbor) neighbor.style.viewTransitionName = "atlas-return";
  });
  // Interrupted transitions still commit their update and reject ready.
  void transition.ready.catch(() => {});
  return transition;
}

export function useSelection(key: string, search: string) {
  const root = useRef<HTMLDivElement>(null);
  const [item, setItem] = useState<Selection>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const [attempt, retry] = useState(0);
  const lastSearch = useRef(search);
  const pending = !!item && item.label.key !== key;
  useLayoutEffect(() => {
    if (!pending) lastSearch.current = search;
  }, [search, pending]);
  useEffect(() => {
    if (
      root.current?.querySelector<HTMLElement>(".center")?.dataset.record ===
      key
    )
      return;
    let active = true;
    let transition: ViewTransition | undefined;
    setFailure(undefined);
    record(key).then(
      (data) => {
        if (!active || !root.current) return;
        transition = moveFocus(root.current, key, () => {
          if (active) setItem(data);
        });
      },
      (error) => {
        if (active) setFailure({ key, message: error.message });
      },
    );
    return () => {
      active = false;
      transition?.skipTransition();
    };
  }, [key, attempt]);
  return {
    root,
    item,
    pending,
    params: new URLSearchParams(pending ? lastSearch.current : search),
    error: failure?.key === key ? failure.message : undefined,
    retry: () => retry((n) => n + 1),
  };
}
