import { Campus } from "./Campus";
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
import "./login.css";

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
    if (!window.matchMedia("(pointer: fine)").matches) return;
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
      <header className="login-masthead">
        <div className="login-bar">
          <span className="login-brand">
            <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
              <rect width="32" height="32" rx="10" fill="#5142ab" />
              <path fill="white" d="M6 9q5 0 9 3v13q-4-3-9-3zm20 0q-5 0-9 3v13q4-3 9-3z"/>
              <path fill="#ffca99" d="M15 4h2l1 3-2 3-2-3z"/>
            </svg>
            Lazyportal
          </span>
          <a className="auth-calendar" href="#calendar"><CalendarIcon /> Calendar</a>
        </div>
        <div className="login-intro">
          <strong>JUET Webkiosk</strong>
          <p>Sign in for attendance, marks and CGPA. The academic calendar is open to everyone.</p>
        </div>
        <Campus />
      </header>
      <div className="login-content">
        <form className="login-form" onSubmit={form.submit}>
          <div>
            <h1 className="auth-title">Sign in</h1>
            <p className="auth-subtitle">Use your JUET Webkiosk account.</p>
          </div>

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

          <div className="login-roles" role="radiogroup" aria-label="User role" data-role={usertype}>
            {(["S", "P"] as const).map(role => (
              <label key={role}>
                <input type="radio" name="role" value={role} checked={usertype === role}
                  disabled={form.busy} onChange={() => { setUsertype(role); form.setPassword(""); }} />
                {role === "S" ? "Student" : "Parent"}
              </label>
            ))}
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
                      disabled={form.busy}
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
                disabled={form.busy}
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
                placeholder="e.g. 241B123"
                className="auth-input"
              />
            </div>
          </SignInFields>
          <SignInError error={form.error} />
          <SignInSubmit form={form} />
        </form>

        <LoginHelp />
        <footer className="app-footer">
          <span>Independent and open source</span>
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

const questions = [
  ["What is JUET Lazyportal?",
    "Lazyportal is an independent, open-source client for students and parents at Jaypee University of Engineering and Technology (JUET Guna). It reads attendance, exam marks, CGPA and seating plans from JUET Webkiosk. Use the official portal to make changes or payments."],
  ["Which password should I use?",
    "Choose Student or Parent and enter the student’s enrollment number with the Webkiosk password for that role. If you’ve forgotten your password, reset it through the official JUET portal."],
  ["Can I see the calendar without signing in?",
    "Yes. Select Calendar at the top of this page to search the academic calendar and add dates to your device."],
  ["What if the captcha is wrong?",
    "Tap the filled code to correct it, or refresh the image for a new one. If the portal rejects the code, enter the five characters from the new image."],
  ["What does Remember me save?",
    "Lazyportal saves your encrypted password on this device for future sign-ins. On a shared device, turn off Remember me and sign out when you’re finished. To remove a saved password, select the × beside Saved."],
  ["How does the attendance calculator work?",
    "Choose an attendance target to see how many classes you need to attend or can miss. For example, with a 70% target, Lazyportal checks each subject’s recorded attendance against that percentage."],
];

function LoginHelp() {
  const [active, setActive] = useState<number | null>(null);
  return (
    <section className="login-help" aria-labelledby="faq">
      <h2 id="faq">Frequently asked questions</h2>
      {questions.map(([question, answer], index) => {
        const open = active === index;
        const id = `answer-${index}`;
        return (
          <div className="login-question" key={question}>
            <h3>
              <button type="button" aria-expanded={open} aria-controls={id}
                onClick={() => setActive(open ? null : index)}>
                {question}
                <span aria-hidden="true" />
              </button>
            </h3>
            <div id={id} aria-hidden={!open} className="login-answer">
              <div><p>{answer}</p></div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
