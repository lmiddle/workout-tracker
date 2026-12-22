import { useState } from 'react';
import type { ExerciseNotes as Notes } from '../workout/session';
import { hasNotes } from '../workout/session';

interface Props {
  notes: Notes;
  onChange: (patch: Partial<Notes>) => void;
  /** Start expanded (otherwise it opens on tap). */
  defaultOpen?: boolean;
}

/** One-line summary, e.g. "Hurt 4/10 · Felt good". */
export function notesSummary(n: Partial<Notes>): string {
  const parts: string[] = [];
  if (n.painLevel !== null && n.painLevel !== undefined) parts.push(`Hurt ${n.painLevel}/10`);
  else if (n.painText?.trim()) parts.push('Hurt');
  if (n.feltGood?.trim()) parts.push('Felt good');
  return parts.join(' · ');
}

/** Pain level 0-10 and two short notes for one exercise (spec 7). */
export default function ExerciseNotes({ notes, onChange, defaultOpen = false }: Props) {
  const [open, setOpen] = useState(defaultOpen || hasNotes(notes));
  const summary = notesSummary(notes);

  if (!open) {
    return (
      <button className="btn btn-ghost btn-block notes-toggle" onClick={() => setOpen(true)}>
        {summary ? `Notes: ${summary}` : '+ How did it feel? (pain / felt good)'}
      </button>
    );
  }

  return (
    <div className="notes-panel">
      <div className="field">
        <span className="field-label" id="pain-label">
          Pain level {notes.painLevel !== null ? `· ${notes.painLevel}/10` : '(tap to set)'}
        </span>
        <div className="pain-scale" role="radiogroup" aria-labelledby="pain-label">
          {Array.from({ length: 11 }, (_, n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={notes.painLevel === n}
              aria-label={`Pain ${n} of 10`}
              className={`pain-chip ${notes.painLevel === n ? 'active' : ''}`}
              style={{ ['--pain' as string]: n }}
              // Tap the selected level again to clear it.
              onClick={() => onChange({ painLevel: notes.painLevel === n ? null : n })}
            >
              {n}
            </button>
          ))}
        </div>
        <span className="field-hint">0 = no pain, 10 = worst. Tap again to clear.</span>
      </div>

      <label className="field">
        <span className="field-label">What hurt?</span>
        <textarea
          rows={2}
          value={notes.painText}
          placeholder="e.g. Left knee, sharp at the bottom"
          onChange={(e) => onChange({ painText: e.target.value })}
        />
      </label>

      <label className="field">
        <span className="field-label">What felt good?</span>
        <textarea
          rows={2}
          value={notes.feltGood}
          placeholder="e.g. Hips felt open, depth was easy"
          onChange={(e) => onChange({ feltGood: e.target.value })}
        />
      </label>
    </div>
  );
}
