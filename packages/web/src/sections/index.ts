import { lazy, memo, type ComponentType, type ExoticComponent } from "react";
import type { SectionProps } from "../types";
import { UnavailableTab } from "../components/DataViews";
import { lazyImport } from "../lib/lazyImport";
import { MarksIcon, ExamsIcon, CalendarIcon } from "../components/icons";

/**
 * Code-split a section: its chunk loads on first use (or from `prefetchTabs`), keeping it out of
 * the startup bundle. `memo` keeps a mounted-but-hidden tab from re-rendering with the dashboard.
 */
const split = <P = SectionProps>(id: string, factory: () => Promise<{ default: ComponentType<P> }>) => {
  const load = lazyImport(factory, id);
  const Component = memo(lazy(() => load().catch(() => ({ default: UnavailableTab }))));
  return { Component, prefetch: load.prefetch };
};

const marks = split("marks", () => import("./marks").then((m) => ({ default: m.MarksSection })));
const exams = split("exams", () => import("./exams").then((m) => ({ default: m.ExamsSection })));
const calendar = split<object>("calendar", () => import("../pages/AcademicCalendarPage").then((m) => ({ default: m.AcademicCalendarPage })));

export const CalendarPage = calendar.Component;

interface TabEntry {
  id: string;
  label: string;
  Component: ComponentType<SectionProps> | ExoticComponent<SectionProps>;
  /** Flip to false to hide without deleting the file. */
  enabled?: boolean;
  Icon: ComponentType;
}

/**
 * Bottom-nav tabs between Attendance (always first, the landing tab) and More.
 * Each tab is a full page that renders its own TopBar.
 */
export const TABS: TabEntry[] = [
  { id: "marks", label: "Results", Component: marks.Component, Icon: MarksIcon },
  { id: "exams", label: "Exams", Component: exams.Component, Icon: ExamsIcon },
  { id: "calendar", label: "Calendar", Component: calendar.Component, Icon: CalendarIcon },
];

/** Warm every tab chunk once the first screen is idle, so first visits and offline use stay instant. */
export const prefetchTabs = () => [marks, exams, calendar].forEach((tab) => tab.prefetch());
