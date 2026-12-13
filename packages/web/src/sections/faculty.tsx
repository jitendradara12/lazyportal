import { memo, useImperativeHandle, useMemo, useState, type Ref } from "react";
import { features } from "@juet/core";
import { client } from "../lib/portal";
import { useFeature, sessionCacheKey, getCached } from "../hooks/useFeature";
import { usePersistentState } from "../hooks/usePersistentState";
import { useSemester } from "../hooks/useSemester";
import { FEATURE_TTL } from "../lib/portalSchedule";
import { subjectName } from "../lib/attendanceCalc";
import {
  ListSkeleton,
  SectionError,
  titleCase,
  formatSemester,
} from "../components/DataViews";
import { SemesterPicker } from "../components/AppBar";
import type { SectionProps, Semester } from "../types";

export interface FacultyRow {
  subjectcode?: string;
  subjectdesc?: string;
  subjecttypedesc?: string;
  employeename?: string;
  credits?: string | number;
  subjectcomponentcode?: string;
  [key: string]: unknown;
}

export interface GroupedCourseFaculty {
  key: string;
  code: string;
  courseName: string;
  courseType: string;
  credits: string;
  instructors: { name: string; components: string[] }[];
}

export function groupCoursesAndFaculty(
  rows: FacultyRow[],
  catalog?: ReadonlyMap<string, { name?: string; type?: string }>,
): GroupedCourseFaculty[] {
  const byKey = new Map<string, GroupedCourseFaculty>();
  rows.forEach((r, i) => {
    const parsed = subjectName(r.subjectcode);
    const rawCode = String(r.subjectcode ?? "").trim();
    const code = parsed.badge || rawCode;
    const normCode = code.toUpperCase();
    const key = normCode || `row-${i}`;
    const cat = normCode ? catalog?.get(normCode) : undefined;
    const explicitDesc = r.subjectdesc ? titleCase(r.subjectdesc) : "";
    const parsedDesc = parsed.badge ? parsed.name : "";
    const courseName = explicitDesc || parsedDesc || cat?.name || "";
    const courseType = (r.subjecttypedesc ? titleCase(r.subjecttypedesc) : "") || cat?.type || "";
    const credits = r.credits != null && String(r.credits).trim() !== "" ? String(r.credits).trim() : "";

    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        key,
        code,
        courseName,
        courseType,
        credits,
        instructors: [],
      };
      byKey.set(key, entry);
    } else {
      if (!entry.courseName && courseName) entry.courseName = courseName;
      if (!entry.courseType && courseType) entry.courseType = courseType;
      if (!entry.credits && credits) entry.credits = credits;
    }

    const emp = r.employeename ? titleCase(r.employeename) : "";
    const comp = r.subjectcomponentcode ? String(r.subjectcomponentcode).trim().toUpperCase() : "";
    if (emp) {
      const existingInst = entry.instructors.find((inst) => inst.name.toLowerCase() === emp.toLowerCase());
      if (existingInst) {
        if (comp && !existingInst.components.includes(comp)) existingInst.components.push(comp);
      } else {
        entry.instructors.push({ name: emp, components: comp ? [comp] : [] });
      }
    }
  });

  return [...byKey.values()];
}

const CourseRow = memo(function CourseRow({ course }: { course: GroupedCourseFaculty }) {
  const headline = course.courseName || course.instructors.map((i) => i.name).join(", ") || course.code || "Course";
  const showInstructorsInMeta = Boolean(course.courseName) && course.instructors.length > 0;
  return (
    <li className="more-data-row">
      <div className="more-data-main">
        <span className="more-data-title">{headline}</span>
        <span className="more-data-meta">
          {course.code && <span className="att-code">{course.code}</span>}
          {showInstructorsInMeta ? (
            course.instructors.map((inst, idx) => (
              <span key={idx} className="more-faculty-chip">
                {inst.components.length > 0 && (
                  <span className="att-log-type-tag">{inst.components.join("/")}</span>
                )}
                <span>{inst.name}</span>
              </span>
            ))
          ) : (
            course.instructors.flatMap((inst) => inst.components).map((comp, idx) => (
              <span key={idx} className="att-log-type-tag">{comp}</span>
            ))
          )}
        </span>
      </div>
      {(course.courseType || course.credits) && (
        <div className="more-data-trailing-group">
          {course.courseType && <span className="more-data-tag">{course.courseType}</span>}
          {course.credits && <span className="more-data-trailing">{course.credits} cr</span>}
        </div>
      )}
    </li>
  );
});

export const FacultySection = memo(function FacultySection({ session, refreshRef }: SectionProps & {
  refreshRef?: Ref<() => Promise<unknown>>;
}) {
  const [open, setOpen] = usePersistentState("card.faculty", "0");
  const isOpen = open !== "0";
  // Keep the body mounted after the first toggle, including while it animates closed.
  const [touched, setTouched] = useState(false);
  const opened = isOpen || touched;
  const toggle = () => {
    setTouched(true);
    setOpen(isOpen ? "0" : "1");
  };

  const lov = useFeature<Semester[]>({
    run: () => features.getFacultyRegistrations(client, session),
    deps: [session],
    enabled: opened,
    cacheKey: sessionCacheKey("faculty.lov", session),
    staleTimeMs: FEATURE_TTL.faculty,
  });
  const [semId, setSemId, sem] = useSemester(sessionCacheKey("semester", session, "faculty"), lov.data);
  const detail = useFeature<{ rows: FacultyRow[]; totalcreditpoints?: unknown }>({
    run: () => features.getFaculties(client, session, { registrationid: sem?.registrationid }),
    deps: [session, semId],
    enabled: opened && sem !== null,
    cacheKey: semId ? sessionCacheKey("faculty.detail", session, semId) : undefined,
    staleTimeMs: FEATURE_TTL.faculty,
  });

  // More can explicitly refresh a closed card without enabling background reads.
  useImperativeHandle(refreshRef, () => () => Promise.allSettled([
    lov.refresh(),
    ...(sem !== null ? [detail.refresh()] : []),
  ]), [lov.refresh, sem, detail.refresh]);

  const rows = detail.data?.rows;
  const semesters = lov.data ?? [];

  const courses = useMemo(() => {
    if (!rows?.length) return [];
    const catalog = new Map<string, { name?: string; type?: string }>();
    const addCatalogRow = (r: { subjectcode?: string; subjectdesc?: string; subjecttypedesc?: string }) => {
      const parsed = subjectName(r.subjectcode);
      const code = (parsed.badge || String(r.subjectcode ?? "").trim()).toUpperCase();
      if (!code) return;
      const name = r.subjectdesc ? titleCase(r.subjectdesc) : (parsed.badge ? parsed.name : "");
      const type = r.subjecttypedesc ? titleCase(r.subjecttypedesc) : "";
      const prev = catalog.get(code);
      catalog.set(code, {
        name: prev?.name || name || undefined,
        type: prev?.type || type || undefined,
      });
    };

    const cachedAttInitial = getCached<{ rows?: FacultyRow[] }>(sessionCacheKey("att.initial", session)).data?.rows ?? [];
    const cachedAttDetail = semId ? (getCached<{ rows?: FacultyRow[] }>(sessionCacheKey("att.detail", session, semId)).data?.rows ?? []) : [];
    const cachedMarksLatest = getCached<{ rows?: FacultyRow[] }>(sessionCacheKey("marks.latest", session)).data?.rows ?? [];
    const cachedMarksDetail = semId ? (getCached<{ rows?: FacultyRow[] }>(sessionCacheKey("marks.detail", session, semId)).data?.rows ?? []) : [];

    for (const source of [cachedAttInitial, cachedAttDetail, cachedMarksLatest, cachedMarksDetail]) {
      if (Array.isArray(source)) source.forEach(addCatalogRow);
    }

    return groupCoursesAndFaculty(rows, catalog);
  }, [rows, session, semId]);

  const semLabel = formatSemester(sem?.registrationcode ?? sem?.registrationdesc);
  const error = lov.error ?? detail.error;
  const loading = lov.loading || detail.loading || (!error && opened && (
    lov.data === null || (semesters.length > 0 && sem === null) || (sem !== null && detail.data === null)
  ));
  const retry = lov.error ? lov.retry : detail.retry;
  const totalCredits = detail.data?.totalcreditpoints != null ? String(detail.data.totalcreditpoints).trim() : "";
  const badgeText = courses.length > 0
    ? `${courses.length} ${courses.length === 1 ? "course" : "courses"}${totalCredits ? ` · ${totalCredits} cr` : ""}`
    : (semLabel ? semLabel.toLowerCase() : "Courses, teachers & credits");
  const hasAction = Boolean(totalCredits) || semesters.length > 1;

  return (
    <section className={`m3-card ${isOpen ? "open" : "collapsed"}`} id="faculty">
      <div className="m3-card-header">
        <button type="button" className="m3-list-item m3-card-toggle-btn" onClick={toggle}
          aria-expanded={isOpen} aria-controls="faculty-body">
          <div className="m3-leading-icon-circle">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          </div>
          <div className="m3-item-content">
            <span className="m3-item-headline">Faculty &amp; courses</span>
            <span className="m3-item-supporting">{badgeText}</span>
          </div>
          <div className={`m3-trailing-chevron ${isOpen ? "open" : ""}`} aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </div>
        </button>
      </div>
      <div className={`m3-accordion-wrapper ${isOpen ? "expanded" : "collapsed"}`} id="faculty-body" aria-hidden={!isOpen}>
        <div className="m3-accordion-inner">
          <div className="m3-card-body">
            {hasAction && <div className="m3-expanded-action-bar">
              <div className="more-card-toolbar">
                {totalCredits ? (
                  <span className="more-credits-pill">
                    Total credits: <strong>{totalCredits}</strong>
                  </span>
                ) : <span />}
                <SemesterPicker semesters={semesters} value={semId} onChange={setSemId} disabled={loading} format={formatSemester} />
              </div>
            </div>}
            {opened && <>
              {loading && courses.length === 0 && <ListSkeleton rows={3} label="Loading…" variant="inline" />}
              {courses.length > 0 && (
                <ul className="more-data-list" aria-label="Courses and faculty">
                  {courses.map((course) => <CourseRow key={course.key} course={course} />)}
                </ul>
              )}
              {lov.data && courses.length === 0 && !error && !loading && (
                <p className="muted">No course or faculty records found for {semLabel || "this semester"}.</p>
              )}
              {error && <SectionError label="Faculty" error={error} retry={retry} />}
            </>}
          </div>
        </div>
      </div>
    </section>
  );
});
