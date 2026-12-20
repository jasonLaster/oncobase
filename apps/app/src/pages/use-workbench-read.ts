import { useEffect, useState } from "react";

type Read<T> = (signal: AbortSignal) => Promise<T>;
type Snapshot<T> = { read: Read<T>; data?: T; failed: boolean };

// A snapshot belongs to one request. Never expose an earlier record during a navigation.
export function useWorkbenchRead<T>(read: Read<T> | null, timeout?: number) {
  const [snapshot, publish] = useState<Snapshot<T>>();
  useEffect(() => {
    if (!read) return;
    const controller = new AbortController();
    const signal = timeout
      ? AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)])
      : controller.signal;
    read(signal).then(
      (data) => {
        if (!signal.aborted) publish({ read, data, failed: false });
      },
      () => {
        if (!controller.signal.aborted) publish({ read, failed: true });
      },
    );
    return () => {
      controller.abort();
    };
  }, [read, timeout]);
  return snapshot?.read === read ? snapshot : { data: undefined, failed: false };
}
