import { daysAgoText, type Summary } from '../history/dates';
import { shortDate } from '../history/format';

/** Home screen summary (spec 8): last workout, this week vs goal, last week, streak. */
export default function SummaryCard({ summary }: { summary: Summary }) {
  const { lastWorkoutAt, daysAgo, thisWeek, lastWeek, goal, streak } = summary;
  const pct = Math.min(100, (thisWeek / goal) * 100);
  const hit = thisWeek >= goal;
  return (
    <a className="summary-card" href="#/calendar" aria-label="Open calendar">
      <div className="summary-week">
        <div className="summary-week-top">
          <span className="summary-label">This week</span>
          <span className="summary-big">
            {thisWeek}
            <span className="summary-of"> of {goal}</span>
          </span>
        </div>
        <div className="goal-bar" role="progressbar" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={thisWeek}>
          <div className={`goal-fill ${hit ? 'goal-hit' : ''}`} style={{ width: `${pct}%` }} />
        </div>
        {hit && <span className="summary-hit">Weekly goal reached</span>}
      </div>
      <div className="summary-rows">
        <div>
          <span className="summary-label">Last workout</span>
          <span className="summary-value">
            {lastWorkoutAt === null ? 'None yet' : `${shortDate(lastWorkoutAt)}, ${daysAgoText(daysAgo ?? 0)}`}
          </span>
        </div>
        <div>
          <span className="summary-label">Last week</span>
          <span className="summary-value">
            {lastWeek} workout{lastWeek === 1 ? '' : 's'}
          </span>
        </div>
        <div>
          <span className="summary-label">Streak</span>
          <span className="summary-value">
            {streak} week{streak === 1 ? '' : 's'} hitting goal
          </span>
        </div>
      </div>
    </a>
  );
}
