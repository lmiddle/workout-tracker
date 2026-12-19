import { useEffect, useState } from 'react';

interface Props {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  step: number;
  /** When true, going to 0 or below becomes null (shown as `nullLabel`). */
  nullable?: boolean;
  nullLabel?: string;
  decimal?: boolean;
  min?: number;
  /** Format for display when not editing, e.g. seconds -> m:ss. */
  format?: (v: number) => string;
  disabled?: boolean;
}

/** Big −/+ control for sweaty hands. The middle is also a typeable input. */
export default function Stepper({ label, value, onChange, step, nullable, nullLabel = '—', decimal, min = 0, format, disabled }: Props) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');

  useEffect(() => {
    if (!editing) setText(value === null ? '' : String(value));
  }, [value, editing]);

  const round = (n: number) => Math.round(n * 100) / 100;

  function bump(dir: 1 | -1) {
    const current = value ?? 0;
    let next = round(current + dir * step);
    if (dir === -1 && nullable && next <= 0) {
      onChange(null);
      return;
    }
    if (next < min) next = min;
    onChange(next);
  }

  function commitText() {
    setEditing(false);
    const t = text.trim().replace(',', '.');
    if (t === '') {
      onChange(nullable ? null : min);
      return;
    }
    const n = Number(t);
    if (Number.isFinite(n)) onChange(Math.max(min, decimal ? round(n) : Math.round(n)));
  }

  const display = value === null ? nullLabel : format ? format(value) : String(value);

  return (
    <div className="stepper">
      <span className="stepper-label">{label}</span>
      <div className="stepper-row">
        <button type="button" className="stepper-btn" aria-label={`Decrease ${label}`} disabled={disabled} onClick={() => bump(-1)}>
          −
        </button>
        <input
          className="stepper-value"
          type="text"
          inputMode={decimal ? 'decimal' : 'numeric'}
          aria-label={label}
          disabled={disabled}
          value={editing ? text : display}
          onFocus={(e) => {
            setEditing(true);
            setText(value === null ? '' : String(value));
            requestAnimationFrame(() => e.target.select());
          }}
          onChange={(e) => setText(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <button type="button" className="stepper-btn" aria-label={`Increase ${label}`} disabled={disabled} onClick={() => bump(1)}>
          +
        </button>
      </div>
    </div>
  );
}
