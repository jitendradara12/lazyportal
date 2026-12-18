import { useMemo, type ReactNode } from "react";
import { features } from "@juet/core";
import { client } from "../lib/portal";
import { getCached, useFeature, sessionCacheKey } from "../hooks/useFeature";
import { useSemester } from "../hooks/useSemester";
import { usePageRefresh } from "../hooks/usePageRefresh";
import { FEATURE_TTL, isCurrentPortalDay } from "../lib/portalSchedule";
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

const holdNotice = "JUET reports a hold on your CGPA. Contact the Registry for details.";

interface SgpaLatest {
  onHold?: boolean;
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

// An empty SGPA result (including JUET's known 500) enables the grade
// card on first load. On refresh keep published data and its timestamp.
function keepPublished<T>(key: string | undefined, data: T, rows: (value: T) => unknown[], reason = "JUET returned no records.") {
  if (!rows(data).length) {
    const saved = getCached<T>(key).data;
    if (saved && rows(saved).length) throw new Error(`${reason} Showing saved results.`);
  }
  return data;
}

export function CgpaPanel({ session, modeToggle }: SectionProps & { modeToggle: ReactNode }) {
  const stale = FEATURE_TTL.marks;
  const latestKey = sessionCacheKey("marks.cgpa.latest", session);
  const lov = useFeature<SgpaLatest>({
    run: async () => {
      const result = await features.getSgpaLatest(client, session);
      return keepPublished<SgpaLatest>(latestKey, result, data => toTerms(data.semesters),
        result.onHold ? holdNotice : undefined);
    },
    deps: [session],
    enabled: true,
    cacheKey: latestKey,
    // Empty includes JUET's temporary SGPA 500 fallback. Recheck on the
    // next portal day the student opens CGPA, never on a timer.
    isFresh: updatedAt => isCurrentPortalDay(updatedAt) ||
      !!toTerms(getCached<SgpaLatest>(latestKey).data?.semesters).length,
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
  const detailKey = hasTerms && detailSty != null ? sessionCacheKey("marks.cgpa.detail", session, detailSty) : undefined;
  const detail = useFeature<unknown>({
    run: async () => keepPublished(detailKey,
      await features.getSgpaDetail(client, session, { studentid, stynumber: detailSty }),
      data => toCourses(detailRows(data))),
    deps: [session, detailSty, studentid],
    enabled: readDetail,
    cacheKey: detailKey,
    staleTimeMs: stale,
  });

  // Fallback: the grade card endpoint, only when SGPA has nothing.
  const useCard = lov.data != null && !hasTerms && !lov.error;
  const cardKey = sessionCacheKey("marks.grades.latest", session);
  const card = useFeature<GradesLatest>({
    run: async () => keepPublished<GradesLatest>(cardKey,
      await features.getGradesLatest(client, session), data => toCourses(data.rows)),
    deps: [session, lov.data?.onHold],
    enabled: useCard,
    cacheKey: cardKey,
    // During a hold the card may publish before the summary. An old
    // empty card should not hide newly available grades indefinitely.
    isFresh: updatedAt => !lov.data?.onHold || isCurrentPortalDay(updatedAt) ||
      !!getCached<GradesLatest>(cardKey).data?.rows.length,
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
  const cardDetailKey = regId ? sessionCacheKey("marks.grades.detail", session, regId) : undefined;
  const cardDetail = useFeature<Row[]>({
    run: async () => keepPublished<Row[]>(cardDetailKey,
      await features.getGradeCard(client, session, {
        registrationid: reg?.registrationid,
        branchid: card.data?.info?.branchid,
        programid: card.data?.info?.programid,
      }), toCourses),
    deps: [session, regId, card.data?.info?.branchid, card.data?.info?.programid],
    enabled: readCardDetail,
    cacheKey: cardDetailKey,
    staleTimeMs: stale,
  });

  const courses = useMemo(() => toCourses(detailRows(detail.data)), [detail.data]);
  const cardCourses = useMemo(
    () => toCourses(isDefaultReg ? card.data?.rows : cardDetail.data),
    [isDefaultReg, card.data, cardDetail.data],
  );
  const cardSemesters = card.data?.semesters ?? [];
  const showCard = !hasTerms && cardCourses.length > 0;

  const loadingLov = lov.data == null && !lov.error;
  const loadingCard = useCard && card.data == null && !card.error;
  const reads = [lov, detail, card, cardDetail];
  const busy = reads.some(read => read.loading || read.refreshing);
  // A release notification concerns the latest grades. Only a manual
  // refresh should also reread an older semester the student is viewing.
  const refresh = (manual: boolean) => Promise.allSettled([
    lov.refresh(),
    ...(readDetail && (manual || detailSty === latestActual?.sty) ? [detail.refresh()] : []),
    ...(useCard ? [manual && readCardDetail ? cardDetail.refresh() : card.refresh()] : []),
  ]);
  const pageRefresh = usePageRefresh("cgpa", session, busy, () => refresh(true));
  useTabRefresh("cgpa", () => { void refresh(false); });

  const isPortalEmpty =
    useCard && card.data != null && !card.error && !cardDetail.error && !cardDetail.loading &&
    !card.data.rows.length && cardCourses.length === 0;

  const subtitle = showCard && reg
    ? formatSemester(reg.registrationcode)
    : undefined;

  return (
    <div className="page">
      <TopBar title="Results" subtitle={subtitle} {...pageRefresh} refreshLabel="Refresh results" />
      <div className="page-body cgpa-page">
        <div className="page-toolbar">
          {modeToggle}
          {!hasTerms && !!card.data?.info && cardSemesters.length > 1 && (
            <SemesterPicker semesters={cardSemesters} value={regId} onChange={setRegId} disabled={cardDetail.loading} format={formatSemester} />
          )}
        </div>
        <AlertsPromptBanner />

        {useCard && lov.data?.onHold && <p className="muted page-note" role="status">{holdNotice}</p>}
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
                <h2>{lov.data?.onHold ? "No grade card available" : "No published results yet"}</h2>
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
                {detail.error && !lov.error && (
                  <SectionError label={`Semester ${selected} subjects`} error={detail.error} retry={detail.retry} />
                )}
                {detail.data != null && !detail.loading && !detail.error && courses.length === 0 && (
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
        {readCardDetail && !!card.data?.rows.length && !cardDetail.loading && !cardDetail.error && !showCard && (
          <p className="muted page-note">No grades published for this semester.</p>
        )}
        {showCard && (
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
