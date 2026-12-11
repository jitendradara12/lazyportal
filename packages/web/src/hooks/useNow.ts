import { useContext, useEffect, useReducer } from "react";
import { TabActive } from "./useAppBack";

const DAY = 86_400_000;
const IST = 330 * 60_000;

// Tabs stay mounted. Read the clock on render so returning to a tab immediately
// reflects elapsed time, without scheduling any ticks while it's out of view.
export function useNow(resolution: "minute" | "day" = "minute") {
  const active = useContext(TabActive);
  const [, tick] = useReducer(n => n + 1, 0);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      const delay = resolution === "day" ? DAY - (now + IST) % DAY : 60_000 - now % 60_000;
      timer = setTimeout(refresh, delay);
    }
    function refresh() {
      schedule();
      if (document.visibilityState !== "hidden") tick();
    }
    schedule();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active, resolution]);
  return Date.now();
}
