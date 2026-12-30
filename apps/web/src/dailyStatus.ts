import { t as tr, locale } from './i18n.ts';
import type { TeamUsage } from '../../../packages/contracts/ai.ts';

export function dailyStatus(usage: TeamUsage | undefined, limit?: number, turns?: number) {
  if (!usage) return;
  const { day, calls, replies, held, known, tokens } = usage;
  const left = limit ? Math.max(0, limit - calls - held) : Infinity;
  const blocked = left < 3;
  const near = !!limit && calls >= limit * 0.8;
  const narrowed = !!turns && !blocked && left < turns;
  const warning = blocked || near || narrowed;
  const amount = limit
    ? tr('chat.dailyLimit', { used: calls, limit })
    : tr('chat.dailyUnlimited', { used: calls });
  const state = !limit
    ? ''
    : calls >= limit
      ? tr('workflow.limitReached')
      : blocked
        ? tr('desk.independentQaRequiresAtLeast3Calls')
        : near
          ? tr('desk.value80OrMoreUsed')
          : '';
  const text = [
    amount,
    held && limit ? tr('chat.dailyReserved', { count: held }) : '',
    state,
    narrowed
      ? tr('chat.dailyAvailable', { count: left })
      : limit && calls < limit
        ? blocked
          ? tr('chat.dailyBlocked', { count: left })
          : tr('chat.dailyAdditional', { count: left })
        : '',
    narrowed && left < 6 ? tr('desk.automaticRevisionAfterInitialQaRequiresAtLeast') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const detail = [
    day + tr('desk.koreaTime'),
    tr('chat.dailyNoResponse', { count: calls - replies }),
    tr('chat.dailyUnknownTokens', { count: calls - known }),
    known ? tr('chat.dailyTokens', { number: tokens.toLocaleString(locale()) }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return { text, detail, warning, blocked };
}
