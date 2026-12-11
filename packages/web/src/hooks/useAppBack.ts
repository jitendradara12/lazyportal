import { createContext, useContext, useEffect, useRef } from "react";
import { appBack } from "../lib/nativeInteractions";

// Tabs stay mounted. Only the visible tab should run clocks or handle Back.
export const TabActive = createContext(true);

export function useAppBack(active: boolean, callback: () => void, priority = 100) {
  const visible = useContext(TabActive);
  const current = useRef(callback);
  current.current = callback;
  useEffect(() => {
    if (active && visible) return appBack.add(() => current.current(), priority);
  }, [active, visible, priority]);
}
