import { createHmac, randomBytes } from 'node:crypto';

// A short-lived concurrency hint, never an estimate of remaining model calls.
// No account details, balances, reset credits or responses leave this process.
export const exhausted =
  'Codex 사용 한도를 소진해 추가 실행을 중단했습니다. 한도 회복 후 다시 지시하세요.';
const ttl = 60_000;
const salt = randomBytes(32);
type Hint = { limit: 0 | 1; until: number };
type Signal = Partial<
  Record<'primary' | 'secondary' | 'individual' | 'spend' | 'denied', Hint | undefined>
>;
let active: { owner?: string; signal: Signal } | undefined;
let sequence = 0;
let latest = 0;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function cap(signal?: Signal) {
  const now = Date.now();
  let limit: number | undefined;
  for (const hint of Object.values(signal ?? {})) {
    if (hint && hint.until > now && hint.until <= now + ttl)
      limit = Math.min(limit ?? 1, hint.limit);
  }
  return limit;
}

export function codexCapacity(): number | undefined {
  return cap(active?.signal);
}

function update(signal: Signal, data: unknown) {
  const rate = record(data);
  if (rate.limitId != null && rate.limitId !== 'codex') return;
  const now = Date.now();
  const expiry = now + ttl;
  function window(name: 'primary' | 'secondary' | 'individual', remaining: number, reset: unknown) {
    if (!Number.isFinite(remaining) || remaining < 0 || remaining > 100) return;
    if (
      reset != null &&
      (typeof reset !== 'number' || !Number.isSafeInteger(reset) || reset * 1000 <= now)
    )
      return;
    const until = typeof reset === 'number' ? Math.min(expiry, reset * 1000) : expiry;
    signal[name] = remaining <= 10 ? { limit: remaining === 0 ? 0 : 1, until } : undefined;
  }
  for (const key of ['primary', 'secondary'] as const) {
    const w = record(rate[key]);
    if (typeof w.usedPercent === 'number') window(key, 100 - w.usedPercent, w.resetsAt);
  }
  const spend = record(rate.individualLimit);
  if (spend.limit === 'unlimited') signal.individual = undefined;
  else if (typeof spend.remainingPercent === 'number')
    window('individual', spend.remainingPercent, spend.resetsAt);
  if (typeof rate.spendControlReached === 'boolean')
    signal.spend = rate.spendControlReached ? { limit: 0, until: expiry } : undefined;
}

// Older parallel sessions may finish after an account switch. Each owns its
// turn guard. An older session may only tighten a verified same-owner hint.
export class CodexQuota {
  #sequence = ++sequence;
  #signal: Signal = {};
  #owner?: string;
  #changed = false;

  read(identity: unknown, data: unknown) {
    if (this.#changed) return false;
    const { userId, workspaceRouting } = record(identity);
    const account = record(workspaceRouting).chatgptAccountId;
    const { accountId, rateLimitsByLimitId, rateLimits, ordinaryUsageAllowed } = record(data);
    if (account && accountId && account !== accountId) {
      this.invalidate();
      return false;
    }
    const workspace = accountId ?? account;
    const owner =
      typeof userId === 'string' && userId && typeof workspace === 'string' && workspace
        ? createHmac('sha256', salt)
            .update(JSON.stringify([userId, workspace]))
            .digest('hex')
        : undefined;
    // Unknown identity never inherits another session's allowance or denial.
    this.#owner = owner;
    const signal: Signal =
      owner && owner === active?.owner ? { ...active.signal, ...this.#signal } : this.#signal;
    update(signal, record(rateLimitsByLimitId).codex ?? rateLimits);
    // A sparse notification, time-window reset or null is not a new grant.
    if (typeof ordinaryUsageAllowed === 'boolean')
      signal.denied = ordinaryUsageAllowed ? undefined : { limit: 0, until: Date.now() + ttl };
    this.#signal = signal;
    if (this.#sequence > latest) {
      latest = this.#sequence;
      active = { owner, signal: this.#signal };
    }
    return true;
  }

  updated(params: unknown) {
    if (this.changed) return;
    const patch: Signal = {};
    update(patch, record(params).rateLimits);
    Object.assign(this.#signal, patch);
    if (!this.#owner || active?.owner !== this.#owner || active.signal === this.#signal) return;
    for (const key of Object.keys(patch) as (keyof Signal)[]) {
      const next = patch[key],
        current = active.signal[key];
      if (next && (!current || current.until <= Date.now() || next.limit < current.limit))
        active.signal[key] = next;
    }
  }

  invalidate() {
    this.#changed = true;
    if (this.#sequence >= latest) {
      latest = this.#sequence;
      active = undefined;
    }
  }

  get changed() {
    return (
      this.#changed ||
      (this.#sequence < latest &&
        (!active || (!!this.#owner && !!active.owner && active.owner !== this.#owner)))
    );
  }
  get exhausted() {
    return (
      cap(this.#signal) === 0 ||
      (!!this.#owner && this.#owner === active?.owner && codexCapacity() === 0)
    );
  }
}
