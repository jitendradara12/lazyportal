import "./more.css";
import { Suspense, useCallback, useRef, useState, type FormEvent } from "react";
import { Capacitor } from "@capacitor/core";
import { usePageRefresh } from "../hooks/usePageRefresh";
import { parseAttendanceTargetChoices, useAttendanceTargets, useDefaultAttendanceTarget } from "../hooks/useDefaultAttendanceTarget";
import { THEME_OPTIONS, useThemePreference } from "../hooks/useThemePreference";
import { SECTIONS } from "../sections";
import { SelectPill, TopBar } from "../components/AppBar";
import { titleCase } from "../components/DataViews";
import { BellIcon, CloseIcon, GitHubIcon } from "../components/icons";
import { OfficialPortalEntry } from "../components/OfficialPortalEntry";
import { selectionHaptic } from "../lib/nativeInteractions";
import { AppUpdateAction } from "../components/AppUpdateAction";
import { useAlerts } from "../hooks/useAlerts";
import type { Session } from "../types";

interface InstituteOption {
  value?: string;
  label?: string;
}

export function MorePage({
  session,
  onLogout,
  onSelectInstitute,
  discreet,
  onDiscreetChange,
}: {
  session: Session;
  onLogout: () => void;
  onSelectInstitute: (instituteid: string) => void;
  discreet: boolean;
  onDiscreetChange: (value: boolean) => void;
}) {
  const institutes = (session.institutelist as InstituteOption[] | undefined) ?? [];
  const name = discreet ? "Student" : titleCase(session.name ?? session.enrollmentno ?? "Student");
  const initial = name.trim().charAt(0) || "S";

  const refreshers = useRef(new Set<() => Promise<unknown>>());
  const registerRefresh = useCallback((fn: () => Promise<unknown>) => {
    refreshers.current.add(fn);
    return () => { refreshers.current.delete(fn); };
  }, []);
  const pageRefresh = usePageRefresh(
    "more",
    session,
    false,
    () => Promise.allSettled([...refreshers.current].map((fn) => fn())),
  );
  const [targets, setTargets] = useAttendanceTargets();
  const [defaultTarget, setDefaultTarget] = useDefaultAttendanceTarget();
  const [editingTargets, setEditingTargets] = useState(false);
  const [targetDraft, setTargetDraft] = useState<[string, string, string]>(["", "", ""]);
  const [targetError, setTargetError] = useState<string | null>(null);
  const [theme, setTheme] = useThemePreference();
  const alerts = useAlerts();

  const startEditingTargets = () => {
    selectionHaptic();
    setTargetDraft([String(targets[0]), String(targets[1]), String(targets[2])]);
    setTargetError(null);
    setEditingTargets(true);
  };

  const cancelEditingTargets = () => {
    setEditingTargets(false);
    setTargetError(null);
  };

  const saveTargetChoices = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseAttendanceTargetChoices(targetDraft);
    if (!parsed) {
      setTargetError("Use 3 unique values (1–99)");
      return;
    }
    selectionHaptic();
    const selectedIndex = targets.indexOf(defaultTarget);
    setTargets(parsed);
    if (!parsed.includes(defaultTarget)) {
      setDefaultTarget(parsed[selectedIndex]);
    }
    setEditingTargets(false);
    setTargetError(null);
  };

  return (
    <div className="page">
      <TopBar title="More" {...pageRefresh} />
      <div className="page-body">
        <section className="profile">
          <span className="profile-avatar" aria-hidden="true">{initial}</span>
          <div className="profile-text">
            <h2 className="profile-name">{name}</h2>
            {discreet ? <span className="profile-sub">Identity hidden</span> :
              session.enrollmentno && <span className="profile-sub">{session.enrollmentno}</span>}
            {institutes.length > 1 ? (
              <SelectPill
                value={String(session.instituteid ?? "")}
                onChange={(e) => onSelectInstitute(e.target.value)}
                className="profile-institute"
                aria-label="Select institute"
              >
                {institutes.map((o) => (
                  <option key={String(o.value)} value={String(o.value)}>{String(o.label ?? o.value)}</option>
                ))}
              </SelectPill>
            ) : session.institutename ? (
              <span className="profile-sub">{titleCase(session.institutename)}</span>
            ) : null}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={discreet}
            aria-label="Discreet mode"
            aria-description="Hide your name, enrollment number and performance colors. Numbers stay visible."
            title="Hide your identity and performance colors. Numbers stay visible."
            className="discreet-switch"
            onClick={() => {
              selectionHaptic();
              onDiscreetChange(!discreet);
            }}
          >
            <span className="discreet-switch-track" aria-hidden="true">
              <span className="discreet-switch-thumb">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m5 12 4 4L19 6" />
                </svg>
              </span>
            </span>
            <span className="discreet-switch-label" aria-hidden="true">Discreet</span>
          </button>
        </section>

        <OfficialPortalEntry />

        <div className="m3-stacked-sections" role="list">
          <Suspense fallback={null}>
            {SECTIONS.filter((s) => s.enabled !== false).map(({ id, Component }) => (
              <Component key={`${id}:${String(session.instituteid ?? "")}`} session={session} onLogout={onLogout} onRegisterRefresh={registerRefresh} />
            ))}
          </Suspense>
        </div>

        <div className="more-preferences-group">
          <section className="more-preference" aria-label="Default attendance target">
            <div className="more-preference-head">
              <span className="m3-leading-icon-circle more-preference-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <circle cx="12" cy="12" r="6" />
                  <circle cx="12" cy="12" r="2" />
                </svg>
              </span>
              <div className="more-preference-copy">
                <h2>Target</h2>
                {targetError && <p className="more-preference-sub is-error" role="alert">{targetError}</p>}
              </div>
            </div>
            {editingTargets ? (
              <form
                className="more-preference-control more-target-form"
                onSubmit={saveTargetChoices}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    cancelEditingTargets();
                  }
                }}
              >
                <div className="segmented-pill-toggle more-preference-toggle more-target-inputs">
                  {targetDraft.map((val, idx) => (
                    <label key={idx} className="segmented-pill more-target-pill">
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={2}
                        autoFocus={idx === 0}
                        aria-label={`Target choice ${idx + 1}`}
                        value={val}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, "").slice(0, 2);
                          setTargetDraft((prev) => {
                            const next: [string, string, string] = [...prev];
                            next[idx] = digits;
                            return next;
                          });
                          setTargetError(null);
                        }}
                      />
                      <span aria-hidden="true">%</span>
                    </label>
                  ))}
                </div>
                <button type="submit" className="more-target-action is-save" aria-label="Save target choices" title="Save">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m5 12 5 5L20 7" />
                  </svg>
                </button>
                <button type="button" className="more-target-action" onClick={cancelEditingTargets} aria-label="Cancel editing target choices" title="Cancel">
                  <CloseIcon />
                </button>
              </form>
            ) : (
              <div className="more-preference-control">
                <div className="segmented-pill-toggle more-preference-toggle" role="radiogroup" aria-label="Default attendance target">
                  {targets.map((target) => (
                    <button
                      key={target}
                      type="button"
                      role="radio"
                      aria-checked={defaultTarget === target}
                      className={`segmented-pill ${defaultTarget === target ? "active" : ""}`}
                      onClick={() => {
                        selectionHaptic();
                        setDefaultTarget(target);
                      }}
                    >
                      {target}%
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="more-target-action"
                  onClick={startEditingTargets}
                  aria-label="Edit target choices"
                  title="Edit choices"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                  </svg>
                </button>
              </div>
            )}
          </section>

          <section className="more-preference" aria-label="Appearance">
            <div className="more-preference-head">
              <span className="m3-leading-icon-circle more-preference-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2" />
                  <path d="M12 20v2" />
                  <path d="m4.93 4.93 1.41 1.41" />
                  <path d="m17.66 17.66 1.41 1.41" />
                  <path d="M2 12h2" />
                  <path d="M20 12h2" />
                  <path d="m6.34 17.66-1.41 1.41" />
                  <path d="m19.07 4.93-1.41 1.41" />
                </svg>
              </span>
              <h2>Theme</h2>
            </div>
            <div className="segmented-pill-toggle more-preference-toggle" role="radiogroup" aria-label="Appearance">
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={theme === opt.value}
                  aria-label={opt.label}
                  title={opt.label}
                  className={`segmented-pill is-icon-pill ${theme === opt.value ? "active" : ""}`}
                  onClick={() => {
                    selectionHaptic();
                    setTheme(opt.value);
                  }}
                >
                  {opt.value === "system" ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="2" y="3" width="20" height="14" rx="2" />
                      <path d="M8 21h8" />
                      <path d="M12 17v4" />
                    </svg>
                  ) : opt.value === "light" ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="4" />
                      <path d="M12 2v2" />
                      <path d="M12 20v2" />
                      <path d="m4.93 4.93 1.41 1.41" />
                      <path d="m17.66 17.66 1.41 1.41" />
                      <path d="M2 12h2" />
                      <path d="M20 12h2" />
                      <path d="m6.34 17.66-1.41 1.41" />
                      <path d="m19.07 4.93-1.41 1.41" />
                    </svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                    </svg>
                  )}
                </button>
              ))}
            </div>
          </section>

          {alerts.status.supported && (
            <section className="more-preference is-alerts" aria-label="Mute alerts">
              <div className="more-preference-head">
                <span className="m3-leading-icon-circle more-preference-icon" aria-hidden="true">
                  <BellIcon />
                </span>
                <div className="more-preference-copy">
                  <h2>Mute alerts</h2>
                  <p className="more-preference-sub">
                    {alerts.error
                      ? alerts.error
                      : !alerts.status.muted && alerts.status.permission === "denied"
                        ? "Blocked in settings"
                        : !alerts.status.muted && alerts.status.permission === "prompt"
                          ? "Permission needed"
                          : alerts.status.muted
                            ? "Paused"
                            : "Marks & exams"}
                  </p>
                </div>
              </div>
              <div className="more-preference-control">
                {!alerts.status.muted && alerts.status.permission === "denied" && (
                  <button
                    type="button"
                    className="more-preference-link"
                    onClick={() => {
                      selectionHaptic();
                      void alerts.openSettings();
                    }}
                  >
                    Settings
                  </button>
                )}
                {!alerts.status.muted && alerts.status.permission === "prompt" && (
                  <button
                    type="button"
                    className="more-preference-link"
                    disabled={alerts.busy}
                    onClick={() => {
                      selectionHaptic();
                      void alerts.setMuted(false);
                    }}
                  >
                    Allow
                  </button>
                )}
                <button
                  type="button"
                  role="switch"
                  aria-checked={alerts.status.muted}
                  aria-label="Mute alerts"
                  aria-busy={alerts.busy || undefined}
                  disabled={alerts.busy}
                  className="m3-switch"
                  onClick={() => {
                    selectionHaptic();
                    void alerts.setMuted(!alerts.status.muted);
                  }}
                >
                  <span className="discreet-switch-track" aria-hidden="true">
                    <span className="discreet-switch-thumb">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="m5 12 4 4L19 6" />
                      </svg>
                    </span>
                  </span>
                </button>
              </div>
            </section>
          )}
        </div>

        <div className="more-actions">
          {Capacitor.getPlatform() === "android" && <AppUpdateAction />}
          <a href="https://github.com/jitendradara12/lazyportal/" target="_blank" rel="noopener noreferrer" className="more-action">
            <span className="more-action-icon" aria-hidden="true">
              <GitHubIcon />
            </span>
            <span className="more-action-label">Source code</span>
            <span className="more-action-trailing" aria-hidden="true">↗</span>
          </a>
          <button type="button" onClick={onLogout} className="more-action is-danger">
            <span className="more-action-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
            </span>
            <span className="more-action-label">Logout</span>
          </button>
        </div>
        <p className="more-tagline">ad free and open source, always :)</p>
      </div>
    </div>
  );
}
