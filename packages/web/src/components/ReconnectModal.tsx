import { lastUserTypeKey } from "../lib/storageKeys.ts";
import { refreshAttendance } from "../lib/appEvents.ts";
import { useState, useEffect, useRef } from "react";
import { prefersReducedMotion } from "../lib/motion";
import { savedCredentials } from "../lib/portal";
import { preserveSelectedInstitute } from "../lib/sessionSelection";
import type { Session } from "../types";
import { useAppBack } from "../hooks/useAppBack";
import { hideKeyboard } from "../lib/nativeInteractions";
import { SignInError, SignInFields, SignInSubmit, useSignInForm } from "./SignInForm";

export function ReconnectModal({
  session,
  onRenewed,
  onClose,
}: {
  session: Session;
  onRenewed: (s: Session) => void;
  onClose: () => void;
}) {
  const [savedUsertype] = useState(() => {
    try {
      return localStorage.getItem(lastUserTypeKey) || (session.membertype === "P" ? "P" : "S");
    } catch { return session.membertype === "P" ? "P" : "S"; }
  });
  const account = { username: String(session.username ?? session.enrollmentno), usertype: savedUsertype };
  const [hasSavedPassword, setHasSavedPassword] = useState(() => savedCredentials.has(account));
  const [isClosing, setIsClosing] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const form = useSignInForm({
    account, saved: hasSavedPassword, reconnect: true, closing: isClosing,
    onMissing: () => setHasSavedPassword(false),
    onDone: (renewed) => {
      onRenewed(preserveSelectedInstitute(renewed, session));
      hideKeyboard();
      refreshAttendance.emit({ force: true });
      onClose();
    },
  });
  const { busy, stopSolving } = form;

  useEffect(() => () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
  }, []);

  const handleClose = () => {
    if (closeTimer.current !== null || busy) return;
    stopSolving();
    hideKeyboard();
    setIsClosing(true);
    closeTimer.current = setTimeout(onClose, prefersReducedMotion() ? 0 : 180);
  };

  useAppBack(true, handleClose, 200);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleClose]);

  return (
    <div className={`modal-backdrop ${isClosing ? "closing" : ""}`} onClick={handleClose} role="presentation">
      <div
        className={`auth-card renew-modal-card ${isClosing ? "closing" : ""}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="renew-title"
      >
        {/* Header */}
        <div className="auth-header">
          <div className="auth-header-text">
            <h2 className="auth-title" id="renew-title" style={{ fontSize: "20px" }}>
              Renew session
            </h2>
            <p className="auth-subtitle">
              {hasSavedPassword
                ? "Portal logged you out. Solve captcha to reconnect."
                : "Portal logged you out. Enter password & solve captcha."}
            </p>
          </div>
          <button
            type="button"
            className="auth-close-btn"
            onClick={handleClose}
            aria-label="Close"
            title="Close"
          >
            ✕
          </button>
        </div>

        <SignInError error={form.error} />
        <form onSubmit={form.submit} className="renew-form">
          <SignInFields form={form} />
          {/* Modal Actions */}
          <div className="renew-modal-actions">
            <button type="button" onClick={handleClose} className="renew-cancel-btn" disabled={busy}>
              Stay Offline
            </button>
            <SignInSubmit form={form} />
          </div>
        </form>
      </div>
    </div>
  );
}
