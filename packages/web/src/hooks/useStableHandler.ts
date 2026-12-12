import { useCallback, useRef } from "react";
import { useCommitEffect } from "./useCommitEffect";

// Memoized rows and bars need stable handlers that always edit the latest committed plan.
export function useStableHandler<Args extends unknown[]>(handler: (...args: Args) => void) {
  const latest = useRef(handler);
  useCommitEffect(() => { latest.current = handler; });
  return useCallback((...args: Args) => latest.current(...args), []);
}
