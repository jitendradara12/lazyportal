import type { ReactNode } from "react";
import { useGradeHistory } from "../hooks/useGradeHistory";
import { usePageRefresh } from "../hooks/usePageRefresh";
import { formatCredits, formatGpa } from "../lib/cgpa";
import { SectionError, ListSkeleton } from "../components/DataViews";
import { TopBar } from "../components/AppBar";
import { AlertsPromptBanner } from "../components/AlertsPromptBanner";
import { type SectionProps } from "../types";
import { useGradeForecasts } from "../hooks/useGradeForecasts";
import { GpaChart } from "./results/GpaChart";
import { PaperTable } from "./results/GradeTable";
import { ForecastWorkbench } from "./results/ForecastWorkbench";

export function CgpaPanel({ session, modeToggle }: SectionProps & { modeToggle: ReactNode }) {
  const history = useGradeHistory(session);
  const pageRefresh = usePageRefresh("cgpa", session, history.busy, history.refresh);
  const {
    projectedTerms, activeTerm, selected, prevTerm, delta,
    isForecastSelected, isActualSelected, activeForecast, defaultCredits,
    handleSelectSlot, resetTermForecast, savePreview, updateForecast,
  } = useGradeForecasts(session, history.terms);
  const cumStats = activeTerm?.cumulative;
  const courses = activeTerm?.courses ?? [];

  return (
    <div className="page">
      <TopBar title="Results" {...pageRefresh} refreshLabel="Refresh results" />
      <div className="page-body cgpa-page">
        <div className="page-toolbar">{modeToggle}</div>

        {history.error && <SectionError label="CGPA" error={history.error} retry={history.retry} />}
        {history.loading && !history.ready && (
          <>
            <div className="cgpa-hero cgpa-placeholder" aria-hidden="true">
              <span className="m3-skeleton-bar" />
              <span className="m3-skeleton-bar" />
            </div>
            <div className="gpa-chart cgpa-placeholder" aria-hidden="true">
              <div className="gpa-plot" />
            </div>
            <ListSkeleton rows={3} variant="inline" label="Loading grades…" />
          </>
        )}

        {history.ready && (
          <>
            {activeTerm ? (
              <header className="cgpa-hero">
                {isForecastSelected && (
                  <div className="cgpa-actions">
                    {savePreview && (
                      <button type="button" className="cgpa-cancel" onClick={resetTermForecast}>Cancel</button>
                    )}
                    <button
                      type="button"
                      className={savePreview ? "cgpa-save" : "cgpa-clear"}
                      onClick={savePreview ?? resetTermForecast}
                      aria-label={savePreview ? `Save semester ${selected} forecast` : `Clear S${selected} forecast`}
                    >
                      {savePreview ? "Save" : `Clear S${selected}`}
                    </button>
                  </div>
                )}
                <p className="cgpa-hero-label">
                  {isForecastSelected ? "Projected CGPA" : "Cumulative GPA"}
                </p>
                <p className="cgpa-hero-figure" aria-live="polite" aria-atomic="true">
                  <span className="cgpa-hero-value">{formatGpa(activeTerm.cgpa)}</span>
                  <span className="cgpa-hero-scale">/ 10</span>
                </p>
                <p className="cgpa-hero-meta">
                  {delta != null && delta !== 0 && prevTerm && (
                    <span className={`cgpa-delta ${delta > 0 ? "is-up" : "is-down"}`}>
                      {delta > 0 ? "▲" : "▼"} {Math.abs(delta).toFixed(2)} from S{prevTerm.sty}
                    </span>
                  )}
                  {activeTerm.cgpa == null && activeTerm.sgpa != null && <span>CGPA needs all earlier grades.</span>}
                  {isActualSelected && cumStats && cumStats.credits > 0 && (
                    <span>
                      {formatCredits(cumStats.points)}/{formatCredits(cumStats.credits * 10)} pts ({formatCredits(cumStats.credits)} cr)
                    </span>
                  )}
                </p>
              </header>
            ) : (
              <header className="cgpa-empty">
                <h2>No published results yet</h2>
                <p>Tap + to forecast a semester.</p>
              </header>
            )}

            <GpaChart terms={projectedTerms} selected={selected} onSelect={handleSelectSlot} />

            {isActualSelected && (
              <section className="cgpa-term" aria-labelledby="cgpa-term-title">
                <div className="cgpa-term-head">
                  <h2 id="cgpa-term-title">Semester {selected}</h2>
                  <dl className="cgpa-term-stats">
                    <div><dt>SGPA</dt><dd>{formatGpa(activeTerm?.sgpa ?? null)}</dd></div>
                  </dl>
                </div>
                {courses.length > 0 && <PaperTable caption={`Semester ${selected} grades`} courses={courses} sum={activeTerm?.sum} />}
                {activeTerm?.sgpa == null && (
                  <p className="muted page-note">Grade card incomplete for semester {selected}.</p>
                )}
              </section>
            )}

            {!isActualSelected && selected != null && activeForecast && (
              <ForecastWorkbench
                key={selected}
                sty={selected}
                term={activeTerm}
                forecast={activeForecast}
                defaultCredits={defaultCredits}
                session={session}
                onUpdate={updateForecast}
              />
            )}
          </>
        )}
        <AlertsPromptBanner />
      </div>
    </div>
  );
}
