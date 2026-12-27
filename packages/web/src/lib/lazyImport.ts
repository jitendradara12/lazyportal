const RELOADED = "juet.chunk-reload";

/**
 * Wrap a dynamic import so a deployment that replaced this hashed chunk under a long-open tab
 * recovers by reloading once into the new shell, instead of surfacing a load error.
 */
export function lazyImport<T>(factory: () => Promise<T>, id: string) {
  // A tab can be tapped while Vite is still waiting for its stylesheet.
  // Join that exact import so the first render waits for both CSS and JS.
  let pending: Promise<T> | undefined;
  const read = () => pending ??= factory();
  const load = () => read().then(
    (module) => {
      try { if (sessionStorage.getItem(RELOADED) === id) sessionStorage.removeItem(RELOADED); } catch {}
      return module;
    },
    (error) => {
      const online = typeof navigator === "undefined" || navigator.onLine !== false;
      try {
        if (online && !sessionStorage.getItem(RELOADED)) {
          sessionStorage.setItem(RELOADED, id);
          location.reload();
          return new Promise<never>((_, reject) => {
            setTimeout(() => reject(error), 4000);
          });
        }
      } catch {}
      throw error;
    },
  );
  // Speculative downloads must never reload the student's current screen.
  // Allow another attempt on demand after a transient failure. Vite marks
  // failed CSS as seen, so only a fresh page can safely recover that case.
  function prefetch() {
    const attempt = read();
    void attempt.catch(error => {
      if (pending === attempt && !error?.message?.startsWith("Unable to preload CSS")) pending = undefined;
    });
  }
  return Object.assign(load, { prefetch });
}
