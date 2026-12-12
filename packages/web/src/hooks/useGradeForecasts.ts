import { useCallback, useEffect, useMemo, useState } from "react";
import { sessionCacheKey } from "./useFeature";
import { usePersistentState } from "./usePersistentState";
import { selectionHaptic } from "../lib/nativeInteractions";
import { cumulativeStats, type Term } from "../lib/cgpa";
import type { Session } from "../types";
import { parseForecasts, pruneForecasts, projectForecasts, requiredSgpaForTargets, type ForecastInput } from "../lib/forecast";
import { useStableHandler } from "./useStableHandler";

export function useGradeForecasts(session: Session, actualTerms: Term[]) {
  const forecastKey = sessionCacheKey("marks.cgpa.forecast", session);
  const [rawForecasts, setRawForecasts] = usePersistentState(forecastKey, null);
  // A local edit already has validated inputs. Decode only on mount or an external change.
  const [saved, setSaved] = useState<{ key: string; raw: string | null; inputs: Record<number, ForecastInput> }>();
  const inputs = useMemo(
    () => saved?.key === forecastKey && saved.raw === rawForecasts ? saved.inputs : parseForecasts(rawForecasts),
    [saved, forecastKey, rawForecasts],
  );
  const saveForecasts = useCallback((next: Record<number, ForecastInput>) => {
    const raw = Object.keys(next).length === 0 ? null : JSON.stringify(next);
    setSaved({ key: forecastKey, raw, inputs: next });
    setRawForecasts(raw);
  }, [forecastKey, setRawForecasts]);

  const forecasts = useMemo(() => pruneForecasts(actualTerms, inputs), [actualTerms, inputs]);
  const [draft, setDraft] = useState<{ key: string; sty: number; input: ForecastInput } | null>(null);
  const latestActual = actualTerms.at(-1) ?? null;
  const latestActualSty = latestActual?.sty ?? null;
  // A published result or another tab's saved plan takes precedence over a preview.
  const preview = draft && draft.key === forecastKey && draft.sty > (latestActualSty ?? 0) && !forecasts[draft.sty]
    ? draft : null;
  if (draft && !preview) setDraft(null);
  const { terms: projectedTerms, actualStats } = useMemo(
    () => projectForecasts(actualTerms, preview ? { ...forecasts, [preview.sty]: preview.input } : forecasts),
    [actualTerms, forecasts, preview],
  );
  useEffect(() => {
    if (forecasts !== inputs) saveForecasts(forecasts);
  }, [forecasts, inputs, saveForecasts]);

  // Reconcile during render so a newly published term never requests the old detail first.
  const [choice, choose] = useState<{ picked: number | null; latest: number | null }>({
    picked: null, latest: latestActualSty,
  });
  const setPicked = (picked: number | null) => {
    if (choice.picked !== picked || choice.latest !== latestActualSty) choose({ picked, latest: latestActualSty });
  };
  const { picked, latest } = choice;
  if (latest !== latestActualSty) {
    const advanced = latestActualSty != null && (latest == null || latestActualSty > latest);
    setPicked(advanced && picked != null && picked <= latestActualSty ? latestActualSty : picked);
  }

  // Another tab can remove the selected forecast. Fall back to a term that still exists.
  const pickedIdx = picked == null ? -1 : projectedTerms.findIndex((t) => t.sty === picked);
  const activeIdx = pickedIdx >= 0 ? pickedIdx : projectedTerms.length - 1;
  const activeTerm = projectedTerms[activeIdx] ?? null;
  const selected = activeTerm?.sty ?? null;
  const isForecastSelected = Boolean(activeTerm?.forecasted);
  const isActualSelected = activeTerm != null && !isForecastSelected;

  const prevTerm = activeIdx > 0 ? projectedTerms[activeIdx - 1] : null;
  const delta =
    activeTerm?.cgpa != null && prevTerm?.cgpa != null ? activeTerm.cgpa - prevTerm.cgpa : null;
  const cumStats = useMemo(
    () => (selected != null ? cumulativeStats(projectedTerms, selected) : null),
    [projectedTerms, selected],
  );

  const handleSelectSlot = useStableHandler((sty: number) => {
    const isActual = actualTerms.some((t) => t.sty === sty);
    if (!isActual && !forecasts[sty]) {
      const baseCgpa = latestActual?.cgpa ?? actualStats.cgpa;
      const defaultSgpa = baseCgpa != null ? Math.min(10, Math.max(4, Math.round(baseCgpa * 10) / 10)) : 8.0;
      setDraft({ key: forecastKey, sty, input: { sgpa: defaultSgpa, credits: actualStats.defaultTermCredits } });
    } else {
      setDraft(null);
    }
    setPicked(sty);
  });

  const resetTermForecast = () => {
    if (selected == null) return;
    selectionHaptic();
    if (preview) {
      setDraft(null);
    } else {
      const next = { ...forecasts };
      delete next[selected];
      saveForecasts(next);
    }
    setPicked(prevTerm?.sty ?? projectedTerms[activeIdx + 1]?.sty ?? null);
  };

  const activeForecast = selected != null && !isActualSelected ? preview?.input ?? forecasts[selected] : undefined;
  const activeForecastCredits = activeTerm?.credits || actualStats.defaultTermCredits;
  const targetRequirements = useMemo(() => {
    if (activeIdx < 1 || isActualSelected) return [];
    const priorTerms = projectedTerms.slice(0, activeIdx);
    return requiredSgpaForTargets(priorTerms, activeForecastCredits);
  }, [selected, activeIdx, isActualSelected, projectedTerms, activeForecastCredits]);

  return {
    projectedTerms, latestActual, activeTerm, selected, prevTerm, delta, cumStats,
    isForecastSelected, isActualSelected, activeForecast, targetRequirements,
    defaultCredits: actualStats.defaultTermCredits,
    handleSelectSlot, resetTermForecast,
    savePreview: preview ? () => {
      selectionHaptic();
      saveForecasts({ ...forecasts, [preview.sty]: preview.input });
      setDraft(null);
    } : undefined,
    updateForecast(next: ForecastInput) {
      if (preview) return setDraft({ ...preview, input: next });
      if (selected != null) saveForecasts({ ...forecasts, [selected]: next });
    },
  };
}
