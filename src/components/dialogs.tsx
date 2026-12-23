// In-app replacements for window.confirm / prompt / alert. Native dialogs are
// blocked in some embedded viewers and look out of place in an installed app.
//
//   if (await confirmDialog('Delete?', { confirmLabel: 'Delete', danger: true })) ...
//   const name = await promptDialog('Program name');
//   const choice = await chooseDialog('Unfinished workout', [...buttons]);

import { useEffect, useRef, useState } from 'react';

export interface DialogButton<T extends string = string> {
  label: string;
  value: T;
  style?: 'primary' | 'danger' | 'ghost';
}

type Request =
  | { kind: 'choose'; title: string; message?: string; buttons: DialogButton[]; resolve: (v: string | null) => void }
  | {
      kind: 'prompt';
      title: string;
      initial: string;
      placeholder?: string;
      confirmLabel: string;
      resolve: (v: string | null) => void;
    };

let listener: ((r: Request | null) => void) | null = null;
let pending: Request | null = null;

function open(r: Request) {
  // Only one dialog at a time: a new one cancels the old.
  pending?.resolve(null);
  pending = r;
  listener?.(r);
}

function close(value: string | null) {
  const r = pending;
  pending = null;
  listener?.(null);
  r?.resolve(value);
}

/** Show a message with buttons. Resolves with the chosen button's value, or null if dismissed. */
export function chooseDialog<T extends string>(title: string, buttons: DialogButton<T>[], message?: string): Promise<T | null> {
  return new Promise((resolve) =>
    open({ kind: 'choose', title, message, buttons, resolve: resolve as (v: string | null) => void }),
  );
}

export async function confirmDialog(
  title: string,
  { message, confirmLabel = 'OK', cancelLabel = 'Cancel', danger = false }: { message?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean } = {},
): Promise<boolean> {
  const v = await chooseDialog(
    title,
    [
      { label: cancelLabel, value: 'cancel', style: 'ghost' },
      { label: confirmLabel, value: 'ok', style: danger ? 'danger' : 'primary' },
    ],
    message,
  );
  return v === 'ok';
}

export async function alertDialog(title: string, message?: string): Promise<void> {
  await chooseDialog(title, [{ label: 'OK', value: 'ok', style: 'primary' }], message);
}

export function promptDialog(
  title: string,
  { initial = '', placeholder, confirmLabel = 'OK' }: { initial?: string; placeholder?: string; confirmLabel?: string } = {},
): Promise<string | null> {
  return new Promise((resolve) => open({ kind: 'prompt', title, initial, placeholder, confirmLabel, resolve }));
}

/** Mount once at the app root. */
export function DialogHost() {
  const [req, setReq] = useState<Request | null>(pending);
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const downOnBackdrop = useRef(false);

  useEffect(() => {
    listener = (r) => {
      setReq(r);
      if (r?.kind === 'prompt') setText(r.initial);
    };
    return () => {
      listener = null;
    };
  }, []);

  useEffect(() => {
    if (req?.kind === 'prompt') requestAnimationFrame(() => inputRef.current?.focus());
    if (!req) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [req]);

  if (!req) return null;

  // Tapping a button must not move focus out of the text box first: on a phone
  // that closes the keyboard, the dialog slides down mid-tap, and the tap lands
  // on the backdrop instead (which used to mean Cancel).
  const keepFocus = (e: React.PointerEvent | React.MouseEvent) => e.preventDefault();

  return (
    <div
      className="dialog-backdrop"
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // Close on a tap that both started and ended outside the dialog, and never
        // for the name box, so a stray tap can't throw away what was typed.
        if (req.kind === 'choose' && downOnBackdrop.current && e.target === e.currentTarget) close(null);
        downOnBackdrop.current = false;
      }}
    >
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <h2 id="dialog-title" className="dialog-title">
          {req.title}
        </h2>
        {req.kind === 'choose' ? (
          <>
            {req.message && <p className="dialog-message">{req.message}</p>}
            <div className={`dialog-buttons ${req.buttons.length > 2 ? 'dialog-buttons-stack' : ''}`}>
              {req.buttons.map((b) => (
                <button
                  key={b.value}
                  className={`btn ${b.style === 'primary' ? 'btn-primary' : b.style === 'danger' ? 'btn-danger-solid' : 'btn-ghost'}`}
                  onClick={() => close(b.value)}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </>
        ) : (
          // No <form>: some embedded viewers block form submission entirely.
          <div className="dialog-form">
            <input
              ref={inputRef}
              id="dialog-input"
              type="text"
              enterKeyHint="done"
              value={text}
              placeholder={req.placeholder}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  close(text);
                }
              }}
            />
            <div className="dialog-buttons">
              <button type="button" className="btn btn-ghost" onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => close(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onPointerDown={keepFocus}
                onMouseDown={keepFocus}
                onClick={() => close(text)}
              >
                {req.confirmLabel}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
