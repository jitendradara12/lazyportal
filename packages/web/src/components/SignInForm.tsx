import { lastUserKey, lastUserTypeKey } from "../lib/storageKeys.ts";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { auth } from "@juet/core";
import { client, savedCredentials } from "../lib/portal";
import { MAX_AUTOSOLVE_ATTEMPTS } from "../lib/captchaSolve";
import { useCaptcha } from "../hooks/useCaptcha";
import type { Session } from "../types";
import { CloseIcon } from "./icons";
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
  const [error, setError] = useState<string | null>(null);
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

  const credentialsReady = (reconnect || Boolean(account.username)) && Boolean(password || saved);
  const ready = !closing && !busy && !isCaptchaLoading && captcha !== null &&
    credentialsReady && Boolean(captchaText.trim());
  const preparing = !reconnect && credentialsReady && isSolving;
  // Intermediate retry images can be unreadable. Only expose the final manual challenge.
  const showCaptcha = reconnect || (!isSolving && !isAutoSolved && !(busy && attempt > 1));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || !captcha || submission.current) return;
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
          localStorage.setItem(lastUserKey, account.username);
          localStorage.setItem(lastUserTypeKey, account.usertype);
        } catch {}
      }
      if (remember) await savedCredentials.save(loginPassword, account);
      else savedCredentials.clear();
      if (!signal.aborted) onDone(session);
    } catch (err) {
      if (signal.aborted) return;
      if ((err as { code?: string })?.code === "CAPTCHA_INVALID") {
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
    busy, error, ready, preparing, showCaptcha, submit, stopSolving, clearPassword, passRef, password, setPassword,
    saved, remember, setRemember, reconnect,
    challenge: {
      id: reconnect ? "renew-captcha-input" : "auth-captcha-input",
      captcha, text: captchaText, loading: isCaptchaLoading, solving: isSolving, reconnect,
      autoSolved: isAutoSolved, busy, attempt, inputRef: captchaInputRef,
      onChange: (value: string) => {
        stopSolving();
        setCaptchaText(value);
        setIsAutoSolved(false);
      },
      onManual: stopSolving,
      onRefresh: () => { setError(null); void load(!reconnect && !!captcha); },
    },
  };
}

type Form = ReturnType<typeof useSignInForm>;

export function SignInError({ error }: { error: string | null }) {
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

export function SignInFields({ form, children, onClearSaved }: {
  form: Form;
  children?: ReactNode;
  onClearSaved?: () => void;
}) {
  const [show, setShow] = useState(false);
  const { reconnect, saved, passRef, busy, challenge } = form;
  const id = reconnect ? "renew-password" : "auth-password";
  const toggleLabel = show ? "Hide password" : "Show password";
  const password = (
    <div className={reconnect ? "auth-field-card is-single" : "auth-field-card"}>
      <label htmlFor={id} className="auth-field-label">Password</label>
      <div className="auth-input-action-wrapper">
        <input
          id={id} ref={passRef} disabled={busy} required={!saved} type={show ? "text" : "password"}
          value={form.password} onChange={e => form.setPassword(e.target.value)}
          autoComplete="current-password" enterKeyHint={challenge.autoSolved ? "go" : "next"}
          onKeyDown={e => {
            if (e.key === "Enter" && !challenge.autoSolved) { e.preventDefault(); challenge.inputRef.current?.focus(); }
          }}
          placeholder={saved ? "Use saved password" : "Enter password"}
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
      <input type="checkbox" disabled={busy} checked={form.remember} onChange={e => form.setRemember(e.target.checked)}
        className="auth-checkbox-input" />
      <span className="auth-checkbox-box" aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6L9 17l-5-5"/>
        </svg>
      </span>
      <span className="auth-checkbox-text">
        {reconnect ? "Remember password on this device" : "Remember me"}
      </span>
    </label>
  );
  return <>
    {reconnect ? (
      !saved && <div className="auth-field-group">{password}{remember}</div>
    ) : (
      <>
        <div className="auth-credentials-group">{children}{password}</div>
        <div className="auth-remember-row">
          {remember}
          {saved && onClearSaved && (
            <button type="button" className="saved-profile-clear" disabled={busy}
              onClick={onClearSaved} aria-label="Clear saved credentials" title="Switch / clear saved credentials">
              <span>Saved</span>
              <CloseIcon />
            </button>
          )}
        </div>
      </>
    )}
    {!reconnect && form.error && !challenge.captcha && !challenge.loading ? (
      <div role="alert" className="auth-banner auth-banner-error auth-retry">
        <div><strong>Captcha unavailable</strong><br />{form.error}</div>
        <button type="button" onClick={challenge.onRefresh} aria-label="Refresh captcha">Refresh</button>
      </div>
    ) : (
      <>
        {!reconnect && <SignInError error={form.error} />}
        {form.showCaptcha && <CaptchaFields {...challenge} />}
      </>
    )}
  </>;
}

export function SignInSubmit({ form: { ready, busy, preparing, reconnect } }: { form: Form }) {
  return (
    <button type="submit" disabled={!ready} aria-busy={busy || preparing} className={reconnect ? "renew-submit-btn" : "auth-submit-btn"}>
      {busy || preparing ? (
        <span className="auth-btn-content">
          <span className="auth-btn-spinner" aria-hidden="true" />
          <span>{preparing ? "Enter portal" : reconnect ? "Reconnecting…" : "Signing in…"}</span>
        </span>
      ) : <span>{reconnect ? "Reconnect" : "Enter portal"}</span>}
    </button>
  );
}
