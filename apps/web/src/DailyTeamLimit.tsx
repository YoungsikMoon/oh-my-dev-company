import type { TeamUsage } from '../../../packages/contracts/ai.ts';
import { dailyStatus } from './dailyStatus';

export function dailyProblem(value: number | undefined) {
  return value === undefined ||
    value === 0 ||
    (Number.isInteger(value) && value >= 3 && value <= 10000)
    ? ''
    : '팀 일일 한도는 3~10,000회 사이의 정수를 입력하세요.';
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
        이 프로젝트의 일일 팀 호출 제한
      </label>
      {limit !== 0 && (
        <label>
          하루 최대 호출 수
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
      <small id="team-limit-note">
        매일 한국 시간 0시에 초기화합니다. 이 PC의 팀 업무만 집계하며 CLI·MCP 지시, 목표 보완과 업무
        중 추가한 Codex 호출을 포함합니다. 80%부터 경고합니다.
      </small>
      <details>
        <summary>집계 범위와 중단 기준</summary>
        <p>
          기술이사 대화·지시 상담, 단독 스킬과 모의 실행은 제외합니다. 호출 직전 차감하며 응답
          미확인·오류·취소도 반환하지 않습니다. 실제 청구량과 다를 수 있습니다.
        </p>
        <p>
          진행할 업무의 한도 내에서 QA 몫까지 확보하고, 남은 몫은 업무가 끝나면 풀립니다. 한도를
          변경하면 대기 중이거나 실행 중인 팀의 다음 호출이 중단됩니다.
        </p>
      </details>
    </div>
  );
}
