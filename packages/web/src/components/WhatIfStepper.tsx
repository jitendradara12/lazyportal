import { useEffect, useRef, useCallback } from "react";
import { prefersReducedMotion } from "../lib/motion";
import { selectionHaptic } from "../lib/nativeInteractions";

function TickValue({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const prevRef = useRef(value);

  useEffect(() => {
    if (prevRef.current !== value && ref.current) {
      if (!prefersReducedMotion()) {
        ref.current.animate(
          [
            { transform: "translateY(4px)", opacity: 0.6 },
            { transform: "none", opacity: 1 },
          ],
          { duration: 120, easing: "cubic-bezier(0.34, 1.56, 0.64, 1)" },
        );
      }
    }
    prevRef.current = value;
  }, [value]);

  return <span ref={ref}>{value}</span>;
}

interface ConnectedStepperProps {
  label: string;
  count: number;
  onChange: (count: number) => void;
  min?: number;
  max?: number;
  isOpen: boolean;
}

function ConnectedStepper({
  label,
  count,
  onChange,
  min = 0,
  max = 99,
  isOpen,
}: ConnectedStepperProps) {
  const countRef = useRef(count);
  countRef.current = count;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const stopHold = useCallback(() => {
    if (holdTimerRef.current !== undefined) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = undefined;
    }
    window.removeEventListener("pointerup", stopHold);
    window.removeEventListener("pointercancel", stopHold);
  }, []);

  useEffect(() => stopHold, [stopHold]);

  const step = useCallback((delta: number) => {
    const cur = countRef.current;
    const next = Math.min(max, Math.max(min, cur + delta));
    if (next === cur) return false;
    selectionHaptic();
    onChangeRef.current(next);
    return true;
  }, [min, max]);

  const handlePointerDown = (delta: number) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || e.currentTarget.getAttribute("aria-disabled") === "true") return;

    stopHold();
    if (!step(delta)) return;

    window.addEventListener("pointerup", stopHold);
    window.addEventListener("pointercancel", stopHold);

    const scheduleTick = (ticks: number) => {
      holdTimerRef.current = setTimeout(() => {
        if (step(delta)) scheduleTick(ticks + 1);
        else stopHold();
      }, ticks >= 10 ? 60 : 120);
    };

    holdTimerRef.current = setTimeout(() => {
      if (step(delta)) scheduleTick(1);
      else stopHold();
    }, 450);
  };

  const handleClick = (delta: number) => (e: React.MouseEvent<HTMLButtonElement>) => {
    if (e.currentTarget.getAttribute("aria-disabled") === "true") return;
    if (e.detail === 0) {
      step(delta);
    }
  };

  const atMin = count <= min;
  const atMax = count >= max;

  return (
    <div className="att-cbg">
      <button
        type="button"
        className="att-cbg-btn"
        aria-label={`Decrease ${label}`}
        aria-disabled={atMin}
        tabIndex={isOpen ? 0 : -1}
        onPointerDown={handlePointerDown(-1)}
        onPointerLeave={stopHold}
        onClick={handleClick(-1)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12h14" />
        </svg>
      </button>

      <button
        type="button"
        className="att-cbg-btn"
        aria-label={`Increase ${label}`}
        aria-disabled={atMax}
        tabIndex={isOpen ? 0 : -1}
        onPointerDown={handlePointerDown(1)}
        onPointerLeave={stopHold}
        onClick={handleClick(1)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12h14M12 5v14" />
        </svg>
      </button>
    </div>
  );
}

interface WhatIfStepperProps {
  presentCount: number;
  absentCount: number;
  wronglyAbsentCount: number;
  maxWronglyAbsent: number;
  onPresentChange: (count: number) => void;
  onAbsentChange: (count: number) => void;
  onWronglyAbsentChange: (count: number) => void;
  isOpen: boolean;
  onToggleOpen: () => void;
  max?: number;
}

export function WhatIfStepper({
  presentCount,
  absentCount,
  wronglyAbsentCount,
  maxWronglyAbsent,
  onPresentChange,
  onAbsentChange,
  onWronglyAbsentChange,
  isOpen,
  onToggleOpen,
  max = 99,
}: WhatIfStepperProps) {
  const summaryParts: string[] = [];
  if (presentCount > 0) summaryParts.push(`+${presentCount}`);
  if (absentCount > 0) summaryParts.push(`\u2212${absentCount}`);
  if (wronglyAbsentCount > 0) summaryParts.push(`${wronglyAbsentCount} edited`);
  const summaryText = summaryParts.join(" · ");

  return (
    <section className={`att-sim-box${isOpen ? " is-open" : ""}`}>
      <button
        type="button"
        className="att-sim-toggle-btn"
        onClick={onToggleOpen}
        aria-expanded={isOpen}
        aria-controls="att-sim-panel"
      >
        <span className="att-sim-toggle-left">
          <svg
            className="att-sim-toggle-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="4" y="2" width="16" height="20" rx="2" />
            <line x1="8" y1="6" x2="16" y2="6" />
            <line x1="16" y1="14" x2="16" y2="18" />
            <path d="M16 10h.01M12 10h.01M8 10h.01M12 14h.01M8 14h.01M12 18h.01M8 18h.01" />
          </svg>
          <span className="att-sim-title">What-if calculator</span>
        </span>
        <span className="att-sim-toggle-right">
          {!isOpen && summaryText && (
            <span className="att-sim-summary">{summaryText}</span>
          )}
          <span className={`att-sim-chevron ${isOpen ? "open" : ""}`} aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </span>
        </span>
      </button>

      <div id="att-sim-panel" className={`att-sim-body ${isOpen ? "is-open" : ""}`}>
        <div className="att-sim-body-inner">
          <div className="att-sim-grid">
            <div className="att-stepper-card" data-active={presentCount > 0 || undefined}>
              <span className="att-stepper-label">Attend next</span>
              <div className="att-stepper-card-bottom">
                <span className="att-stepper-card-val">
                  <TickValue value={presentCount} />
                </span>
                <ConnectedStepper
                  label="Present"
                  count={presentCount}
                  onChange={onPresentChange}
                  min={0}
                  max={max}
                  isOpen={isOpen}
                />
              </div>
            </div>

            <div className="att-stepper-card" data-active={absentCount > 0 || undefined}>
              <span className="att-stepper-label">Miss next</span>
              <div className="att-stepper-card-bottom">
                <span className="att-stepper-card-val">
                  <TickValue value={absentCount} />
                </span>
                <ConnectedStepper
                  label="Absent"
                  count={absentCount}
                  onChange={onAbsentChange}
                  min={0}
                  max={max}
                  isOpen={isOpen}
                />
              </div>
            </div>
          </div>

          {maxWronglyAbsent > 0 && (
            <div
              className="att-stepper-row"
              data-active={wronglyAbsentCount > 0 || undefined}
              data-at-max={wronglyAbsentCount >= maxWronglyAbsent || undefined}
            >
              <span className="att-stepper-label">Wrongly absent</span>
              <div className="att-stepper-card-bottom">
                <span className="att-stepper-row-val">
                  <TickValue value={wronglyAbsentCount} />
                  {maxWronglyAbsent > 1 && (
                    <span className="att-stepper-limit"> / {maxWronglyAbsent}</span>
                  )}
                </span>
                <ConnectedStepper
                  label="Wrongly absent"
                  count={wronglyAbsentCount}
                  onChange={onWronglyAbsentChange}
                  min={0}
                  max={maxWronglyAbsent}
                  isOpen={isOpen}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
