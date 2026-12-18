import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useCommitEffect } from "./useCommitEffect.ts";
import {
  getCached,
  setCached,
  sessionCacheKey,
  getCacheGeneration,
  isCacheGenerationCurrent,
  invalidateCacheGeneration,
  requestFeature,
  pendingFeature,
  STALE_MS,
} from "../lib/featureCache.ts";

export {
  getCached,
  setCached,
  sessionCacheKey,
  getCacheGeneration,
  isCacheGenerationCurrent,
  invalidateCacheGeneration,
  requestFeature,
  STALE_MS,
};

interface UseFeatureOptions<T> {
  run: (signal: AbortSignal, reason: "refresh" | "retry") => Promise<T>;
  /** Extra deps that retrigger the fetch (e.g. selected semester id). */
  deps?: unknown[];
  /** When false, the fetch is skipped (for chained selects). */
  enabled?: boolean;
  /** Optional key to enable stale-while-revalidate local caching. */
  cacheKey?: string;
  /** Serialize different snapshots that write to the same persistent cache. */
  requestVersion?: string;
  /** Skip network when cache is fresher than this (default 2h). */
  staleTimeMs?: number;
  /** Custom freshness check (e.g. portal day schedule). Overrides staleTimeMs when provided. */
  isFresh?: (updatedAt: number | null) => boolean;
  /** Optional extra metadata to persist in the cache entry (e.g. checksum). */
  writeExtra?: Record<string, unknown> | ((data: T) => Record<string, unknown>);
}

function toMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export interface FeatureState<T> {
  cacheKey: string | undefined;
  data: T | null;
  updatedAt: number | null;
  error: string | null;
  loading: boolean;
  refreshing: boolean;
}

function createFeatureState<T>(cacheKey: string | undefined, enabled: boolean): FeatureState<T> {
  const { data, updatedAt } = getCached<T>(cacheKey);
  return { cacheKey, data, updatedAt, error: null, loading: enabled && data === null, refreshing: false };
}

/** Never expose one cache key's in-memory result as another key's data. */
export function resolveFeatureState<T>(
  state: FeatureState<T>,
  cacheKey: string | undefined,
  enabled: boolean,
): FeatureState<T> {
  return state.cacheKey === cacheKey ? state : createFeatureState<T>(cacheKey, enabled);
}

export function useFeature<T>(options: UseFeatureOptions<T>) {
  const { cacheKey, enabled = true, requestVersion, deps = [], staleTimeMs = STALE_MS, isFresh } = options;
  const [state, setState] = useState(() => createFeatureState<T>(cacheKey, enabled));
  const latest = useRef<UseFeatureOptions<T> | null>(options);
  const pending = useRef<Promise<unknown> | null>(null);
  useCommitEffect(() => {
    latest.current = options;
    return () => { latest.current = null; };
  }, [options]);

  const update = useCallback((patch: Partial<FeatureState<T>>) => {
    setState((prev) => {
      const base = resolveFeatureState(prev, cacheKey, enabled);
      const next = { ...base, ...patch };
      if (patch.refreshing && base.data === null) next.loading = true;
      // A fresh mount or a cache notification for our own result often changes nothing.
      return prev.cacheKey === cacheKey && prev.data === next.data && prev.updatedAt === next.updatedAt &&
        prev.error === next.error && prev.loading === next.loading && prev.refreshing === next.refreshing ? prev : next;
    });
  }, [cacheKey, enabled]);

  // A view can leave and rejoin a read without owning its lifetime.
  const observe = useCallback(async (request: Promise<{ data: T; updatedAt: number }>) => {
    const generation = getCacheGeneration();
    pending.current = request;
    const active = () => pending.current === request && isCacheGenerationCurrent(generation);
    update({ refreshing: true, error: null });
    try {
      const result = await request;
      if (active()) update({ ...result, loading: false, refreshing: false, error: null });
      return result.data;
    } catch (error) {
      if (active()) update({ error: toMessage(error), loading: false, refreshing: false });
      throw error;
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [update]);

  const start = useCallback((reason: "refresh" | "retry") => {
    const current = latest.current;
    if (!current || current.cacheKey !== cacheKey || current.requestVersion !== requestVersion) {
      return Promise.reject(new DOMException("Request cancelled.", "AbortError"));
    }
    return observe(requestFeature(cacheKey, signal => current.run(signal, reason), current.writeExtra, requestVersion));
  }, [cacheKey, requestVersion, observe]);

  const refresh = useCallback(() => start("refresh"), [start]);

  // Reconnect may renew the session and request a retry in the same tick.
  // Start the read in the effect with the newly committed institute and key.
  const [retryCount, retry] = useReducer((count: number) => count + 1, 0);
  const handledRetry = useRef(0);

  useEffect(() => {
    if (!cacheKey) return;
    const receive = (event: Event) => {
      if ((event as CustomEvent<{ key: string }>).detail?.key !== cacheKey) return;
      const { data, updatedAt } = getCached<T>(cacheKey);
      update({ data, updatedAt, error: null, loading: false });
    };
    window.addEventListener("juet:cache-updated", receive);
    return () => window.removeEventListener("juet:cache-updated", receive);
  }, [cacheKey, update]);

  useEffect(() => {
    const forced = handledRetry.current !== retryCount;
    handledRetry.current = retryCount;
    if (!enabled) {
      update({ loading: false, refreshing: false, error: null });
    } else {
      const { data, updatedAt } = getCached<T>(cacheKey);
      const fresh = isFresh ? isFresh(updatedAt) : updatedAt && Date.now() - updatedAt < staleTimeMs;
      const pendingRead = pendingFeature<T>(cacheKey, requestVersion);
      if (pendingRead) {
        void observe(pendingRead).catch(() => {});
      } else if (!forced && data !== null && updatedAt && fresh) {
        update({ data, updatedAt, loading: false, refreshing: false, error: null });
      } else {
        void start(forced ? "retry" : "refresh").catch(() => {}); // observe records the error
      }
    }
    return () => { pending.current = null; };
    // Fetches follow caller-controlled deps, not inline run/freshness functions.
  }, [start, retryCount, ...deps]);

  const { data, updatedAt, error, loading, refreshing } = resolveFeatureState(state, cacheKey, enabled);
  return { data, updatedAt, error, loading, refreshing, retry, refresh };
}
