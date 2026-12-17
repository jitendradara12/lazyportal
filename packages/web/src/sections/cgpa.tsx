import { useMemo, useState, type ReactNode } from "react";
import { features } from "@juet/core";
import { client } from "../lib/portal";
import { useFeature, sessionCacheKey } from "../hooks/useFeature";
import { useSemester } from "../hooks/useSemester";
import { usePageRefresh } from "../hooks/usePageRefresh";
import { FEATURE_TTL } from "../lib/portalSchedule";
import { detailRows, formatCredits, formatGpa, toCourses, toTerms } from "../lib/cgpa";
import { SectionError, ListSkeleton, formatSemester } from "../components/DataViews";
import { TopBar, SemesterPicker } from "../components/AppBar";
import { AlertsPromptBanner } from "../components/AlertsPromptBanner";
import { useTabRefresh } from "../hooks/useAlerts";
import { type SectionProps, type Semester } from "../types";
import { useGradeForecasts } from "../hooks/useGradeForecasts";
import { GpaChart } from "./results/GpaChart";
import { PaperTable } from "./results/GradeTable";
import { ForecastWorkbench } from "./results/ForecastWorkbench";

type Row = Record<string, unknown>;

interface SgpaLatest {
  student: { studentid?: string; stynumber?: string | number } | null;
  currentsem?: string | number | null;
  semesters: Row[];
}

interface GradesLatest {
  info: { branchid?: string; programid?: string } | null;
  semesters: Semester[];
  registrationid?: string | null;
  registrationcode?: string | null;
  rows: Row[];
}

export function CgpaPanel({ session, modeToggle }: SectionProps & { modeToggle: ReactNode }) {
  const stale = FEATURE_TTL.marks;
  const [showCredits, setShowCredits] = useState(false);
  const credits = useFeature<{ required: number; earned: number; registered: number; remaining: number }>({
    run: signal => features.getDegreeProgress(client, session, { signal }),
    deps: [session],
    enabled: showCredits && !!session.enrollmentno,
    cacheKey: sessionCacheKey("marks.credits", session),
  });
  const lov = useFeature<SgpaLatest>({
    run: () => features.getSgpaLatest(client, session),
    deps: [session],
    enabled: true,
    cacheKey: sessionCacheKey("marks.cgpa.latest", session),
    staleTimeMs: stale,
  });
  const actualTerms = useMemo(() => toTerms(lov.data?.semesters), [lov.data]);
  const hasTerms = actualTerms.length > 0;

  const {
    projectedTerms, latestActual, activeTerm, selected, prevTerm, delta, cumStats,
    isForecastSelected, isActualSelected, activeForecast, defaultCredits,
    handleSelectSlot, resetTermForecast, savePreview, updateForecast,
  } = useGradeForecasts(session, actualTerms);
  const studentid = lov.data?.student?.studentid;
  const detailSty = isActualSelected ? selected : latestActual?.sty ?? null;

  const readDetail = hasTerms && detailSty != null && !!studentid;
  const detail = useFeature<unknown>({
    run: () => features.getSgpaDetail(client, session, { studentid, stynumber: detailSty }),
    deps: [session, detailSty, studentid],
    enabled: readDetail,
    cacheKey:
      hasTerms && detailSty != null
        ? sessionCacheKey("marks.cgpa.detail", session, detailSty)
        : undefined,
    staleTimeMs: stale,
  });

  // Fallback: the grade card endpoint, only when SGPA has nothing.
  const useCard = !hasTerms && (lov.data != null || features.isSgpaUnavailable(lov.cause));
  const card = useFeature<GradesLatest>({
    run: () => features.getGradesLatest(client, session),
    deps: [session],
    enabled: useCard,
    cacheKey: sessionCacheKey("marks.grades.latest", session),
    staleTimeMs: stale,
  });
  const defaultRegId = card.data?.registrationid ?? card.data?.semesters?.[0]?.registrationid;
  const [regId, setRegId, reg] = useSemester(
    sessionCacheKey("semester", session, "grades"),
    card.data?.semesters,
    undefined,
    card.data?.registrationid,
  );
  const isDefaultReg = regId === String(defaultRegId);
  const readCardDetail = useCard && reg !== null && !isDefaultReg && Boolean(card.data?.info);
  const cardDetail = useFeature<Row[]>({
    run: () =>
      features.getGradeCard(client, session, {
        registrationid: reg?.registrationid,
        branchid: card.data?.info?.branchid,
        programid: card.data?.info?.programid,
      }),
    deps: [session, regId, card.data?.info?.branchid, card.data?.info?.programid],
    enabled: readCardDetail,
    cacheKey: regId ? sessionCacheKey("marks.grades.detail", session, regId) : undefined,
    staleTimeMs: stale,
  });

  const courses = useMemo(() => toCourses(detailRows(detail.data)), [detail.data]);
  const cardCourses = useMemo(
    () => toCourses(isDefaultReg ? card.data?.rows : cardDetail.data),
    [isDefaultReg, card.data, cardDetail.data],
  );
  const cardSemesters = card.data?.semesters ?? [];

  const loadingLov = lov.data == null && !lov.error;
  const loadingCard = useCard && card.data == null && !card.error;
  const reads = [lov, detail, card, cardDetail, credits];
  const busy = reads.some(read => read.loading || read.refreshing);
  const refreshAll = () => Promise.allSettled([
    lov.refresh(),
    ...(showCredits && session.enrollmentno ? [credits.refresh()] : []),
    ...(readDetail ? [detail.refresh()] : []),
    ...(useCard ? [card.refresh()] : []),
    ...(readCardDetail ? [cardDetail.refresh()] : []),
  ]);
  const pageRefresh = usePageRefresh("marks", session, busy, refreshAll);
  useTabRefresh("cgpa", () => { void refreshAll(); });

  const isPortalEmpty =
    useCard && !lov.error && card.data != null && !card.error && !cardDetail.loading && cardCourses.length === 0;

  const subtitle = useCard && cardCourses.length > 0 && reg
    ? formatSemester(reg.registrationcode)
    : undefined;

  return (
    <div className="page">
      <TopBar title="Results" subtitle={subtitle} {...pageRefresh} refreshLabel="Refresh results" />
      <div className="page-body cgpa-page">
        <div className="page-toolbar">
          {modeToggle}
          {useCard && cardSemesters.length > 1 && cardCourses.length > 0 && (
            <SemesterPicker semesters={cardSemesters} value={regId} onChange={setRegId} disabled={cardDetail.loading} format={formatSemester} />
          )}
        </div>
        <AlertsPromptBanner />
        {session.enrollmentno && (
          <details className="degree-progress" onToggle={event => setShowCredits(event.currentTarget.open)}>
            <summary>Degree credits</summary>
            {credits.loading && <p role="status">Checking credits…</p>}
            {credits.error && <SectionError label="Credits" error={credits.error} retry={credits.retry} />}
            {credits.data && (credits.data.required > 0 ? (
              <>
                <progress aria-label="Credits earned" max={credits.data.required} value={credits.data.earned} />
                <p>{formatCredits(credits.data.earned)} of {formatCredits(credits.data.required)} earned
                  {" · "}{formatCredits(credits.data.registered)} registered</p>
                <small className="muted">{formatCredits(credits.data.remaining)} left if you pass all registered courses</small>
              </>
            ) : <p>JUET hasn’t published a credit requirement.</p>)}
          </details>
        )}

        {lov.error && <SectionError label="CGPA" error={lov.error} retry={lov.retry} />}
        {(loadingLov || loadingCard) && <ListSkeleton rows={3} label="Loading…" />}

        {(hasTerms || isPortalEmpty) && (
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
                  <span className="cgpa-hero-value">{formatGpa(activeTerm?.cgpa ?? latestActual?.cgpa ?? null)}</span>
                  <span className="cgpa-hero-scale">/ 10</span>
                </p>
                <p className="cgpa-hero-meta">
                  {delta != null && Math.abs(delta) >= 0.005 && prevTerm && (
                    <span className={`cgpa-delta ${delta > 0 ? "is-up" : "is-down"}`}>
                      {delta > 0 ? "▲" : "▼"} {Math.abs(delta).toFixed(2)} from S{prevTerm.sty}
                    </span>
                  )}
                  {isActualSelected && cumStats && cumStats.credits > 0 && (
                    <span>
                      {formatCredits(cumStats.points)}/{formatCredits(cumStats.maxPoints)} pts ({formatCredits(cumStats.credits)} cr)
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
                {detail.loading && courses.length === 0 && <ListSkeleton rows={3} variant="inline" label="Loading subjects…" />}
                {courses.length > 0 && <PaperTable caption={`Semester ${selected} grades`} courses={courses} />}
                {detail.error && (
                  <SectionError label={`Semester ${selected} subjects`} error={detail.error} retry={detail.retry} />
                )}
                {detail.data != null && !detail.loading && !detail.error && (
                  <p className="muted page-note">JUET hasn't published subject grades for semester {selected}.</p>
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

        {useCard && card.error && <SectionError label="Grade card" error={card.error} retry={card.retry} />}
        {useCard && cardDetail.error && <SectionError label="Grade card" error={cardDetail.error} retry={cardDetail.retry} />}
        {useCard && cardCourses.length > 0 && (
          <section className="cgpa-term">
            <div className="cgpa-term-head">
              <h2>{formatSemester(reg?.registrationcode) || "Grade card"}</h2>
            </div>
            <PaperTable caption="Grade card" courses={cardCourses} />
          </section>
        )}
      </div>
    </div>
  );
}
