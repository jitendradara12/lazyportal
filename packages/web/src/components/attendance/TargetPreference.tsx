import { useState, type FormEvent } from "react";
import { parseAttendanceTargetChoices, useAttendanceTargets } from "../../hooks/useAttendanceTargets";
import { selectionHaptic } from "../../lib/nativeInteractions";
import { CloseIcon } from "../icons";

export function TargetPreference() {
  const { targets, defaultTarget, setDefaultTarget, saveTargets } = useAttendanceTargets();
  const [draft, setDraft] = useState<{ values: string[]; error?: string } | null>(null);

  function startEditingTargets() {
    selectionHaptic();
    setDraft({ values: targets.map(String) });
  }

  function saveTargetChoices(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const parsed = parseAttendanceTargetChoices(draft.values);
    if (!parsed) {
      setDraft({ ...draft, error: "Use 3 unique values (1–99)" });
      return;
    }
    selectionHaptic();
    saveTargets(parsed);
    setDraft(null);
  }

  return (
    <section className="more-preference" aria-label="Default attendance target">
      <div className="more-preference-head">
        <span className="m3-leading-icon-circle more-preference-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10" />
            <circle cx="12" cy="12" r="6" />
            <circle cx="12" cy="12" r="2" />
          </svg>
        </span>
        <div className="more-preference-copy">
          <h2>Target</h2>
          {draft?.error && <p className="more-preference-sub is-error" role="alert">{draft.error}</p>}
        </div>
      </div>
      {draft ? (
        <form
          className="more-preference-control more-target-form"
          onSubmit={saveTargetChoices}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setDraft(null);
            }
          }}
        >
          <div className="segmented-pill-toggle more-preference-toggle more-target-inputs">
            {draft.values.map((val, idx) => (
              <label key={idx} className="segmented-pill more-target-pill">
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={2}
                  autoFocus={idx === 0}
                  aria-label={`Target choice ${idx + 1}`}
                  value={val}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, "").slice(0, 2);
                    setDraft(current => current && ({
                      values: current.values.map((v, i) => i === idx ? digits : v),
                    }));
                  }}
                />
                <span aria-hidden="true">%</span>
              </label>
            ))}
          </div>
          <button type="submit" className="more-target-action is-save" aria-label="Save target choices" title="Save">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m5 12 5 5L20 7" />
            </svg>
          </button>
          <button type="button" className="more-target-action" onClick={() => setDraft(null)} aria-label="Cancel editing target choices" title="Cancel">
            <CloseIcon />
          </button>
        </form>
      ) : (
        <div className="more-preference-control">
          <div className="segmented-pill-toggle more-preference-toggle" role="radiogroup" aria-label="Default attendance target">
            {targets.map((target) => (
              <button
                key={target}
                type="button"
                role="radio"
                aria-checked={defaultTarget === target}
                className={`segmented-pill ${defaultTarget === target ? "active" : ""}`}
                onClick={() => {
                  selectionHaptic();
                  setDefaultTarget(target);
                }}
              >
                {target}%
              </button>
            ))}
          </div>
          <button
            type="button"
            className="more-target-action"
            onClick={startEditingTargets}
            aria-label="Edit target choices"
            title="Edit choices"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </button>
        </div>
      )}
    </section>
  );
}
