import { useEffect, useLayoutEffect } from "react";

// SSR and the headless renderer have no layout phase.
export const useCommitEffect = typeof document !== "undefined" && typeof document.createElement === "function"
  ? useLayoutEffect : useEffect;
