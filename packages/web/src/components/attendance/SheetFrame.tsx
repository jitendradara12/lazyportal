import { useCallback, useEffect, useRef, type PointerEvent, type ReactNode } from "react";
import "./sheet-frame.css";

interface FrameProps {
  name: string;
  sheetCode: string;
  isClosing: boolean;
  handleClose: () => void;
  children: ReactNode;
}

/** Owns pointer capture and presentation. SubjectHistory owns dismissal and Back. */
export function SheetFrame({ name, sheetCode, handleClose, isClosing, children }: FrameProps) {
  const card = useRef<HTMLDivElement>(null);
  const dragSurface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ surface: HTMLDivElement; pointerId: number; startY: number; offset: number; startedAt: number } | null>(null);

  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const trigger = document.activeElement;
    if (!trigger) return;
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      // A second subject can be tapped while the first one is leaving.
      if (document.activeElement === document.body && trigger instanceof HTMLElement) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    if (isClosing) return;
    const containTab = (event: KeyboardEvent) => {
      const sheet = card.current;
      if (event.key !== "Tab" || event.defaultPrevented || !sheet?.getClientRects().length) return;
      // Retry can disappear or become disabled, returning focus to the body.
      const active = document.activeElement;
      if (active !== document.body && !sheet.contains(active)) return;
      const controls = Array.from(sheet.querySelectorAll<HTMLElement>(
        "button, a[href], input, select, textarea, [tabindex]",
      )).filter(el => el.tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[inert]") &&
        el.getClientRects().length && getComputedStyle(el).visibility === "visible");
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (active === document.body || active === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener("keydown", containTab);
    return () => document.removeEventListener("keydown", containTab);
  }, [isClosing]);

  const releaseDrag = useCallback(() => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    if (current.surface.hasPointerCapture(current.pointerId)) {
      current.surface.releasePointerCapture(current.pointerId);
    }
    // CSS settles from the current offset to either resting position.
    if (card.current) {
      card.current.removeAttribute("data-dragging");
      card.current.style.translate = "";
    }
  }, []);

  // Back or Escape can dismiss the sheet while a pointer is still held.
  useEffect(() => {
    if (isClosing) releaseDrag();
    return releaseDrag;
  }, [isClosing, releaseDrag]);

  // Cancel the browser fling on the drag surface. Otherwise Chromium can
  // consume the next tap to stop momentum, even with touch-action: none.
  useEffect(() => {
    const top = dragSurface.current;
    if (!top) return;
    const preventFling = (event: TouchEvent) => {
      if (drag.current && event.cancelable) event.preventDefault();
    };
    top.addEventListener("touchmove", preventFling, { passive: false });
    return () => top.removeEventListener("touchmove", preventFling);
  }, []);

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current || !event.isPrimary || event.button !== 0 || isClosing ||
        (event.target as HTMLElement)?.closest?.("button") ||
        window.matchMedia("(min-width: 640px)").matches) return;
    // Pick up an entering or settling sheet exactly where the finger caught it.
    const sheet = card.current!;
    const offset = Math.max(0, sheet.getBoundingClientRect().bottom - sheet.parentElement!.getBoundingClientRect().bottom);
    // A pointer cancelled during dispatch no longer has a capturable id.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return;
      throw error;
    }
    drag.current = { surface: event.currentTarget, pointerId: event.pointerId, offset, startY: event.clientY, startedAt: event.timeStamp };
    sheet.setAttribute("data-dragging", "");
    sheet.style.translate = `0 ${offset}px`;
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (isClosing || drag.current?.pointerId !== event.pointerId) return;
    // Only translation changes during a pull. No layout reads or React work.
    card.current!.style.translate = `0 ${Math.max(0, drag.current.offset + event.clientY - drag.current.startY)}px`;
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (isClosing || drag.current?.pointerId !== event.pointerId) return;
    const distance = Math.max(0, event.clientY - drag.current.startY);
    const speed = distance / Math.max(1, event.timeStamp - drag.current.startedAt);
    releaseDrag();
    if (distance >= 96 || (distance >= 24 && speed > 0.65)) handleClose();
  };

  const cancelDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerId === drag.current?.pointerId) releaseDrag();
  };

  const dragHandlers = {
    onPointerDown: startDrag,
    onPointerMove: moveDrag,
    onPointerUp: endDrag,
    onPointerCancel: cancelDrag,
    onLostPointerCapture: cancelDrag,
  };

  return (
    <div className={`att-sheet-backdrop ${isClosing ? "closing" : ""}`} onClick={handleClose} role="presentation">
      <div
        ref={card}
        className={`att-sheet-card ${isClosing ? "closing" : ""}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="att-sheet-title"
      >
        <div className="att-sheet-top" ref={dragSurface}>
          {/* Mobile Drag Indicator Handle */}
          <div className="att-sheet-handle" aria-hidden="true" {...dragHandlers}><span /></div>

          {/* Sheet Header */}
          <div className="att-sheet-header" {...dragHandlers}>
            <div className="att-sheet-title-group">
              <h2 className="att-sheet-title" id="att-sheet-title">
                {name}
              </h2>
              {sheetCode && <span className="att-code att-sheet-code">{sheetCode}</span>}
            </div>
            <button
              type="button"
              ref={closeButton}
              className="auth-close-btn"
              onClick={handleClose}
              aria-label="Close subject details"
              title="Close"
            >
              ✕
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
