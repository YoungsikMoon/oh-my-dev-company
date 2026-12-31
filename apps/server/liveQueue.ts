import {
  automaticDuration,
  chargeCall,
  dispatchState,
  recordStep,
  reserveAttempt,
} from './goalDispatch.ts';
import { dailyTurns, debitTeam, recordTeamReply, reserveTeam } from './teamUsage.ts';
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { instructionOnly } from '../../packages/contracts/ai.ts';
import { readSkillFrames } from './skillFrames.ts';
import { saveSkillFileIn } from './skillExport.ts';
import { aiSettings, projectInfo } from './aiSettings.ts';
import { digest, ready } from './analysisPolicy.ts';
import { sharedDomain } from './domainContext.ts';
import { advisoryMemory } from './knowledge.ts';
import { destinations } from './teamRouting.ts';
import { ciRevision } from './ciRevision.ts';
import { canOfferRepair, repairRequest } from './ciRepair.ts';
import { analyze, type Ticket, type Tick, type Runner } from './team.ts';
import {
  defaultTurnBudget,
  isTurnBudget,
  parallelTeam,
  type FlowEvent,
  type LiveChoice,
  type RunSettings,
} from '../../packages/contracts/index.ts';
import { reject } from './projects.ts';
import { originalTarget } from './developmentGit.ts';
import { settleLocalApplication, reconcileLocalApplications } from './localApplication.ts';
import { workspacePath } from './delivery.ts';
import { readAssignedTool } from './mcpPolicy.ts';
import { registeredSkill } from './toolStore.ts';
import { CodexError } from './codex-process.ts';
import { codexCapacity } from './codexCapacity.ts';
import { LiveSlots, localCapacity, pressure } from './liveSlots.ts';

type Ref = { id: string; postId: string; seq: number };
type Publish = (
  run: Ref,
  step: Omit<FlowEvent, 'createdAt'>,
  evidence: Record<string, string>,
  time: string,
) => string | undefined;
type Tx = <T>(fn: () => T) => T;
const now = () => new Date().toISOString();
export function access(db: DatabaseSync, id: string, request?: LiveChoice) {
  const data = aiSettings(db, id, false);
  const info = projectInfo(db, id);
  if ((!info.path && !instructionOnly(data.project)) || info.archived)
    reject('사용 중인 로컬 프로젝트만 실행할 수 있습니다.', 409);
  ready(data, request?.version ?? data.version);
  if (request?.projectVersion !== undefined && request.projectVersion !== info.version)
    reject('프로젝트나 도메인 설정이 변경됐습니다. 전송할 내용을 확인해 주세요.', 409);
  const { system, project, members, connection } = data;
  const selected = new Set(project.allow);
  const active = data.inventory?.items
    .filter((i) => selected.has(i.id))
    .map((i) => [i.id, i.enabled, i.digest, ...(i.verified?.tools.map((t) => t.digest) ?? [])]);
  return {
    root: info.path ?? '',
    data,
    stamp: digest([
      info.executionVersion, // includes parent changes, domain sharing and knowledge revisions
      info.path,
      system,
      project,
      members,
      connection?.version,
      connection?.models,
      active,
    ]),
  };
}
export function liveSettings(
  db: DatabaseSync,
  projectId: string,
  choice: LiveChoice,
  settings: RunSettings,
) {
  if (
    (choice.auto !== undefined && choice.auto !== true) ||
    !isTurnBudget(choice.turns, choice.auto)
  )
    reject('업무 실행 한도를 확인해 주세요.');
  const { data, stamp } = access(db, projectId, choice);
  const budget = data.project.turnBudget ?? defaultTurnBudget;
  if (choice.auto ? choice.turns !== budget : choice.turns > budget)
    reject('프로젝트의 실행 한도가 달라졌습니다. 최신 설정을 확인해 주세요.', 409);
  if (
    !choice.auto &&
    parallelTeam(choice.turns) &&
    new Set(
      settings.members
        .filter(
          (m) => m.active && m.projectId === projectId && m.role !== 'lead' && m.role !== 'qa',
        )
        .map((m) => m.role),
    ).size < 2
  )
    reject('병렬 업무에는 기술이사와 QA 외에 서로 다른 직무의 직원 두 명이 필요합니다.', 409);
  if (
    !settings.members.some((m) => m.role === 'qa') ||
    !settings.members.some((m) => m.role === 'lead')
  )
    reject('기술이사와 독립 검토자를 활성화해 주세요.', 409);
  dailyTurns(db, projectId, choice, data.project.dailyTeamCalls);
  settings.live = { ...choice, stamp };
}
type Work = { abort: AbortController; done: Promise<void> };
export class LiveQueue {
  private workers = new Map<string, Work>();
  private db: DatabaseSync;
  private tx: Tx;
  private emit: Publish;
  private slots: LiveSlots;
  private closed = false;
  private nextRecovery?: number;
  constructor(db: DatabaseSync, tx: Tx, emit: Publish) {
    this.db = db;
    this.tx = tx;
    this.emit = emit;
    this.slots = new LiveSlots(db, tx, () => localCapacity(codexCapacity()));
  }
  private current(id: string) {
    return this.db
      .prepare(
        "SELECT id,postId,status,seq,plan FROM runs WHERE id=? AND closedAt IS NULL AND json_extract(settings,'$.live') IS NOT NULL",
      )
      .get(id) as (Ref & { plan: string; status: string }) | undefined;
  }
  private append(ref: Ref, step: Tick, status = 'running', evidence: Record<string, string> = {}) {
    const { wire, memoryProposal, ...safe } = step;
    if (step.kind === 'attempt.finished' && memoryProposal?.text && memoryProposal.files.length) {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO memory_proposals(runId,seq,text,files,domainId)
           SELECT ?,?,?,?,b.domainId FROM posts p JOIN boards b ON b.id=p.boardId AND b.projectId=p.projectId
           JOIN domains d ON d.id=b.domainId AND d.projectId=p.projectId
           WHERE p.id=? AND b.active=1 AND b.archived=0 AND d.archived=0 AND json_extract(d.settings,'$.share')=1`,
        )
        .run(
          ref.id,
          ref.seq + 1,
          memoryProposal.text,
          JSON.stringify(memoryProposal.files),
          ref.postId,
        );
    }
    if (wire)
      this.db
        .prepare('UPDATE runs SET plan=json_set(plan,?,?) WHERE id=?')
        .run('$.attempts.' + wire.node + '.' + wire.kind, wire.id, ref.id);
    return this.emit(ref, { ...safe, seq: ref.seq + 1, status }, evidence, now());
  }
  private terminate(
    ref: Ref,
    reason: string | { ko: string; en: string },
    status: 'cancelled' | 'failed',
  ) {
    // A cancel request can arrive with a new UI preference. The original
    // language is part of the run, even if no worker was dispatched yet.
    const en =
      this.db
        .prepare("SELECT json_extract(settings,'$.responseLanguage') lang FROM runs WHERE id=?")
        .get(ref.id)?.lang === 'en';
    const detail = typeof reason === 'string' ? reason : en ? reason.en : reason.ko;
    const changes: Record<string, string> = {};
    for (const row of this.db
      .prepare('SELECT payload FROM events WHERE runId=? ORDER BY seq')
      .all(ref.id)) {
      const event: FlowEvent = JSON.parse(String(row.payload));
      for (const n of event.add ?? []) changes[n.id] = n.state;
      Object.assign(changes, event.changes);
    }
    for (const [key, state] of Object.entries(changes)) {
      if (['queued', 'running', 'waiting'].includes(state)) changes[key] = status;
      else delete changes[key];
    }
    return this.append(
      ref,
      {
        kind: 'round.closed',
        changes,
        report: {
          kind: 'report',
          owner: 'lead',
          source: 'team_records',
          summary: en
            ? '[Codex · ' +
              (status === 'failed' ? 'Review incomplete' : 'Stopped') +
              '] ' +
              detail +
              '\nOriginal unchanged · No automatic retry'
            : '[Codex · ' +
              (status === 'failed' ? '검토 미완료' : '중단') +
              '] ' +
              detail +
              '\n원본 변경 없음 · 추가 자동 재실행 없음',
        },
      },
      status,
    );
  }
  // Owner attests that outstanding provider activity has stopped. Keep all
  // evidence and spent budget. Do not infer a result or apply a workspace.
  closeUnknown(id: string, postId: string) {
    const r = this.current(id);
    if (!r || r.postId !== postId || r.status !== 'reconciling')
      reject('실행 결과를 대조할 수 없는 상태입니다.', 409);
    const receipt = this.db
      .prepare(
        `UPDATE goal_dispatch SET revoked=1 WHERE runId=? AND EXISTS(
      SELECT 1 FROM runs r JOIN task_goals g ON g.postId=r.postId
      WHERE r.id=goal_dispatch.runId AND g.id=goal_dispatch.goalId AND r.postId=?
      AND json_extract(r.settings,'$.goal.id')=g.id AND json_extract(r.settings,'$.goal.automatic')=1
    ) RETURNING calls,used`,
      )
      .get(id, postId);
    if (!receipt) reject('자동 실행 기록을 확인할 수 없습니다.', 409);
    return this.terminate(
      r,
      {
        ko:
          '대표가 실행 종료를 대조했습니다. 결과 미확인으로 종료합니다. AI 호출 예약 ' +
          receipt.calls +
          '회 · 자동 보완 ' +
          receipt.used +
          '회 사용.',
        en:
          'The owner confirmed the run stopped. Outcome unknown. Reserved AI calls · ' +
          receipt.calls +
          ' · Automatic retries used · ' +
          receipt.used,
      },
      'failed',
    );
  }
  cancel(id: string) {
    const r = this.current(id);
    if (!r) reject('종료된 실행입니다.', 409);
    if (r.status === 'queued')
      return this.terminate(
        r,
        {
          ko: '대표 요청으로 실행 전에 중단했습니다.',
          en: 'The owner stopped the run before it started.',
        },
        'cancelled',
      );
    if (r.status === 'reconciling')
      reject('종료 여부를 확인할 수 없어 중복 중단과 재실행을 차단했습니다.', 409);
    if (r.status !== 'cancelling') this.append(r, { kind: 'cancel.requested' }, 'cancelling');
  }
  private reserve() {
    return this.tx(() => {
      const { rows, used } = pressure(this.db);
      const quota = codexCapacity();
      const limit = localCapacity(quota);
      // Exhaustion is temporary. Leave unstarted requests queued while the signal is fresh.
      if (!limit) return;
      const uncertain = rows.some((r) => r.status === 'reconciling' && r.seats > 0);
      const row = this.db
        .prepare(
          `SELECT r.id,r.mode,r.round,r.postId,p.projectId,p.title,r.instruction,r.settings,r.seq FROM runs r JOIN posts p ON p.id=r.postId
 WHERE r.closedAt IS NULL AND r.status='queued' AND json_extract(r.settings,'$.live') IS NOT NULL
 AND (?=0 OR json_extract(r.settings,'$.live.auto')=1 OR
     (?<2 AND json_extract(r.settings,'$.live.turns') NOT IN (4,6))) ORDER BY r.rowid LIMIT 1`,
        )
        .get(Number(uncertain || quota === 1), used);
      if (!row) return;
      const ticket = { ...row, settings: JSON.parse(String(row.settings)) } as Ticket & {
        seq: number;
      };
      const { auto, turns } = ticket.settings.live;
      const needed = !auto && parallelTeam(turns) ? 2 : 1;
      // Old tickets require a fixed team. Auto tickets take only one planning
      // seat and release it before requesting seats for individual assignments.
      if (auto) {
        if (used >= limit || rows.filter((r) => r.status !== 'reconciling').length >= limit) return;
      } else if (
        used + needed >
        (rows.some((r) => r.auto) ? Math.min(limit, 2) : Math.min(2, quota ?? 2))
      )
        return;
      const owner = randomUUID();
      this.db
        .prepare('UPDATE runs SET plan=? WHERE id=?')
        .run(JSON.stringify({ owner, pid: process.pid, ...(auto && { seats: 1 }) }), ticket.id);
      this.append(ticket, { kind: 'team.reserved' });
      return { ticket, owner };
    });
  }
  private async execute(
    ticket: Ticket,
    owner: string,
    abort: AbortController,
    runner: Runner,
    inventoryHome: string | undefined,
    notify: () => void,
  ) {
    const id = ticket.id;
    const guarded = ticket.settings.goal?.automatic === true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped: { ko: string; en: string } | undefined;
    const owned = () => {
      const r = this.current(id);
      return r && r.status !== 'reconciling' && JSON.parse(r.plan).owner === owner ? r : undefined;
    };
    const check = () => {
      const round = owned();
      if (abort.signal.aborted || round?.status !== 'running' || JSON.parse(round.plan).unknown)
        reject('실행이 중단되었습니다.', 409);
      if (guarded) dispatchState(this.db, ticket);
      const config = access(this.db, ticket.projectId);
      if (config.stamp !== ticket.settings.live.stamp)
        reject('배정 이후 정책 또는 직원 설정이 변경돼 추가 실행을 중단했습니다.', 409);
      return config;
    };
    const publish = (step: Tick, evidence?: Record<string, string>) => {
      this.tx(() => {
        const r = owned();
        if (!r || r.status !== 'running') reject('중단된 업무입니다.', 409);
        this.append(r, step, 'running', evidence);
      });
      notify();
    };
    try {
      const { config, total } = this.tx(() => {
        const config = check();
        if (ticket.settings.live.applyLocal) {
          const saved = ticket.settings.originalTarget;
          const target = originalTarget(config.root);
          if (
            !saved ||
            saved.identity !== target.identity ||
            saved.branch !== target.branch ||
            saved.head !== target.head
          )
            reject('배정 후 원본 저장소나 브랜치가 변경되어 전송 전에 중단했습니다.', 409);
        }
        const total = reserveTeam(
          this.db,
          ticket.projectId,
          id,
          ticket.settings.live,
          config.data.project.dailyTeamCalls,
        );
        return { config, total };
      });
      // Narrow only the in-memory planning allowance. The signed owner choice
      // stays intact in the run record and no policy is raised.
      ticket.settings.live = { ...ticket.settings.live, turns: total };
      let ordinal = 0;
      if (guarded) {
        timer = setTimeout(
          () => {
            stopped = {
              ko: '자동 실행 제한 시간 30분에 도달했습니다. 대표가 결과를 확인해 주세요.',
              en: 'The 30-minute automatic run limit was reached. Owner review is required.',
            };
            abort.abort();
          },
          automaticDuration - dispatchState(this.db, ticket).elapsed,
        );
        timer.unref();
      }
      // Keep knowledge out of persisted run settings. The project version in the
      // stamp is checked again before every turn, including after a queue restart.
      const scope = sharedDomain(this.db, ticket.projectId, ticket.settings.boardId);
      const previous = ticket.settings.ciRepair;
      // Do not retrieve new task memories during an unattended revision.
      if (previous && scope) scope.domain.memories = [];
      const result = await analyze(ticket, {
        ...config,
        scope,
        indexContext: { db: this.db, projectId: ticket.projectId },
        advisory: (task, paths) =>
          advisoryMemory(this.db, ticket.projectId, ticket.postId, task, paths),
        revision: ciRevision(this.db, ticket),
        allowRepair:
          ticket.mode === 'development' &&
          canOfferRepair(this.db, id, ticket.settings, config.data),
        ...(previous && {
          verifyRepair: (base: string | undefined, baseline: string) =>
            repairRequest(this.db, previous, access, { ticket, base, baseline }),
        }),
        // A private origin stays in its own channel. A ticket from before the
        // route snapshot existed must not silently expand its sharing scope.
        ...(ticket.settings.live.auto &&
          ticket.settings.route &&
          scope && {
            routing: destinations(
              this.db,
              ticket.projectId,
              { task: [ticket.title, ticket.instruction, ticket.settings.criteria].join(' ') },
              {
                boardId: ticket.settings.boardId,
                postId: ticket.postId,
                repair: !!previous,
                related: scope.domain.relatedIds,
              },
            ),
          }),
        workspace: ticket.mode === 'development' ? workspacePath(this.db, id) : undefined,
        signal: abort.signal,
        ...(ticket.settings.live.auto && {
          withSlot: this.slots.forRound(id, owner, abort.signal),
        }),
        runner: async (input) => {
          const next = ordinal + 1;
          const day = this.tx(() => {
            const current = check();
            if (guarded) chargeCall(this.db, ticket);
            return debitTeam(
              this.db,
              ticket.projectId,
              id,
              next,
              current.data.project.dailyTeamCalls,
            );
          });
          ordinal = next;
          const result = await runner(input);
          this.tx(() => recordTeamReply(this.db, ticket.projectId, day, result.tokens));
          return result;
        },
        ...(guarded && {
          goalLoop: {
            reserve: (attempt: number) => {
              this.tx(() => {
                check();
                reserveAttempt(this.db, ticket, attempt);
              });
              notify();
            },
            record: (step: import('../../packages/contracts/goal.ts').GoalStep) => {
              this.tx(() => {
                check();
                recordStep(this.db, ticket, step);
                this.append(owned()!, { kind: 'goal.evaluated', goalStep: step });
              });
              notify();
            },
          },
        }),
        inventoryHome,
        images: ticket.settings.live.framesId
          ? readSkillFrames(this.db, ticket.projectId, ticket.settings.live, ticket.id)
          : [],
        saveDocument: async (input) => {
          check();
          const path = this.db.location();
          if (!path) reject('결과를 저장할 데이터 폴더가 없습니다.');
          return saveSkillFileIn(dirname(path), input);
        },
        registeredSkill: (item) => registeredSkill(this.db, item),
        lookup: (entry) => readAssignedTool(this.db, entry, abort.signal, check),
        publish,
        check,
      });
      this.tx(() => {
        check();
        this.append(
          owned()!,
          {
            kind: 'round.closed',
            changes: { F: result.ok ? 'passed' : 'failed' },
            ...(result.delivery
              ? {
                  commit: result.delivery.commit,
                  tree: result.delivery.tree,
                  changedFiles: result.changedFiles,
                }
              : {}),
            report: {
              kind: 'report',
              owner: 'lead',
              source: 'team_records',
              brief: result.brief,
              ...(result.goalReview && { goalReview: result.goalReview }),
              ...(result.delivery ? { commit: result.delivery.commit } : {}),
              summary: result.summary,
              evidence: result.ids,
            },
          },
          result.ok ? 'succeeded' : 'failed',
        );
        // Closing the round clears its transient owner. Persist only the reviewed manifest.
        if (result.delivery)
          this.db.prepare('UPDATE runs SET plan=? WHERE id=?').run(
            JSON.stringify({
              delivery: result.delivery,
              ...(ticket.settings.live.applyLocal && result.ok && { localApplication: 'pending' }),
            }),
            id,
          );
      });
      // The reviewed commit and report must be durable before Git touches the original.
      if (result.ok && result.delivery && ticket.settings.live.applyLocal) {
        try {
          settleLocalApplication(this.db, id, access);
        } catch {
          this.nextRecovery = 0;
        }
      }
    } catch (err) {
      this.tx(() => {
        const r = owned();
        if (!r) return;
        if (
          JSON.parse(r.plan).unknown ||
          (err && typeof err === 'object' && 'unknown' in err && err.unknown)
        ) {
          this.append(r, { kind: 'execution.unknown' }, 'reconciling');
          return;
        }
        const cancelled = r.status === 'cancelling' || this.closed;
        const safe =
          err instanceof CodexError ||
          (err instanceof Error &&
            'statusCode' in err &&
            [409, 422].includes(Number(err.statusCode)));
        this.terminate(
          r,
          stopped ??
            (cancelled
              ? { ko: '실행 중단을 확인했습니다.', en: 'The run has stopped.' }
              : safe && err instanceof Error
                ? err.message
                : {
                    ko: '실행을 마치지 못했습니다. 연결과 설정을 확인해 주세요.',
                    en: 'Could not finish the run. Check the connection and settings.',
                  }),
          cancelled ? 'cancelled' : 'failed',
        );
      });
    } finally {
      if (timer) clearTimeout(timer);
      notify();
    }
  }
  // A single office listener owns the queue. Never replay an interrupted dispatch on startup.
  recover() {
    this.nextRecovery = reconcileLocalApplications(this.db, access) ? undefined : Date.now() + 5000;
    this.tx(() => {
      const previous = this.db
        .prepare(
          `SELECT r.id,r.postId,r.seq,r.plan,d.startedAt FROM runs r
           LEFT JOIN goal_dispatch d ON d.runId=r.id
           WHERE r.closedAt IS NULL AND r.status IN ('running','cancelling')
           AND json_extract(r.settings,'$.live') IS NOT NULL`,
        )
        .all() as (Ref & { plan: string; startedAt: number | null })[];
      for (const ref of previous) {
        if (this.workers.has(ref.id)) continue;
        const pid = JSON.parse(ref.plan).pid;
        // A previous worker can still be shutting down, or its PID may have
        // been reused. Never kill the owner or repeat its request.
        let uncertain =
          ref.startedAt !== null &&
          (Date.now() < ref.startedAt || Date.now() - ref.startedAt >= automaticDuration);
        if (!uncertain) {
          try {
            process.kill(pid, 0);
          } catch (e) {
            uncertain = (e as NodeJS.ErrnoException).code === 'ESRCH';
          }
        }
        if (uncertain) this.append(ref, { kind: 'execution.unknown' }, 'reconciling');
        else this.nextRecovery = 0;
      }
    });
  }
  poll(runner: Runner, notify: () => void, inventoryHome?: string) {
    if (this.closed) return;
    if (this.nextRecovery !== undefined && Date.now() >= this.nextRecovery) {
      this.recover();
      if (this.nextRecovery !== undefined) this.nextRecovery = Date.now() + 5000;
    }
    this.slots.wake();
    for (const [id, worker] of this.workers) {
      const r = this.current(id);
      if (!r || r.status !== 'running') {
        worker.abort.abort();
        continue;
      }
      const snapshot = this.db
        .prepare(
          "SELECT json_extract(settings,'$.live.stamp') stamp,p.projectId, json_extract(settings,'$.goal.automatic') guarded,d.revoked FROM runs r JOIN posts p ON r.postId=p.id LEFT JOIN goal_dispatch d ON d.runId=r.id WHERE r.id=?",
        )
        .get(id)!;
      try {
        if (
          (snapshot.guarded && snapshot.revoked !== 0) ||
          snapshot.stamp !== access(this.db, String(snapshot.projectId)).stamp
        )
          worker.abort.abort();
      } catch {
        worker.abort.abort();
      }
    }
    if (
      !this.db
        .prepare(
          "SELECT 1 FROM runs WHERE closedAt IS NULL AND status='queued' AND json_extract(settings,'$.live') IS NOT NULL LIMIT 1",
        )
        .get()
    )
      return;
    const max = Math.max(2, localCapacity(codexCapacity()));
    while (this.workers.size < max) {
      const job = this.reserve();
      if (!job) break;
      const abort = new AbortController(),
        id = job.ticket.id;
      const done = this.execute(job.ticket, job.owner, abort, runner, inventoryHome, notify)
        .catch(() => console.error('실행 결과 저장을 확인해 주세요. 자동 재시도하지 않습니다.'))
        .finally(() => {
          this.workers.delete(id);
          this.slots.wake();
        });
      this.workers.set(id, { abort, done });
    }
  }
  async stop() {
    this.closed = true;
    const jobs = [...this.workers.values()];
    for (const job of jobs) job.abort.abort();
    await Promise.allSettled(jobs.map((job) => job.done));
  }
}
