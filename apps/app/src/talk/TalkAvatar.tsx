import { forwardRef, useEffect, useRef } from "react";
import type { AvatarReaction } from "./contract";
import sprigStill from "./sprig.webp";

type Props = { state: string; reaction: { kind: AvatarReaction; startedAt: number } | null };

export const TalkAvatar = forwardRef<HTMLSpanElement, Props>(function TalkAvatar({ state, reaction }, ref) {
  const surface = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const element = surface.current;
    const avatar = element?.parentElement;
    if (!element || !avatar) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let dispose: (() => void) | undefined;
    let mounted = true;

    const updateMotion = async () => {
      if (motion.matches) {
        dispose?.();
        dispose = undefined;
        return;
      }
      try {
        // Keep the renderer off the reader and call setup paths.
        const { mountSprig } = await import("./sprig-scene");
        if (mounted && !motion.matches && !dispose) dispose = mountSprig(element, avatar);
      } catch {
        // The still is already visible if the renderer fails to load or initialize.
      }
    };

    void updateMotion();
    motion.addEventListener("change", updateMotion);
    return () => {
      mounted = false;
      motion.removeEventListener("change", updateMotion);
      dispose?.();
    };
  }, []);

  return (
    <span
      ref={ref}
      className="wiki-vite-talk-avatar"
      data-state={state}
      data-reaction={reaction?.kind}
      data-reaction-start={reaction?.startedAt}
      aria-hidden="true"
    >
      <span className="wiki-vite-talk-avatar-halo" />
      <span className="wiki-vite-talk-avatar-surface" ref={surface}>
        <img src={sprigStill} alt="" draggable={false} />
      </span>
      {reaction && reaction.kind !== "twirl" && (
        <span className="wiki-vite-talk-sparkles" key={reaction.startedAt}>
          <span />
          <span />
          <span />
        </span>
      )}
    </span>
  );
});
