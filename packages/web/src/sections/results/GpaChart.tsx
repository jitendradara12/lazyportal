import { memo, type CSSProperties } from "react";
import { selectionHaptic } from "../../lib/nativeInteractions";
import { formatGpa, gpaRange, smoothPath, type Term } from "../../lib/cgpa";
import { CGPA_SLOTS as SLOTS } from "../../lib/forecast";

const SemesterBar = memo(function SemesterBar({
  sty, active, sgpa, cgpa, forecasted, min, max, onSelect,
}: {
  sty: number;
  active: boolean;
  sgpa?: number | null;
  cgpa?: number | null;
  forecasted?: boolean;
  min: number;
  max: number;
  onSelect: (sty: number) => void;
}) {
  const future = sgpa === undefined;
  const pct = (v: number) => ((v - min) / (max - min)) * 100;
  const barPct = sgpa == null ? 0 : pct(sgpa);
  const dotPct = cgpa == null ? null : pct(cgpa);
  const hitsDot = dotPct != null && dotPct >= barPct - 4 && dotPct <= barPct + 14;
  const bottom = hitsDot ? `calc(${Math.max(barPct, dotPct)}% + 10px)` : `calc(${barPct}% + 4px)`;
  const label = future
    ? `Forecast Semester ${sty}`
    : forecasted
    ? `Forecast Semester ${sty}: SGPA ${formatGpa(sgpa)}, Projected CGPA ${formatGpa(cgpa ?? null)}`
    : `Semester ${sty}: SGPA ${formatGpa(sgpa)}, CGPA ${formatGpa(cgpa ?? null)}`;

  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={label}
      className={`gpa-col${future ? " is-future" : forecasted ? " is-forecast" : ""}${active ? " is-active" : ""}`}
      onClick={() => {
        if (active && !future) return;
        selectionHaptic();
        onSelect(sty);
      }}
    >
      <span className="gpa-track">
        <span className="gpa-bar-clip">
          <span className="gpa-bar" style={future ? undefined : { transform: `translateY(${100 - barPct}%)` }}>
            {future && <span className="gpa-future-plus" aria-hidden="true">+</span>}
          </span>
        </span>
        {!future && <span className="gpa-bar-value" style={{ bottom }}>{formatGpa(sgpa)}</span>}
      </span>
      <span className="gpa-label">S{sty}</span>
    </button>
  );
});

export const GpaChart = memo(function GpaChart({
  terms,
  selected,
  onSelect,
}: {
  terms: Term[];
  selected?: number | null;
  onSelect: (sty: number) => void;
}) {
  const slots = Math.max(SLOTS, terms.at(-1)?.sty ?? 0);
  const { min, max } = gpaRange(terms);
  const pct = (v: number) => ((v - min) / (max - min)) * 100;
  const bySty = new Map(terms.map((t) => [t.sty, t]));

  const cgpaTerms = terms.filter((t) => t.cgpa != null);
  const toPoint = (t: Term): [number, number] => [((t.sty - 0.5) / slots) * 100, 100 - pct(t.cgpa!)];

  const actualDots = cgpaTerms.filter((t) => !t.forecasted).map((t) => ({ term: t, pt: toPoint(t) }));
  const forecastDots = cgpaTerms.filter((t) => t.forecasted).map((t) => ({ term: t, pt: toPoint(t) }));
  const actualLinePts = actualDots.map((d) => d.pt);
  const forecastLinePts =
    forecastDots.length > 0
      ? [...(actualLinePts.length > 0 ? [actualLinePts[actualLinePts.length - 1]] : []), ...forecastDots.map((d) => d.pt)]
      : [];
  const allDots = [...actualDots, ...forecastDots];
  const hasForecasts = forecastDots.length > 0 || terms.some((t) => t.forecasted);

  const ticks: number[] = [];
  for (let v = Math.ceil(min); v <= max; v += max - min > 4 ? 2 : 1) ticks.push(v);

  return (
    <figure className="gpa-chart" style={{ "--slots": slots } as CSSProperties}>
      <div className="gpa-plot">
        <div className="gpa-grid" aria-hidden="true">
          {ticks.map((v) => (
            <span key={v} className="gpa-tick" style={{ bottom: `${pct(v)}%` }}>
              <span>{v}</span>
            </span>
          ))}
        </div>
        <div className="gpa-cols" role="radiogroup" aria-label="Semester">
          {Array.from({ length: slots }, (_, i) => {
            const sty = i + 1;
            const term = bySty.get(sty);
            return (
              <SemesterBar
                key={sty}
                sty={sty}
                active={sty === selected}
                sgpa={term?.sgpa}
                cgpa={term?.cgpa}
                forecasted={term?.forecasted}
                min={min}
                max={max}
                onSelect={onSelect}
              />
            );
          })}
        </div>
        {allDots.length > 0 && (
          <div className="gpa-line" aria-hidden="true">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
              {actualLinePts.length >= 2 && (
                <path d={smoothPath(actualLinePts)} vectorEffect="non-scaling-stroke" />
              )}
              {forecastLinePts.length >= 2 && (
                <path
                  className="is-forecast"
                  d={smoothPath(forecastLinePts)}
                  strokeDasharray="3 3"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>
            {allDots.map(({ term, pt: [x, y] }) => (
              <span
                key={term.sty}
                className={`gpa-dot${term.forecasted ? " is-forecast" : ""}${term.sty === selected ? " is-active" : ""}`}
                style={{ left: `${x}%`, top: `${y}%` }}
              />
            ))}
          </div>
        )}
      </div>
      <figcaption className="gpa-legend">
        <span className="gpa-key is-bar">SGPA</span>
        <span className="gpa-key is-line">CGPA</span>
        {hasForecasts && <span className="gpa-key is-forecast">Forecast</span>}
      </figcaption>
    </figure>
  );
});
