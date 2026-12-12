import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";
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
  const drag = useRef<{ pointerId: number; startY: number; startedAt: number } | null>(null);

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
    if (!event.isPrimary || event.button !== 0 || isClosing ||
        (event.target as HTMLElement)?.closest?.("button") ||
        window.matchMedia("(min-width: 640px)").matches) return;
    drag.current = { pointerId: event.pointerId, startY: event.clientY, startedAt: event.timeStamp };
    event.currentTarget.setPointerCapture(event.pointerId);
    card.current!.setAttribute("data-dragging", "");
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    // Only translation changes during a pull. No layout reads or React work.
    card.current!.style.translate = `0 ${Math.max(0, event.clientY - drag.current.startY)}px`;
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    const distance = Math.max(0, event.clientY - drag.current.startY);
    const speed = distance / Math.max(1, event.timeStamp - drag.current.startedAt);
    drag.current = null;
    card.current!.removeAttribute("data-dragging");
    if (distance >= 96 || (distance >= 24 && speed > 0.65)) {
      card.current!.style.translate = `0 ${Math.max(distance, 600)}px`;
      handleClose();
    } else {
      card.current!.style.translate = "";
    }
  };

  const cancelDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    card.current!.removeAttribute("data-dragging");
    card.current!.style.translate = "";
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
