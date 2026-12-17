import "./results.css";
import { usePageRefresh } from "../hooks/usePageRefresh";
import { useId, useMemo, useState, type ReactNode } from "react";
import { usePersistentState } from "../hooks/usePersistentState";
import { selectionHaptic } from "../lib/nativeInteractions";
import { CgpaPanel } from "./cgpa";
import { features } from "@juet/core";
import { client } from "../lib/portal";
import { useFeature, sessionCacheKey, getCached } from "../hooks/useFeature";
import { useSemester } from "../hooks/useSemester";
import { FEATURE_TTL, isCurrentPortalDay } from "../lib/portalSchedule";
import { preloadPdfDecoder, readPdfText } from "../lib/readPdfText";
import {
  diffMarkRows,
  groupSubjectMarks,
  markRowKey,
  mergeMarkRows,
  partitionSubjectMarks,
  type MarkRow,
} from "../lib/marks.ts";
import { SectionError, ListSkeleton, formatSemester } from "../components/DataViews";
import { TopBar, SemesterPicker } from "../components/AppBar";
import { AlertsPromptBanner } from "../components/AlertsPromptBanner";
import { useTabRefresh } from "../hooks/useAlerts";
import { type SectionProps, type Semester } from "../types";
import { ScoreGroup } from "./results/ScoreGroup";

export type { MarkRow };

interface MarksDetail {
  rows: MarkRow[];
  updatedKeys?: string[];
  historyRecovered?: boolean;
  historyError?: string;
}

interface MarksLatest extends MarksDetail {
  semesters: Semester[];
  registrationid?: string | null;
  registrationcode?: string | null;
}

const MODES = [
  { value: "marks", label: "Marks" },
  { value: "cgpa", label: "CGPA" },
] as const;

/** Results tab: in-semester marks or SGPA/CGPA + grades, behind one toggle. */
export function MarksSection(props: SectionProps) {
  const [stored, setMode] = usePersistentState("results.mode", "marks");
  const mode = stored === "cgpa" ? "cgpa" : "marks";
  const toggle = (
    <div className="segmented-pill-toggle results-toggle" role="radiogroup" aria-label="Results view">
      {MODES.map((m) => (
        <button
          key={m.value}
          type="button"
          role="radio"
          aria-checked={mode === m.value}
          className={`segmented-pill ${mode === m.value ? "active" : ""}`}
          onClick={() => {
            if (mode === m.value) return;
            selectionHaptic();
            setMode(m.value);
          }}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
  return mode === "cgpa" ? <CgpaPanel {...props} modeToggle={toggle} /> : <MarksPanel {...props} modeToggle={toggle} />;
}

function combineMarks(previous: MarksDetail | null | undefined, incoming: MarkRow[]) {
  const saved = previous?.rows ?? [];
  return {
    rows: mergeMarkRows(saved, incoming),
    updatedKeys: previous?.historyRecovered === false ? [] : diffMarkRows(saved, incoming),
  };
}

function registration(data: MarksLatest | null) {
  return data?.registrationid ?? data?.semesters[0]?.registrationid;
}

// Keep the preview in memory. Only the completed request can change the
// persisted semester, timestamp or baseline used to identify new marks.
function useMarksPreview() {
  const [preview, setPreview] = useState<{ key: string; registrationid: string; rows: MarkRow[] } | null>(null);
  const start = (key: string, signal: AbortSignal) => {
    setPreview(null);
    return {
      signal,
      readPdfText,
      onRows({ registrationid, rows }: { registrationid: string; rows: MarkRow[] }) {
        preloadPdfDecoder();
        if (rows.length && registrationid != null) setPreview({ key, registrationid, rows });
      },
    };
  };
  return { preview, start };
}

function MarksPanel({ session, modeToggle }: SectionProps & { modeToggle: ReactNode }) {
  const headingBaseId = useId();
  const latestKey = sessionCacheKey("marks.latest", session);
  const [discovered, setDiscovered] = useState<{ key: string; semesters: Semester[] } | null>(null);
  const latestRead = useMarksPreview();
  const detailRead = useMarksPreview();
  const lov = useFeature<MarksLatest>({
    run: async (signal) => {
      const latest = await features.getMarksLatest(client, session, {
        ...latestRead.start(latestKey, signal),
        onSemesters: (sems) => {
          if (!sems.length && getCached<MarksLatest>(latestKey).data?.semesters.length) {
            throw new Error("JUET returned no semesters. Showing saved results.");
          }
          setDiscovered({ key: latestKey, semesters: sems });
        },
      });
      const previous = getCached<MarksLatest>(latestKey).data;
      const id = registration(latest);
      const saved = id != null && String(id) === String(registration(previous)) ? previous : null;
      return { ...latest, ...combineMarks(saved, latest.rows) };
    },
    deps: [session],
    enabled: true,
    cacheKey: latestKey,
    staleTimeMs: FEATURE_TTL.marks,
    isFresh: (updatedAt) => {
      const cached = getCached<MarksLatest>(latestKey).data;
      if (cached?.historyRecovered !== true) return false;
      // A 1-semester cache has no semester selector yet; recheck once per portal day
      // so newly published semesters appear without requiring a manual refresh.
      if ((cached.semesters?.length ?? 0) <= 1 && !isCurrentPortalDay(updatedAt)) return false;
      return true;
    },
  });
  const semesters = (discovered?.key === latestKey ? discovered.semesters : null) ?? lov.data?.semesters ?? [];
  const latestPreview = lov.refreshing && latestRead.preview?.key === latestKey ? latestRead.preview : null;
  const defaultSemId = registration(lov.data) ?? latestPreview?.registrationid ?? semesters[0]?.registrationid;
  const selectableSemesters = lov.data || lov.error || latestPreview ? semesters : undefined;
  const [semId, setSemId, sem] = useSemester(
    sessionCacheKey("semester", session, "marks"),
    selectableSemesters?.length ? selectableSemesters : undefined,
    undefined,
    lov.data ? lov.data.registrationid : latestPreview?.registrationid,
  );
  const isDefault = semesters.length > 0 && semId === String(defaultSemId);
  const detailKey = semId ? sessionCacheKey("marks.detail", session, semId) : undefined;
  const detail = useFeature<MarksDetail>({
    run: async (signal) => {
      const latest = await features.getMarks(client, session, {
        registrationid: sem?.registrationid,
        registrationcode: sem?.registrationcode,
        registrationdesc: sem?.registrationdesc,
        ...detailRead.start(detailKey!, signal),
      });
      const previous = getCached<MarksDetail>(detailKey).data;
      return { ...latest, ...combineMarks(previous, latest.rows) };
    },
    deps: [session, semId],
    enabled: sem !== null && !isDefault,
    cacheKey: detailKey,
    staleTimeMs: FEATURE_TTL.marks,
    isFresh: () => getCached<MarksDetail>(detailKey).data?.historyRecovered === true,
  });

  const showDefault = semesters.length === 0 || isDefault;
  const detailPreview = detail.refreshing && detailRead.preview?.key === detailKey ? detailRead.preview : null;
  const preview = showDefault ? latestPreview : detailPreview;
  const saved = showDefault ? lov.data : detail.data;
  const pending = useMemo(() => {
    if (!preview || String(preview.registrationid) !== semId) return null;
    if (showDefault && saved?.rows?.length && String(registration(lov.data)) !== semId) return null;
    // Rows without an exam identity cannot safely be merged before the report arrives.
    if (saved?.rows?.length && (saved.rows.some(row => !markRowKey(row)) || preview.rows.some(row => !markRowKey(row)))) return null;
    return combineMarks(saved, preview.rows);
  }, [preview, semId, saved, showDefault, lov.data]);
  const rawRows = pending?.rows ?? saved?.rows ?? [];
  const updatedKeys = pending?.updatedKeys ?? saved?.updatedKeys;
  const updatedSet = useMemo(() => new Set(updatedKeys), [updatedKeys]);
  const code =
    String(sem?.registrationcode ?? "").trim() ||
    String(sem?.registrationdesc ?? "").trim() ||
    (showDefault ? lov.data?.registrationcode : undefined);
  const semLabel = formatSemester(code);
  const error = (showDefault ? lov.error : detail.error) ?? (!pending && saved?.historyError);
  // Include the gaps between chained reads/semester selection, before their
  // effects start the next request. Those are still loading, not empty results.
  const loading = showDefault
    ? (lov.loading || (!error && (lov.data === null || (semesters.length > 0 && sem === null))))
    : (detail.loading || (!error && (sem === null || detail.data === null)));
  const retry = showDefault ? lov.retry : detail.retry;
  const { courses, labs } = useMemo(
    () => partitionSubjectMarks(groupSubjectMarks(rawRows)),
    [rawRows],
  );
  const hasBothGroups = courses.length > 0 && labs.length > 0;

  const pageRefresh = usePageRefresh(
    "marks",
    session,
    loading || lov.refreshing || detail.refreshing,
    () => (showDefault ? lov.refresh() : detail.refresh()),
  );

  useTabRefresh("marks", () => {
    void Promise.allSettled([
      lov.refresh(),
      ...(!isDefault && semId !== null ? [detail.refresh()] : []),
    ]);
  });

  return (
    <div className="page">
      <TopBar title="Results" subtitle={semLabel || undefined} {...pageRefresh} refreshLabel="Refresh marks" />
      <div className="page-body">
        <div className="page-toolbar">
          {modeToggle}
          {semesters.length > 1 && (
            <SemesterPicker semesters={semesters} value={semId} onChange={setSemId} disabled={loading && !pending} format={formatSemester} />
          )}
        </div>
        <AlertsPromptBanner />
        {pending && <p className="muted page-note" role="status">
          {saved?.rows?.length ? "Latest marks shown with saved scores. Checking full report…" : "Latest marks only. Loading earlier exams…"}
        </p>}
        {loading && rawRows.length === 0 && <ListSkeleton rows={4} label="Loading…" />}
        {courses.length > 0 && (
          <ScoreGroup
            title={hasBothGroups ? "Courses" : undefined}
            headingId={`${headingBaseId}-courses`}
            items={courses}
            semId={semId}
            updatedSet={updatedSet}
          />
        )}
        {labs.length > 0 && (
          <ScoreGroup
            title="Labs"
            headingId={`${headingBaseId}-labs`}
            items={labs}
            semId={semId}
            updatedSet={updatedSet}
          />
        )}
        {saved && rawRows.length === 0 && !error && !loading && (
          <p className="muted page-note">No marks records found for {semLabel || "this semester"}. They show up here once faculty upload them.</p>
        )}
        {error && <SectionError label="Marks" error={error} retry={retry} />}
      </div>
    </div>
  );
}
