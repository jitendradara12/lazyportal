import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { googleCalendarUrl, type CalendarEvent } from "../lib/calendar";
import { insertCalendarEvent, canExportCalendar, exportCalendar } from "../lib/calendarActions";
import { CalendarAddIcon } from "./icons";
import { useAppBack } from "../hooks/useAppBack";

export function CalendarButton({ event, filename = "calendar.ics", unavailableLabel = "Calendar unavailable until dates are announced" }: { event: CalendarEvent | null; filename?: string; unavailableLabel?: string }) {
  const [placement, setPlacement] = useState<"up" | "down" | null>(null);
  const open = placement !== null;
  const [busy, setBusy] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  async function add() {
    if (!event || busy) return;
    if (open) return setPlacement(null);
    setBusy(true);
    try {
      if (await insertCalendarEvent(event)) return;
    } catch {
      // Fall back to Google Calendar and file export if native insertion fails.
    } finally { setBusy(false); }
    setPlacement((button.current?.getBoundingClientRect().top ?? 999) < 160 ? "down" : "up");
  }

  const label = event ? `Add ${event.title} to calendar` : unavailableLabel;
  return (
    <div className="exam-calendar">
      <button ref={button} type="button" className="exam-calendar-button" aria-label={label} title={label}
        disabled={!event || busy} aria-expanded={open} aria-controls={open ? id : undefined} onClick={add}>
        <CalendarAddIcon />
      </button>
      {open && event && <CalendarOptions id={id} event={event} filename={filename} openDown={placement === "down"}
        button={button} busy={busy} setBusy={setBusy} setPlacement={setPlacement} />}
    </div>
  );
}

function CalendarOptions({ id, event, filename, openDown, button, busy, setBusy, setPlacement }: {
  id: string;
  event: CalendarEvent;
  filename: string;
  openDown: boolean;
  button: RefObject<HTMLButtonElement>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setPlacement: (placement: null) => void;
}) {
  const [exportError, setExportError] = useState(false);
  function dismiss() {
    setPlacement(null);
    button.current?.focus();
  }

  useAppBack(true, dismiss);
  useEffect(() => {
    const outside = (e: Event) => { if (!button.current?.parentElement?.contains(e.target as Node)) setPlacement(null); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") dismiss(); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [button, setPlacement]);

  async function exportFile() {
    setBusy(true);
    setExportError(false);
    try {
      await exportCalendar([event], filename);
      dismiss();
    } catch { setExportError(true); }
    finally { setBusy(false); }
  }

  return <div className={`exam-calendar-options${openDown ? " is-down" : ""}`} id={id} role="group" aria-label="Add to calendar">
    <a href={googleCalendarUrl(event)} target="_blank" rel="noopener noreferrer" onClick={() => setPlacement(null)}>Google Calendar</a>
    {canExportCalendar() && <button type="button" disabled={busy} onClick={exportFile}>Calendar file (.ics)</button>}
    {exportError && <p role="alert">Couldn’t save calendar. Try again.</p>}
  </div>;
}
