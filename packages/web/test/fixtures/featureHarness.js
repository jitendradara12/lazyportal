import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { useFeature, setCached } from "../../src/hooks/useFeature.ts";

// Exercise real React effects while the test controls the order of responses.
export function mount() {
  const root = createRoot(document.createElement("div"));
  const requests = [];
  let state;
  function Reader({ cacheKey, enabled }) {
    state = useFeature({
      cacheKey, enabled,
      run: () => new Promise((resolve, reject) => requests.push({ cacheKey, resolve, reject })),
    });
    return null;
  }
  return {
    select: (cacheKey, enabled = true) => root.render(createElement(Reader, { cacheKey, enabled })),
    read: () => [state?.data, state?.loading, state?.refreshing, state?.error, requests.length],
    refresh: () => state.refresh(),
    retry: () => state.retry(),
    resolve: (index, data) => requests[index].resolve(data),
    fail: (index) => requests[index].reject(new Error("offline")),
    keys: () => requests.map(request => request.cacheKey),
    setCached,
  };
}
