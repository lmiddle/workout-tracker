import { useRef, useState } from 'react';
import type { Settings } from '../db/types';
import { exportAll, getSettings, importAll, saveSettings } from '../db/db';
import { chooseDialog, alertDialog } from '../components/dialogs';
import { backupFileName, backupJson, buildBackup, csvFileName, describeBackup, parseBackup, sessionsToCsv } from '../backup/backup';
import { copyText, daysSinceBackup, downloadText, readFile } from '../backup/files';
import { shortDate } from '../history/format';
import { framed } from '../pwa';

/** Settings → Backup (spec 10): export to JSON or CSV, restore from JSON. */
export default function BackupSection({ settings, onSettings }: { settings: Settings; onSettings: (s: Settings) => void }) {
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  /** Shown when copying is blocked, so the text can be selected by hand. */
  const [manual, setManual] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const days = daysSinceBackup(settings.lastBackupAt);
  const lastText =
    settings.lastBackupAt === null ? 'Never backed up' : `Last backup: ${shortDate(settings.lastBackupAt)}${days === 0 ? ' (today)' : ` (${days} day${days === 1 ? '' : 's'} ago)`}`;

  async function markBackedUp() {
    onSettings(await saveSettings({ lastBackupAt: Date.now() }));
  }

  async function backupText(): Promise<string> {
    // Record the backup time inside the file too, so a restore doesn't trigger a reminder.
    const data = await exportAll();
    const now = Date.now();
    return backupJson(buildBackup({ ...data, settings: { ...data.settings, lastBackupAt: now } }, now));
  }

  async function download() {
    setManual(null);
    setStatus(null);
    const ok = downloadText(backupFileName(Date.now()), await backupText(), 'application/json');
    if (ok && framed) {
      // Embedded viewers drop downloads silently, so don't count this as a backup.
      setStatus('If no file appeared, this page is shown inside a viewer that blocks downloads. Use “Copy backup text” instead.');
    } else if (ok) {
      await markBackedUp();
      setStatus(
        'Backup file saved to your downloads. Keep a copy somewhere other than this phone (email it to yourself, or save it to iCloud or Google Drive). If nothing downloaded, use “Copy backup text” instead.',
      );
    } else setStatus("This browser blocked the download. Use “Copy backup text” instead.");
  }

  async function copy() {
    setStatus(null);
    const text = await backupText();
    if (await copyText(text)) {
      setManual(null);
      await markBackedUp();
      setStatus('Backup copied. Paste it somewhere safe, such as a note or an email to yourself.');
    } else {
      setManual(text);
      setStatus("Copying was blocked here. Select all the text below and copy it yourself.");
    }
  }

  async function csv() {
    setManual(null);
    setStatus(null);
    const data = await exportAll();
    const ok = downloadText(csvFileName(Date.now()), sessionsToCsv(data.sessions, settings.weightUnit), 'text/csv');
    setStatus(
      !ok
        ? 'This browser blocked the download.'
        : framed
          ? 'If no file appeared, this page is shown inside a viewer that blocks downloads. Open the app from its own web address to save the spreadsheet.'
          : 'History saved as a spreadsheet file (CSV), for reading in Excel or Google Sheets. To restore, use the backup file instead.',
    );
  }

  async function restore(text: string) {
    setStatus(null);
    const parsed = parseBackup(text);
    if (!parsed.ok) {
      await alertDialog("Couldn't restore", parsed.error);
      return;
    }
    const b = parsed.backup;
    const current = await exportAll();
    const empty = current.programs.length === 0 && current.sessions.length === 0;
    const from = b.exportedAt ? ` from ${shortDate(b.exportedAt)}` : '';
    const choice = await chooseDialog<'replace' | 'merge' | 'cancel'>(
      `Restore backup${from}?`,
      empty
        ? [
            { label: 'Cancel', value: 'cancel', style: 'ghost' },
            { label: 'Restore', value: 'replace', style: 'primary' },
          ]
        : [
            { label: 'Cancel', value: 'cancel', style: 'ghost' },
            { label: 'Add to what’s here', value: 'merge', style: 'primary' },
            { label: 'Replace everything', value: 'replace', style: 'danger' },
          ],
      empty
        ? `It has ${describeBackup(b)}.`
        : `It has ${describeBackup(b)}. This phone has ${describeBackup(current)}.\n\n“Add” keeps everything here and adds what’s in the backup. “Replace” deletes what’s on this phone first and can’t be undone.`,
    );
    if (choice !== 'replace' && choice !== 'merge') return;
    try {
      await importAll(b, choice);
    } catch {
      await alertDialog("Couldn't restore", 'Something went wrong while saving. Nothing was changed.');
      return;
    }
    onSettings(await getSettings());
    setPasting(false);
    setPasted('');
    setManual(null);
    const after = await exportAll();
    setStatus(`Restored. This phone now has ${describeBackup(after)}.`);
  }

  return (
    <section className="backup">
      <h3 className="section-title">Backup</h3>
      <p className="muted small">
        Your workouts are stored only on this phone. Make a backup regularly, and before you switch phones. {lastText}.
      </p>

      <button className="btn btn-primary btn-block" onClick={() => void download()}>
        Download backup file
      </button>
      <button className="btn btn-block" onClick={() => void copy()}>
        Copy backup text
      </button>
      <button className="btn btn-ghost btn-block" onClick={() => void csv()}>
        Download history as spreadsheet (CSV)
      </button>

      {status && (
        <p className="backup-status" role="status">
          {status}
        </p>
      )}
      {manual !== null && (
        <textarea className="backup-text" readOnly rows={6} value={manual} aria-label="Backup text" onFocus={(e) => e.currentTarget.select()} />
      )}

      <h3 className="section-title">Restore</h3>
      <p className="muted small">From a backup file, or from backup text you copied earlier.</p>
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json,text/plain"
        hidden
        onChange={async (e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) await restore(await readFile(f));
        }}
      />
      <button className="btn btn-block" onClick={() => fileInput.current?.click()}>
        Restore from file
      </button>
      {!pasting ? (
        <button className="btn btn-ghost btn-block" onClick={() => setPasting(true)}>
          Paste backup text
        </button>
      ) : (
        <div className="backup-paste">
          <textarea
            className="backup-text"
            rows={6}
            value={pasted}
            placeholder="Paste the backup text here"
            aria-label="Backup text to restore"
            onChange={(e) => setPasted(e.target.value)}
          />
          <div className="button-row">
            <button className="btn btn-ghost" onClick={() => (setPasting(false), setPasted(''))}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={!pasted.trim()} onClick={() => void restore(pasted)}>
              Restore
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
