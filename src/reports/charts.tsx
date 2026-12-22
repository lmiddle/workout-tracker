// Small SVG charts for the reports. Single-series, so no legend: the section
// title says what is plotted. Tap or hover shows exact values; every chart also
// has a "Show as table" view so nothing depends on reading the picture.

import { useEffect, useRef, useState, type ReactNode } from 'react';

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(320);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(200, Math.floor(el.clientWidth)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function TableView({ head, rows }: { head: [string, string]; rows: [string, string][] }) {
  return (
    <details className="chart-table">
      <summary>Show as table</summary>
      <table>
        <thead>
          <tr>
            <th>{head[0]}</th>
            <th>{head[1]}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([a, b], i) => (
            <tr key={i}>
              <td>{a}</td>
              <td>{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  // Keep the box inside the chart horizontally.
  const left = Math.min(Math.max(x, 70), width - 70);
  return (
    <div className="chart-tip" style={{ left, top: y }} role="status">
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Columns with a goal line
// ---------------------------------------------------------------------------

export interface Bar {
  label: string;
  value: number;
  /** Shown in the tooltip and table, e.g. "so far". */
  note?: string;
  /** Drawn lighter, e.g. the unfinished current week. */
  faded?: boolean;
}

export function GoalColumns({ bars, goal, unitLabel, ariaLabel }: { bars: Bar[]; goal: number; unitLabel: string; ariaLabel: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const H = 170;
  const top = 22; // room for cap labels
  const bottom = 26; // room for x labels
  const right = 52; // room for the goal label
  const plotW = width - right;
  const plotH = H - top - bottom;
  const max = Math.max(goal, ...bars.map((b) => b.value), 1);
  const y = (v: number) => top + plotH - (v / max) * plotH;
  const band = plotW / bars.length;
  const barW = Math.min(24, band * 0.55);
  const r = Math.min(4, barW / 2);

  const column = (i: number, v: number) => {
    const cx = band * i + band / 2;
    const x0 = cx - barW / 2;
    const yTop = y(v);
    const base = y(0);
    if (v <= 0) return null;
    const h = base - yTop;
    const rr = Math.min(r, h);
    // Rounded at the data end, square at the baseline.
    return `M${x0},${base} V${yTop + rr} Q${x0},${yTop} ${x0 + rr},${yTop} H${x0 + barW - rr} Q${x0 + barW},${yTop} ${x0 + barW},${yTop + rr} V${base} Z`;
  };

  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={H} role="img" aria-label={ariaLabel} onPointerLeave={() => setActive(null)}>
        <line x1={0} x2={plotW} y1={y(0)} y2={y(0)} className="chart-axis" />
        {bars.map((b, i) => {
          const d = column(i, b.value);
          const cx = band * i + band / 2;
          return (
            <g key={i}>
              {d && <path d={d} className={`chart-bar ${b.faded ? 'chart-bar-faded' : ''} ${active === i ? 'chart-bar-active' : ''}`} />}
              <text x={cx} y={y(b.value) - 6} textAnchor="middle" className="chart-value">
                {b.value}
              </text>
              <text x={cx} y={H - 8} textAnchor="middle" className="chart-label">
                {b.label}
              </text>
              {/* Hit target: the whole band, taller than the mark. */}
              <rect
                x={band * i}
                y={0}
                width={band}
                height={H}
                fill="transparent"
                onPointerEnter={() => setActive(i)}
                onClick={() => setActive(active === i ? null : i)}
              />
            </g>
          );
        })}
        {/* Goal: dashed reference line in the secondary text color, over the bars, ending in its name and number. */}
        <line x1={0} x2={plotW} y1={y(goal)} y2={y(goal)} className="chart-ref" pointerEvents="none" />
        <text x={plotW + 6} y={y(goal) + 4} className="chart-ref-label">
          Goal {goal}
        </text>
      </svg>
      {active !== null && (
        <Tooltip x={band * active + band / 2} y={y(bars[active].value) - 12} width={width}>
          <strong>{bars[active].label}</strong>: {bars[active].value} {unitLabel}
          {bars[active].note ? ` (${bars[active].note})` : ''} · goal {goal}
        </Tooltip>
      )}
      <TableView
        head={['Week of', unitLabel]}
        rows={bars.map((b) => [b.label, `${b.value}${b.note ? ` (${b.note})` : ''}`])}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Trend line
// ---------------------------------------------------------------------------

export interface TrendPoint {
  date: number;
  value: number;
}

export function TrendLine({
  points,
  format,
  ariaLabel,
  highlightFrom,
}: {
  points: TrendPoint[];
  format: (v: number) => string;
  ariaLabel: string;
  /** Points on or after this time are in the report's period; earlier ones are context. */
  highlightFrom?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const H = 130;
  const left = 8;
  const right = 64; // end label
  const top = 14;
  const bottom = 22;
  const plotW = width - left - right;
  const plotH = H - top - bottom;
  const vals = points.map((p) => p.value);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (lo === hi) {
    lo = lo * 0.9;
    hi = hi * 1.1 || 1;
  }
  const pad = (hi - lo) * 0.15;
  lo = Math.max(0, lo - pad);
  hi = hi + pad;
  const t0 = points[0].date;
  const t1 = points[points.length - 1].date;
  const x = (t: number) => left + (t1 === t0 ? plotW / 2 : ((t - t0) / (t1 - t0)) * plotW);
  const y = (v: number) => top + plotH - ((v - lo) / (hi - lo)) * plotH;
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  function nearest(clientX: number, svg: SVGSVGElement) {
    const px = clientX - svg.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(x(points[i].date) - px) < Math.abs(x(points[best].date) - px)) best = i;
    setActive(best);
  }

  const hx = highlightFrom !== undefined && highlightFrom > t0 ? x(highlightFrom) : null;

  return (
    <div className="chart" ref={ref}>
      <svg
        width={width}
        height={H}
        role="img"
        aria-label={ariaLabel}
        onPointerMove={(e) => nearest(e.clientX, e.currentTarget)}
        onPointerDown={(e) => nearest(e.clientX, e.currentTarget)}
        onPointerLeave={() => setActive(null)}
      >
        {/* Recessive hairlines at the top and bottom of the range. */}
        <line x1={left} x2={left + plotW} y1={y(hi - pad)} y2={y(hi - pad)} className="chart-grid" />
        <line x1={left} x2={left + plotW} y1={y(lo + pad)} y2={y(lo + pad)} className="chart-grid" />
        {hx !== null && <rect x={hx} y={top} width={left + plotW - hx} height={plotH} className="chart-period" />}
        {points.length > 1 && <path d={d} className="chart-line" />}
        {active !== null && (
          <line x1={x(points[active].date)} x2={x(points[active].date)} y1={top} y2={top + plotH} className="chart-cross" />
        )}
        {active !== null && (
          <circle cx={x(points[active].date)} cy={y(points[active].value)} r={5} className="chart-dot" />
        )}
        <circle cx={x(last.date)} cy={y(last.value)} r={4} className="chart-dot" />
        <text x={x(last.date) + 10} y={y(last.value) + 4} className="chart-value chart-end">
          {format(last.value)}
        </text>
        <text x={left} y={H - 6} className="chart-label">
          {fmtDate(t0)}
        </text>
        {points.length > 1 && (
          <text x={left + plotW} y={H - 6} textAnchor="end" className="chart-label">
            {fmtDate(t1)}
          </text>
        )}
      </svg>
      {active !== null && (
        <Tooltip x={x(points[active].date)} y={y(points[active].value) - 14} width={width}>
          <strong>{fmtDate(points[active].date)}</strong>: {format(points[active].value)}
        </Tooltip>
      )}
      <TableView head={['Date', 'Best']} rows={points.map((p) => [fmtDate(p.date), format(p.value)])} />
    </div>
  );
}
