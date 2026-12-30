import type { TeamUsage } from '../../../packages/contracts/ai.ts';

export function dailyStatus(usage: TeamUsage | undefined, limit?: number, turns?: number) {
  if (!usage) return;
  const { day, calls, replies, held, known, tokens } = usage;
  const left = limit ? Math.max(0, limit - calls - held) : Infinity;
  const blocked = left < 3;
  const near = !!limit && calls >= limit * 0.8;
  const narrowed = !!turns && !blocked && left < turns;
  const warning = blocked || near || narrowed;
  const amount = limit ? calls + ' / ' + limit + '회' : calls + '회 · 무제한';
  const state = !limit
    ? ''
    : calls >= limit
      ? '한도 도달'
      : blocked
        ? '독립 QA까지 최소 3회 필요'
        : near
          ? '80% 이상 사용'
          : '';
  const text = [
    '일일 팀 호출 ' + amount,
    held && limit ? '진행 중인 업무에 ' + held + '회 확보' : '',
    state,
    narrowed
      ? '현재 최대 ' + left + '회 (시작 시 재확인)'
      : limit && calls < limit
        ? blocked
          ? '잔여 ' + left + '회 · 새 업무 시작 불가'
          : '추가로 ' + left + '회 가능'
        : '',
    narrowed && left < 6 ? '첫 QA 후 자동 보완까지 최소 6회 필요' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const detail = [
    day + ' 한국 시간 기준',
    '응답 미확인 ' + (calls - replies) + '회',
    '토큰 미확인 ' + (calls - known) + '회',
    known ? '확인된 토큰 ' + tokens.toLocaleString('ko-KR') + '개' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return { text, detail, warning, blocked };
}
