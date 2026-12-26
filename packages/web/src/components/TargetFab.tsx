import { useEffect, useRef, useState, type CSSProperties } from "react";
import { prefersReducedMotion } from "../lib/motion";
import { useAppBack } from "../hooks/useAppBack";

/** Small floating control: shows the attendance target, expands to pick another. */
export function TargetFab({ targets, target, setTarget }: {
  targets: readonly number[];
  target: number;
  setTarget: (value: number) => void;
}) {
  const [phase, setPhase] = useState<"closed" | "open" | "closing">("closed");
  const open = phase !== "closed";
  const closing = phase === "closing";
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const closeDelay = useRef<ReturnType<typeof setTimeout>>();
  const restoreFocus = useRef(false);

  function close(focusButton = false) {
    clearTimeout(closeDelay.current);
    restoreFocus.current = focusButton;
    setPhase(prefersReducedMotion() ? "closed" : "closing");
  }

  useAppBack(open, () => close(true));

  useEffect(() => {
    if (!open) {
      if (restoreFocus.current) button.current?.focus();
      restoreFocus.current = false;
      return;
    }
    root.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    // Let the tap activate its destination before releasing the Back handler.
    // A touch scroll cancels the pointer instead of firing a click.
    const outside = (event: Event) => {
      if (root.current && !event.composedPath().includes(root.current)) close();
    };
    const tab = (event: KeyboardEvent) => {
      if (event.key === "Tab") outside(event);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close(true); }
    };
    document.addEventListener("click", outside);
    document.addEventListener("pointercancel", outside);
    document.addEventListener("keyup", tab);
    document.addEventListener("keydown", escape);
    return () => {
      clearTimeout(closeDelay.current);
      document.removeEventListener("click", outside);
      document.removeEventListener("pointercancel", outside);
      document.removeEventListener("keyup", tab);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => {
      setPhase("closed");
    }, 180);
    return () => clearTimeout(timer);
  }, [closing]);

  return (
    <div className="target-fab" ref={root}>
      {open ? (
        <div className={`target-fab-options ${closing ? "is-closing" : ""}`} role="radiogroup" aria-label="Attendance target" style={{ "--i": targets.indexOf(target) } as CSSProperties}>
          <span className="target-fab-thumb" aria-hidden="true" />
          {targets.map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={target === t}
              tabIndex={target === t ? 0 : -1}
              onKeyDown={(event) => {
                if (closing || !["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) return;
                event.preventDefault();
                clearTimeout(closeDelay.current);
                const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
                const next = (targets.indexOf(t) + step + targets.length) % targets.length;
                setTarget(targets[next]);
                root.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
              }}
              className={`target-fab-opt ${target === t ? "active" : ""}`}
              onClick={() => {
                setTarget(t);
                clearTimeout(closeDelay.current);
                if (prefersReducedMotion()) close(true);
                else closeDelay.current = setTimeout(() => close(true), 180);
              }}
            >
              {t}%
            </button>
          ))}
        </div>
      ) : (
        <button ref={button} type="button" className="target-fab-btn is-entering" onClick={() => setPhase("open")} aria-label={`Attendance target ${target}%. Change`}>
          Target {target}%
        </button>
      )}
    </div>
  );
}
