import { useCallback, useEffect, useInsertionEffect, useRef, useState } from "react";

/** A callback whose identity never changes but always runs the latest closure.
 *
 *  App's handlers close over `projects`, `ports` and friends, so they were
 *  recreated on every render — which defeated `memo` on everything they were
 *  passed to. Wrapping them here gives children a stable prop while the body
 *  still sees current state. Must not be called during render. */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useInsertionEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}

/** A timestamp that advances once a minute, so "5m ago" labels don't freeze
    at whatever they said when the list last re-rendered for another reason. */
export function useMinuteTick(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/** Run `fn` once the main thread is idle (falls back to a short timeout on
    WebKit, which has no requestIdleCallback). Used to warm lazy chunks. */
export function whenIdle(fn: () => void): () => void {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(fn, { timeout: 2000 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(fn, 400);
  return () => window.clearTimeout(id);
}
