import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { auth, officialPortal } from "@juet/core";
import { client, savedCredentials } from "../lib/portal";
import { MAX_AUTOSOLVE_ATTEMPTS } from "../lib/captchaSolve";
import { useCaptcha } from "../hooks/useCaptcha";
import type { Session } from "../types";
import { CaptchaFields } from "./CaptchaFields";

interface SignInOptions {
  account: { username: string; usertype: string };
  saved: boolean;
  onMissing: () => void;
  onDone: (session: Session) => void;
  reconnect?: boolean;
  closing?: boolean;
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** One submission lifetime for sign-in and renewal. The screens own account selection and navigation. */
export function useSignInForm({ account, saved, onMissing, onDone, reconnect = false, closing = false }: SignInOptions) {
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const [attempt, setAttempt] = useState(1);
  const passRef = useRef<HTMLInputElement>(null);
  const captchaInputRef = useRef<HTMLInputElement>(null);
  const submission = useRef<AbortController | null>(null);
  const {
    captcha, setCaptcha, captchaText, setCaptchaText,
    isSolving, isAutoSolved, setIsAutoSolved, isCaptchaLoading,
    loadCaptcha, stopSolving,
  } = useCaptcha(captchaInputRef, reconnect);

  const load = (manual = false) => loadCaptcha(manual).catch(err => setError(message(err)));
  useEffect(() => {
    void load();
    return () => submission.current?.abort();
  }, []);

  const ready = !closing && !busy && !isCaptchaLoading && captcha !== null &&
    (reconnect || Boolean(account.username)) && Boolean(password || saved) && Boolean(captchaText.trim());

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!captcha || closing || submission.current || isCaptchaLoading) return;
    stopSolving();
    setBusy(true);
    setAttempt(1);
    setError(null);
    const controller = new AbortController();
    const { signal } = controller;
    submission.current = controller;
    try {
      const loginPassword = password || await savedCredentials.load(account);
      if (signal.aborted) return;
      if (!loginPassword) {
        onMissing();
        throw new Error("Please enter your password again.");
      }
      const session = (await auth.loginWithCaptchaRetry(client, {
        ...account, password: loginPassword, captchaText: captchaText.trim(), captcha,
      }, {
        signal,
        maxAttempts: isAutoSolved ? MAX_AUTOSOLVE_ATTEMPTS : 1,
        onCaptcha: ({ captcha: image, text, attempt }) => {
          if (signal.aborted) return;
          setCaptcha(image);
          setCaptchaText(text);
          setIsAutoSolved(Boolean(text));
          setAttempt(attempt);
        },
      })) as unknown as Session;
      if (signal.aborted) return;
      if (!reconnect) {
        try {
          localStorage.setItem("juet.portal.last_user", account.username);
          localStorage.setItem("juet.portal.last_usertype", account.usertype);
        } catch {}
      }
      if (remember) await savedCredentials.save(loginPassword, account);
      else savedCredentials.clear();
      if (!signal.aborted) onDone(session);
    } catch (err) {
      if (signal.aborted) return;
      const code = (err as { code?: string })?.code;
      if (code === "PORTAL_SIGN_IN") {
        setError(<>{message(err)} <a href={officialPortal.studentLinks.home} target="_blank" rel="noopener noreferrer">Open JUET ↗</a></>);
      } else if (code === "CAPTCHA_INVALID") {
        setError("Couldn't verify the captcha. Enter the characters from the new image.");
        void load(true);
      } else setError(message(err));
    } finally {
      submission.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  function clearPassword() {
    setPassword("");
    setRemember(false);
    savedCredentials.clear();
  }

  return {
    busy, error, ready, submit, stopSolving, clearPassword, passRef, password, setPassword,
    saved, remember, setRemember, reconnect,
    challenge: {
      id: reconnect ? "renew-captcha-input" : "auth-captcha-input",
      captcha, text: captchaText, loading: isCaptchaLoading, solving: isSolving,
      autoSolved: isAutoSolved, busy, attempt, inputRef: captchaInputRef,
      onChange: (value: string) => {
        stopSolving();
        setCaptchaText(value);
        setIsAutoSolved(false);
      },
      onManual: () => { stopSolving(); captchaInputRef.current?.focus(); },
      onRefresh: () => { setError(null); void load(); },
    },
  };
}

type Form = ReturnType<typeof useSignInForm>;

export function SignInError({ error }: { error: ReactNode }) {
  if (!error) return null;
  return (
    <div role="alert" className="auth-banner auth-banner-error">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
        <circle cx="12" cy="12" r="10" />
        <line x1="12" y1="8" x2="12" y2="12" />
        <line x1="12" y1="16" x2="12.01" y2="16" />
      </svg>
      <span>{error}</span>
    </div>
  );
}

export function SignInFields({ form, children }: { form: Form; children?: ReactNode }) {
  const [show, setShow] = useState(false);
  const { reconnect, saved, passRef, busy, challenge } = form;
  const id = reconnect ? "renew-password" : "auth-password";
  const toggleLabel = show ? "Hide password" : "Show password";
  const password = (
    <div className={reconnect ? "auth-field-card is-single" : "auth-field-card"}>
      <label htmlFor={id} className="auth-field-label">Password</label>
      <div className="auth-input-action-wrapper">
        <input
          id={id} ref={passRef} required={!saved} type={show ? "text" : "password"}
          value={form.password} onChange={e => form.setPassword(e.target.value)}
          autoComplete="current-password" enterKeyHint="next"
          onKeyDown={e => {
            if (e.key === "Enter") { e.preventDefault(); challenge.inputRef.current?.focus(); }
          }}
          placeholder={saved ? "Saved password — leave blank to use" : "password"}
          className="auth-input has-action"
        />
        <button type="button" className="auth-input-inline-btn" onClick={() => setShow(v => !v)}
          disabled={busy} aria-pressed={show} aria-label={toggleLabel} title={toggleLabel}>
          {show ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
              <line x1="1" y1="1" x2="23" y2="23"/>
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
              <circle cx="12" cy="12" r="3"/>
            </svg>
          )}
        </button>
      </div>
    </div>
  );
  const remember = (
    <label className="auth-checkbox-row" style={reconnect ? { marginTop: "4px" } : undefined}>
      <input type="checkbox" checked={form.remember} onChange={e => form.setRemember(e.target.checked)}
        className="auth-checkbox-input" />
      <span className="auth-checkbox-box" aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6L9 17l-5-5"/>
        </svg>
      </span>
      <span className="auth-checkbox-text">
        {reconnect ? "Remember password on this device" : "Remember me (only saved locally)"}
      </span>
    </label>
  );
  return <>
    {reconnect ? (
      !saved && <div className="auth-field-group">{password}{remember}</div>
    ) : (
      <>
        <div className="auth-credentials-group">{children}{password}</div>
        {remember}
      </>
    )}
    <CaptchaFields {...challenge} />
  </>;
}

export function SignInSubmit({ form: { ready, busy, reconnect } }: { form: Form }) {
  return (
    <button type="submit" disabled={!ready} className={reconnect ? "renew-submit-btn" : "auth-submit-btn"}>
      {busy ? (
        <span className="auth-btn-content">
          <span className="auth-btn-spinner" aria-hidden="true" />
          <span>{reconnect ? "Reconnecting…" : "Signing in…"}</span>
        </span>
      ) : <span>{reconnect ? "Reconnect" : "Enter portal"}</span>}
    </button>
  );
}
