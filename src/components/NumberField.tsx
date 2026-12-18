import { useEffect, useState } from 'react';

interface Props {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  /** Allow decimals (e.g. 2.5 lb plates). */
  decimal?: boolean;
  /** Text after the input, e.g. "sec" or "lb". */
  suffix?: string;
  placeholder?: string;
  hint?: string;
}

/**
 * Text input with a numeric keyboard. Uses type="text" + inputMode because
 * type="number" behaves badly on mobile (scroll-to-change, no empty state).
 * An empty field maps to null.
 */
export default function NumberField({ label, value, onChange, decimal, suffix, placeholder, hint }: Props) {
  const [text, setText] = useState(value === null ? '' : String(value));

  // Keep in sync if the value changes from outside (e.g. type switch).
  useEffect(() => {
    setText((current) => (parse(current) === value ? current : value === null ? '' : String(value)));
  }, [value]);

  function parse(s: string): number | null {
    const t = s.trim().replace(',', '.');
    if (t === '') return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : NaN;
  }

  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="field-row">
        <input
          type="text"
          inputMode={decimal ? 'decimal' : 'numeric'}
          pattern={decimal ? '[0-9]*[.,]?[0-9]*' : '[0-9]*'}
          value={text}
          placeholder={placeholder}
          onChange={(e) => {
            setText(e.target.value);
            onChange(parse(e.target.value));
          }}
        />
        {suffix && <span className="field-suffix">{suffix}</span>}
      </span>
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}
