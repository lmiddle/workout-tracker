// Getting text out of the app and back in. Each way can be blocked by where the
// app runs (an embedded viewer blocks downloads; some browsers block clipboard
// access), so the Backup screen always offers a second way.

/** Start a file download. Returns false if the browser refused outright. */
export function downloadText(name: string, text: string, type: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return true;
  } catch {
    return false;
  }
}

/** Copy text to the clipboard. Returns false if neither way worked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older way: select a hidden textarea and copy.
    try {
      const t = document.createElement('textarea');
      t.value = text;
      t.setAttribute('readonly', '');
      t.style.position = 'fixed';
      t.style.opacity = '0';
      document.body.appendChild(t);
      t.select();
      const ok = document.execCommand('copy');
      t.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function readFile(file: File): Promise<string> {
  return file.text();
}

/** Days since the last backup, or null if never. */
export function daysSinceBackup(lastBackupAt: number | null, now = Date.now()): number | null {
  return lastBackupAt === null ? null : Math.floor((now - lastBackupAt) / 86_400_000);
}

/** Remind after two weeks without a backup, once there is something to lose. */
export const BACKUP_REMIND_DAYS = 14;
export function needsBackupReminder(lastBackupAt: number | null, workouts: number, now = Date.now()): boolean {
  if (workouts === 0) return false;
  const d = daysSinceBackup(lastBackupAt, now);
  return d === null || d >= BACKUP_REMIND_DAYS;
}
