import { resultsMode } from "../lib/storageKeys.ts";
import "./results.css";
import { usePageRefresh } from "../hooks/usePageRefresh";
import { useId, useMemo, type ReactNode } from "react";
import { usePersistentState } from "../hooks/usePersistentState";
import { selectionHaptic } from "../lib/nativeInteractions";
import { CgpaPanel } from "./cgpa";
import { useMarks } from "../hooks/useMarks";
import { groupSubjectMarks, partitionSubjectMarks, type MarkRow } from "../lib/marks.ts";
import { SectionError, ListSkeleton, formatSemester } from "../components/DataViews";
import { TopBar, SemesterPicker } from "../components/AppBar";
import { AlertsPromptBanner } from "../components/AlertsPromptBanner";
import { type SectionProps } from "../types";
import { ScoreGroup } from "./results/ScoreGroup";

export type { MarkRow };

const MODES = [
  { value: "marks", label: "Marks" },
  { value: "cgpa", label: "CGPA" },
] as const;

/** Results tab: in-semester marks or SGPA/CGPA + grades, behind one toggle. */
export function MarksSection(props: SectionProps) {
  const [stored, setMode] = usePersistentState(resultsMode, "marks");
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

function MarksPanel({ session, modeToggle }: SectionProps & { modeToggle: ReactNode }) {
  const headingBaseId = useId();
  const {
    semesters, semId, setSemId, sem, saved, pending, loading, busy, error, retry, refresh,
  } = useMarks(session);
  const rawRows = pending?.rows ?? saved?.rows ?? [];
  const updatedKeys = pending?.updatedKeys ?? saved?.updatedKeys;
  const updatedSet = useMemo(() => new Set(updatedKeys), [updatedKeys]);
  const semLabel = formatSemester(String(sem?.registrationcode ?? "").trim() || String(sem?.registrationdesc ?? "").trim());
  const { courses, labs } = useMemo(
    () => partitionSubjectMarks(groupSubjectMarks(rawRows)),
    [rawRows],
  );
  const hasBothGroups = courses.length > 0 && labs.length > 0;

  const pageRefresh = usePageRefresh("marks", session, busy, refresh);

  return (
    <div className="page">
      <TopBar title="Results" {...pageRefresh} refreshLabel="Refresh marks"
        subtitle={pending ? "Updating scores…" : undefined} />
      <div className="page-body">
        <div className="page-toolbar">
          {modeToggle}
          {semesters.length > 1 && (
            <SemesterPicker semesters={semesters} value={semId} onChange={setSemId} disabled={loading && !pending} format={formatSemester} />
          )}
        </div>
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
        <AlertsPromptBanner />
        {pending && <p className="muted page-note" role="status">
          {saved?.rows?.length ? "Latest marks shown with saved scores. Checking full report…" : "Latest marks only. Loading earlier exams…"}
        </p>}
        {error && <SectionError label="Marks" error={error} retry={retry} />}
      </div>
    </div>
  );
}
