import { clearOnLogout } from "../lib/storageKeys.ts";
import { sessionRenewed } from "../lib/appEvents.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import { session as coreSession } from "@juet/core";
import { cancelSessionRecovery, getSessionStatus, onSessionStatus, savedCredentials, setSessionStatus, store, type SessionStatus } from "../lib/portal";
import { invalidateCacheGeneration } from "./useFeature";
import type { Session } from "../types";
import { clearWidgetAttendance } from "../lib/nativeInteractions";
import { useCommitEffect } from "./useCommitEffect";
import { clearOfficialPortal } from "../lib/officialPortal";

function restore(): Session | null {
  return store.load();
}

export function useSession() {
  const [initial] = useState(() => {
    const loaded = restore();
    return { session: loaded, status: (loaded ? getSessionStatus() : "expired") as SessionStatus };
  });
  const [session, setSession] = useState<Session | null>(initial.session);
  const [status, setStatus] = useState<SessionStatus>(initial.status);

  // Clear before the new account's passive attendance effect can publish its snapshot.
  const previous = useRef(initial.session);
  useCommitEffect(() => {
    const prior = previous.current;
    // Clear on signed-out startup too, in case a reload interrupted logout.
    if (!session ? !prior : session.token === "demo-token" ||
        prior?.username !== session.username || prior?.instituteid !== session.instituteid) {
      clearWidgetAttendance();
    }
    previous.current = session;
  }, [session]);

  const save = useCallback((s: Session) => {
    clearOfficialPortal();
    cancelSessionRecovery();
    coreSession.clearSessionExpired();
    store.save(s);
    setSession(s);
    setSessionStatus("authenticated");
    setStatus("authenticated");
  }, []);

  const logout = useCallback(() => {
    clearWidgetAttendance();
    clearOfficialPortal();
    cancelSessionRecovery();
    invalidateCacheGeneration();
    coreSession.clearSessionExpired();
    store.clear();
    savedCredentials.clear();
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && clearOnLogout(k)) localStorage.removeItem(k);
      }
    } catch {}
    setSession(null);
    setSessionStatus("expired");
    setStatus("expired");
  }, []);

  useEffect(() => {
    return onSessionStatus((newStatus) => {
      setStatus(newStatus);
    });
  }, []);

  useEffect(() => {
    return sessionRenewed.subscribe(({ detail }) => {
      if (detail) {
        setSession(detail);
        setSessionStatus("authenticated");
        setStatus("authenticated");
      }
    });
  }, []);

  const isExpired = status === "expired";
  const isRecovering = status === "recovering";

  return { session, isExpired, isRecovering, sessionStatus: status, save, logout };
}

