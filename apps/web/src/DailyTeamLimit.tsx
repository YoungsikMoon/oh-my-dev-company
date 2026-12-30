import { t } from './i18n.ts';
import type { TeamUsage } from '../../../packages/contracts/ai.ts';
import { dailyStatus } from './dailyStatus';

export function dailyProblem(value: number | undefined) {
  return value === undefined ||
    value === 0 ||
    (Number.isInteger(value) && value >= 3 && value <= 10000)
    ? ''
    : t('tools.enterAWholeNumberFrom3To');
}

export function DailyTeamLimit({
  value,
  usage,
  change,
}: {
  value: number | undefined;
  usage: TeamUsage | undefined;
  change: (value: number) => void;
}) {
  const limit = value ?? 0;
  const error = dailyProblem(limit);
  const status = !error && dailyStatus(usage, limit);
  return (
    <div className="daily-team-limit">
      <label className="ai-check">
        <input
          type="checkbox"
          checked={limit !== 0}
          aria-describedby="team-limit-note"
          onChange={(e) => change(e.target.checked ? 24 : 0)}
        />
        {t('tools.limitDailyTeamCallsForThisProject')}
      </label>
      {limit !== 0 && (
        <label>
          {t('tools.maximumCallsPerDay')}
          <input
            type="number"
            min={3}
            max={10000}
            step={1}
            required
            value={limit === -1 ? '' : limit}
            aria-invalid={!!error}
            aria-describedby="team-limit-note"
            onChange={(e) => change(e.target.valueAsNumber || -1)}
          />
        </label>
      )}
      {status && (
        <div role="status" className={status.warning ? 'ai-warn' : 'mg-text'}>
          <strong>{status.text}</strong>
          <br />
          <small>{status.detail}</small>
        </div>
      )}
      <small id="team-limit-note">{t('tools.resetsDailyAtMidnightKstCountsTeam')}</small>
      <details>
        <summary>{t('tools.whatCountsAndWhenWorkStops')}</summary>
        <p>{t('tools.directorChatsTaskDiscussionsStandaloneSkillsAnd')}</p>
        <p>{t('tools.eachTaskReservesCallsForQaWithin')}</p>
      </details>
    </div>
  );
}
