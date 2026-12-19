import { lastUserKey, lastUserTypeKey } from "../lib/storageKeys.ts";
import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { CalendarIcon } from "../components/icons";
import { useAppBack } from "../hooks/useAppBack";
import { CalendarPage } from "../sections";
import { session } from "@juet/core";
import { savedCredentials } from "../lib/portal";
import type { Session } from "../types";
import { SignInError, SignInFields, SignInSubmit, useSignInForm } from "../components/SignInForm";

export function LoginPage({ onDone }: { onDone: (s: Session) => void }) {
  const [calendar, setCalendar] = useState<"direct" | "from-login" | null>(
    () => location.hash === "#calendar" ? "direct" : null,
  );
  useEffect(() => {
    const onHash = () => {
      setCalendar(location.hash === "#calendar" ? "from-login" : null);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  function returnToLogin() {
    // Preserve private deep links such as #marks, but never send a direct visitor off-site.
    if (calendar === "from-login") history.back();
    else {
      history.replaceState(null, "", location.pathname + location.search);
      setCalendar(null);
      window.scrollTo(0, 0);
    }
  }
  useAppBack(!!calendar && Capacitor.isNativePlatform(), returnToLogin, 0);

  if (calendar) return (
    <main className="dash">
      <button type="button" className="auth-return" onClick={returnToLogin}><span aria-hidden="true">←</span> Sign in</button>
      <CalendarPage />
    </main>
  );
  return <SignIn onDone={onDone} />;
}

function SignIn({ onDone }: { onDone: (s: Session) => void }) {
  const [username, setUsername] = useState(() => {
    try {
      return localStorage.getItem(lastUserKey) ?? "";
    } catch {
      return "";
    }
  });
  const [hasSavedProfile, setHasSavedProfile] = useState(false);
  const [usertype, setUsertype] = useState<"S" | "P">(() => {
    try {
      return (localStorage.getItem(lastUserTypeKey) as "S" | "P") ?? "S";
    } catch {
      return "S";
    }
  });
  const [expired, setExpired] = useState(false);
  const userRef = useRef<HTMLInputElement>(null);
  const form = useSignInForm({
    account: { username: username.trim(), usertype },
    saved: hasSavedProfile,
    onMissing: () => setHasSavedProfile(false),
    onDone,
  });
  const { passRef } = form;

  useEffect(() => {
    let active = true;
    const account = { username, usertype };
    setHasSavedProfile(savedCredentials.has(account));
    void savedCredentials.migrate().then(() => {
      if (active) setHasSavedProfile(savedCredentials.has(account));
    });
    return () => { active = false; };
  }, [username, usertype]);

  useEffect(() => {
    if (session.consumeSessionExpired()) setExpired(true);
    if (username) {
      if (!savedCredentials.has({ username, usertype })) passRef.current?.focus();
    } else {
      userRef.current?.focus();
    }
  }, []);

  const handleClearSaved = () => {
    setUsername("");
    form.clearPassword();
    setHasSavedProfile(false);
    try {
      localStorage.removeItem(lastUserKey);
    } catch {}
    userRef.current?.focus();
  };

  return (
    <main className="auth-canvas">
      <div className="auth-card-container">
        <form className="auth-card" onSubmit={form.submit}>
          {/* Card Header */}
          <div className="auth-header">
            <div className="auth-header-text">
              <h1 className="auth-title">Sign in</h1>
              <p className="auth-subtitle">JUET Webkiosk</p>
            </div>
            <a className="auth-calendar" href="#calendar"><CalendarIcon /> Calendar</a>
          </div>

          {/* Session Expiry Banner */}
          {expired && (
            <div role="alert" className="auth-banner auth-banner-warning">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
                <line x1="12" y1="9" x2="12" y2="13"/>
                <line x1="12" y1="17" x2="12.01" y2="17"/>
              </svg>
              <span>Portal logged you out. Please sign in again.</span>
            </div>
          )}

          <SignInError error={form.error} />

          {/* Role Selector: Segmented Pill Toggle */}
          <div className="auth-field-group">
            <div className="segmented-pill-toggle" role="radiogroup" aria-label="User role">
              <button
                type="button"
                role="radio"
                aria-checked={usertype === "S"}
                className={`segmented-pill ${usertype === "S" ? "active" : ""}`}
                onClick={() => setUsertype("S")}
              >
                Student
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={usertype === "P"}
                className={`segmented-pill ${usertype === "P" ? "active" : ""}`}
                onClick={() => setUsertype("P")}
              >
                Parent
              </button>
            </div>
          </div>

          <SignInFields form={form}>
            {/* Enrollment No Field */}
            <div className="auth-field-card">
              <div className="auth-label-row">
                <label htmlFor="auth-username" className="auth-field-label">
                  Enrollment no
                </label>
                {hasSavedProfile && username && (
                  <div className="saved-profile-chip" title="Saved credentials on this device">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 6L9 17l-5-5"/>
                    </svg>
                    <span>Saved</span>
                    <button
                      type="button"
                      className="saved-profile-clear"
                      onClick={handleClearSaved}
                      aria-label="Clear saved credentials"
                      title="Switch / clear saved credentials"
                    >
                      ✕
                    </button>
                  </div>
                )}
              </div>
              <input
                id="auth-username"
                ref={userRef}
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="next"
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); passRef.current?.focus(); }
                }}
                placeholder="e.g. 241b6969"
                className="auth-input"
              />
            </div>
          </SignInFields>
          <SignInSubmit form={form} />
        </form>

        {/* FAQ Section — collapsed into a quiet disclosure so login stays app-like while preserving SEO */}
        <details className="auth-faq-disclosure">
          <summary className="auth-faq-disclosure-summary">
            <span>About JUET Lazyportal &amp; FAQs</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </summary>
          <section className="auth-faq-section" aria-label="Frequently Asked Questions">
            <div className="auth-faq-list">
              <details className="auth-faq-item">
                <summary className="auth-faq-question">What is JUET Lazyportal?</summary>
                <div className="auth-faq-answer">
                  JUET Lazyportal is an open-source, mobile-friendly client for Jaypee University of Engineering and Technology (JUET Guna) students to check attendance, calculate 70% bunk margins, and view exam marks, CGPA, and seating plans faster than the default Webkiosk and Studentportal.
                </div>
              </details>
              <details className="auth-faq-item">
                <summary className="auth-faq-question">Can I use Lazyportal instead of the official JUET Webkiosk and Studentportal?</summary>
                <div className="auth-faq-answer">
                  Yes. Lazyportal queries the official JUET portal directly while keeping your session active and auto-solving captchas, giving you a faster experience on phones and laptops.
                </div>
              </details>
              <details className="auth-faq-item">
                <summary className="auth-faq-question">How does the JUET 70% attendance margin calculator work?</summary>
                <div className="auth-faq-answer">
                  Lazyportal tracks lecture, tutorial, and practical attendance components against the 70% requirement and calculates how many consecutive classes you can safely skip or need to attend.
                </div>
              </details>
              <details className="auth-faq-item">
                <summary className="auth-faq-question">Are my JUET student portal credentials safe on Lazyportal?</summary>
                <div className="auth-faq-answer">
                  Yes. Your credentials never go to any third-party database. Saved credentials and sessions are encrypted and stored locally on your device.
                </div>
              </details>
            </div>
          </section>
        </details>

        {/* Footer */}
        <footer className="app-footer">
          <span className="footer-label">ad free and open source, always :)</span>
          <a
            href="https://github.com/jitendradara12/lazyportal/"
            target="_blank"
            rel="noopener noreferrer"
            className="footer-gh"
            aria-label="View source on GitHub"
          >
            <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0016 8c0-4.42-3.58-8-8-8z"/>
            </svg>
            <span>GitHub</span>
            <span className="footer-arrow">↗</span>
          </a>
        </footer>
      </div>
    </main>
  );
}
