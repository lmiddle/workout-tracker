import { useEffect, useState } from 'react';
import Header from '../components/Header';
import NumberField from '../components/NumberField';
import type { Settings, WeightUnit } from '../db/types';
import { getSettings, saveSettings } from '../db/db';
import BackupSection from './BackupSection';
import InstallSection from './InstallSection';

export default function SettingsScreen() {
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    void getSettings().then(setSettings);
  }, []);

  if (!settings) return <Header title="Settings" back="/" />;

  async function update(patch: Partial<Omit<Settings, 'key'>>) {
    setSettings(await saveSettings(patch));
  }

  return (
    <>
      <Header title="Settings" back="/" />
      <main className="screen">
        <div className="field">
          <span className="field-label">Weight unit</span>
          <div className="segmented" role="radiogroup" aria-label="Weight unit">
            {(['lb', 'kg'] as WeightUnit[]).map((u) => (
              <button
                key={u}
                role="radio"
                aria-checked={settings.weightUnit === u}
                className={settings.weightUnit === u ? 'active' : ''}
                onClick={() => update({ weightUnit: u })}
              >
                {u}
              </button>
            ))}
          </div>
          <span className="field-hint">Labels only. Numbers are not converted.</span>
        </div>

        <div className="field">
          <span className="field-label">Weeks start on</span>
          <div className="segmented" role="radiogroup" aria-label="Weeks start on">
            {([1, 0] as const).map((d) => (
              <button
                key={d}
                role="radio"
                aria-checked={settings.weekStartsOn === d}
                className={settings.weekStartsOn === d ? 'active' : ''}
                onClick={() => update({ weekStartsOn: d })}
              >
                {d === 1 ? 'Monday' : 'Sunday'}
              </button>
            ))}
          </div>
          <span className="field-hint">Used for the calendar, weekly counts and streaks.</span>
        </div>

        <NumberField
          label="Weekly workout goal"
          suffix="per week"
          value={settings.weeklyGoal}
          onChange={(v) => {
            if (v !== null && Number.isInteger(v) && v >= 1 && v <= 14) void update({ weeklyGoal: v });
          }}
        />

        <BackupSection settings={settings} onSettings={setSettings} />
        <InstallSection />
      </main>
    </>
  );
}
