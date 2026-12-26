import { resultsMode } from "../lib/storageKeys.ts";
import { Suspense, memo, useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useCommitEffect } from "../hooks/useCommitEffect";
import { TABS } from "../sections";
import { AttendancePage } from "./AttendancePage";
import { MorePage as LazyMorePage, ReconnectModal, prefetchIdle } from "../lazy";
import { ListSkeleton } from "../components/DataViews";
import { NavigationBar, type NavItem } from "../components/NavigationBar";
import { ShellContext, type Shell } from "../hooks/useShell";
import { AttendanceIcon, MoreIcon } from "../components/icons";
import type { Session } from "../types";
import { TabActive, useAppBack } from "../hooks/useAppBack";
import { selectionHaptic } from "../lib/nativeInteractions";
import { usePersistentState, writePersistentValue } from "../hooks/usePersistentState";
import {
  consumePendingNotificationAction,
  parseNotificationSearch,
  requestTabRefresh,
  subscribeNotificationAction,
  type AlertTab,
  type NotificationAction,
} from "../lib/alerts";

const HOME = "attendance";
// Hidden tabs stay mounted; memo keeps them from re-rendering on every tab switch or badge update.
const HomePage = memo(AttendancePage);
const MorePage = memo(LazyMorePage);
function TabLoading({ title, calendar = false }: { title: string; calendar?: boolean }) {
  return (
    <div className={calendar ? "page academic-calendar-page" : "page"}>
      <header className="app-bar">
        <div className="app-bar-titles">
          <div className="app-bar-title" aria-hidden="true">{title}</div>
          {calendar && <div className="app-bar-sub" />}
        </div>
        {calendar && <div className="calendar-loading-actions" aria-hidden="true" />}
      </header>
      <div className="page-body">
        <ListSkeleton rows={4} label={`Loading ${title}…`} />
      </div>
    </div>
  );
}

const tabs = TABS.filter((t) => t.enabled !== false);
const ids = new Set([HOME, ...tabs.map((t) => t.id), "more"]);
const tabFromHash = () => {
  const h = typeof window !== "undefined" ? window.location.hash.slice(1) : "";
  return ids.has(h) ? h : HOME;
};

export function DashboardPage({
  session,
  isExpired,
  isRecovering,
  onLogout,
  onSessionRenewed,
  onSelectInstitute,
}: {
  session: Session;
  isExpired?: boolean;
  isRecovering?: boolean;
  onLogout: () => void;
  onSessionRenewed?: (s: Session) => void;
  onSelectInstitute: (instituteid: string) => void;
}) {
  const [showRenewModal, setShowRenewModal] = useState(false);
  const [shorts, setShorts] = useState(0);
  const [discreetPreference, setDiscreetPreference] = usePersistentState("discreet", "false");
  const discreet = discreetPreference === "true";
  const onDiscreetChange = useCallback((next: boolean) => setDiscreetPreference(String(next)), [setDiscreetPreference]);

  // Silent recovery takes priority over the manual form.
  useEffect(() => {
    if (isRecovering || !isExpired) setShowRenewModal(false);
  }, [isExpired, isRecovering]);
  const shell = useMemo<Shell>(() => ({
    isExpired: Boolean(isExpired),
    isRecovering: Boolean(isRecovering),
    requestRenew: () => setShowRenewModal(true),
    setShorts,
  }), [isExpired, isRecovering]);

  const navItems: NavItem[] = [
    { id: HOME, label: "Attendance", Icon: AttendanceIcon, badge: shorts },
    ...tabs,
    { id: "more", label: "More", Icon: MoreIcon },
  ];
  const scrollByTab = useRef<Record<string, number>>({});
  const skipScrollRestore = useRef(true);
  // Mount a tab on its first visit, in the same render that selects it.
  const [{ tab, visited }, setNavigation] = useState(() => {
    const tab = tabFromHash();
    return { tab, visited: new Set([tab]) };
  });
  const visit = useCallback((next: string) => {
    setNavigation((prev) => prev.tab === next ? prev : { tab: next, visited: new Set(prev.visited).add(next) });
  }, []);

  const goHome = useCallback(() => {
    // A direct link may have no in-app history entry.
    history.replaceState(null, "", window.location.pathname + window.location.search);
    visit(HOME);
  }, [visit]);

  // Leaving home adds one entry. Subsequent switches replace it so Back returns home.
  const select = useCallback((next: string, source: "tap" | "notification" = "tap") => {
    const current = tabFromHash();
    if (next === current) {
      if (source === "tap") window.scrollTo({ top: 0 });
      return;
    }
    if (source === "tap") selectionHaptic();
    const currentScroll = window.scrollY;
    scrollByTab.current[current] = currentScroll;
    if (next === HOME) {
      if (source === "tap" && (history.state?.juetTab || history.state?.juetOverlay)) history.back();
      else {
        skipScrollRestore.current = (scrollByTab.current[HOME] ?? 0) === currentScroll;
        goHome();
      }
      return;
    }
    skipScrollRestore.current = (scrollByTab.current[next] ?? 0) === currentScroll;
    const hash = `#${next}`;
    if (current !== HOME) history.replaceState(history.state, "", hash);
    else if (history.state?.juetOverlay) {
      // Transfer the open picker's Back entry to the new tab. Its menus
      // must be able to pop back to that tab before returning home.
      history.replaceState({ juetTab: true }, "", hash);
      history.pushState({ juetOverlay: true }, "");
    } else history.pushState({ juetTab: true }, "", hash);
    visit(next);
  }, [goHome, visit]);
  useAppBack(tab !== HOME, goHome, 0);

  useEffect(() => {
    const onHash = () => visit(tabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [visit]);

  useEffect(() => {
    const applyAction = (action: NotificationAction) => {
      if (action.mode) writePersistentValue(resultsMode, action.mode);
      if (action.tab && !ids.has(action.tab)) return;
      if (action.tab) select(action.tab, "notification");
      if (action.refresh) requestTabRefresh(action.tab ?? (tabFromHash() as AlertTab), action.mode);
    };

    const searchAction = parseNotificationSearch(window.location.search);
    if (searchAction) {
      const cleanUrl = `${window.location.pathname}${window.location.hash}`;
      window.history.replaceState(window.history.state, "", cleanUrl);
      applyAction(searchAction);
    }
    void consumePendingNotificationAction().then((pending) => {
      if (pending) applyAction(pending);
    });
    return subscribeNotificationAction(applyAction);
  }, [select]);

  useEffect(prefetchIdle, []);

  useCommitEffect(() => {
    if (skipScrollRestore.current) {
      skipScrollRestore.current = false;
      return;
    }
    window.scrollTo({ top: scrollByTab.current[tab] ?? 0, behavior: "instant" });
  }, [tab]);

  return (
    <ShellContext.Provider value={shell}>
      <div className="dashboard-shell" data-discreet={discreet ? "" : undefined}>
        <main className="dash">
          <div className="tab-panel" hidden={tab !== HOME}>
            <TabActive.Provider value={tab === HOME}>
              <HomePage session={session} discreet={discreet} isExpired={isExpired} isRecovering={isRecovering} />
            </TabActive.Provider>
          </div>
          {tabs.map(({ id, label, Component }) =>
            visited.has(id) ? (
              <div key={`${id}:${String(session.instituteid ?? "")}`} className="tab-panel" hidden={tab !== id}>
                <TabActive.Provider value={tab === id}>
                  <Suspense fallback={<TabLoading title={id === "calendar" ? "Academic calendar" : label} calendar={id === "calendar"} />}>
                    <Component session={session} onLogout={onLogout} />
                  </Suspense>
                </TabActive.Provider>
              </div>
            ) : null,
          )}
          {visited.has("more") && (
            <div className="tab-panel" hidden={tab !== "more"}>
              <TabActive.Provider value={tab === "more"}>
                <Suspense fallback={<TabLoading title="More" />}>
                  <MorePage
                    session={session}
                    onLogout={onLogout}
                    onSelectInstitute={onSelectInstitute}
                    discreet={discreet}
                    onDiscreetChange={onDiscreetChange}
                  />
                </Suspense>
              </TabActive.Provider>
            </div>
          )}
        </main>
        <NavigationBar items={navItems} active={tab} onSelect={select} />
      </div>
      {showRenewModal && onSessionRenewed && (
        <Suspense fallback={null}>
          <ReconnectModal
            session={session}
            onRenewed={(s) => {
              setShowRenewModal(false);
              onSessionRenewed(s);
            }}
            onClose={() => setShowRenewModal(false)}
          />
        </Suspense>
      )}
    </ShellContext.Provider>
  );
}
