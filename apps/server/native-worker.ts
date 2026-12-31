import { DatabaseSync } from 'node:sqlite';
import { json } from 'node:stream/consumers';
import type { FollowInput, PostInput } from '../../packages/contracts/index.ts';
import { changeCodexAccount, checkCodex, runCodex } from './codex.ts';
import { diagnoseCodex } from './codexDiagnostics.ts';
import { chooseFolder, chooseSource, inspectFolder } from './folders.ts';
import { scanSettingsInventory } from './inventory.ts';
import { readAccountCommand } from './native-account.ts';
import { providerAvailability } from './providerAvailability.ts';
import { configure, reject } from './projects.ts';
import { browserEvidence } from './browserEvidence.ts';
import { runSource } from './runSource.ts';
import { Store } from './store.ts';
import { inspectProjectChecks } from './checkEnvironment.ts';
import { withLanguage } from './responseLanguage.ts';

// The native HTTP layer normalizes post fields, versions and request keys.
// Only the parent process supplies the database path.
type Command = { database: string; id: string; key: string } & (
  | {
      op:
        | 'save'
        | 'domains'
        | 'delete-post'
        | 'discover'
        | 'connect'
        | 'login'
        | 'logout'
        | 'skill-run'
        | 'director'
        | 'report-addenda'
        | 'knowledge'
        | 'task-goal'
        | 'task-plan'
        | 'domain-assist'
        | 'director-setting'
        | 'chat-images'
        | 'skill-local'
        | 'skill-frames'
        | 'skill-export'
        | 'mcp'
        | 'cancel'
        | 'ci-repair'
        | 'delivery'
        | 'apply'
        | 'github-apply'
        | 'choose-source'
        | 'check-environment'
        | 'source-preview';
      body: unknown;
    }
  | { op: 'create' | 'demo-goal'; body: PostInput }
  | { op: 'follow'; body: FollowInput }
);
type Request =
  | Command
  | { op: 'inspect'; body: { path: string } }
  | { op: 'browser-evidence'; database: string; id: string; body: { summary?: string } }
  | { op: 'run-source'; database: string; id: string; body: unknown }
  | { op: 'choose' }
  | { op: 'codex-diagnostics' };

function dispatch(
  request: Request & { language?: unknown; aiLanguage?: unknown },
  signal?: AbortSignal,
) {
  return withLanguage(request.language, request.aiLanguage, () => executeRequest(request, signal));
}

async function executeRequest(request: Request, signal?: AbortSignal) {
  if (
    (request.op === 'login' ||
      request.op === 'logout' ||
      request.op === 'skill-run' ||
      request.op === 'task-plan' ||
      request.op === 'domain-assist' ||
      request.op === 'director') !== !!signal
  )
    reject('계정 요청 경로를 확인해 주세요.');
  if (request.op === 'codex-diagnostics') return diagnoseCodex();
  if (request.op === 'choose') return { path: await chooseFolder() };
  if (request.op === 'inspect') return inspectFolder(request.body.path);
  if (request.op === 'run-source' || request.op === 'browser-evidence') {
    // Reading a chat link must not run Store initialization, cleanup or migrations.
    const db = new DatabaseSync(request.database, { readOnly: true });
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000; BEGIN');
      if (request.op === 'browser-evidence') {
        if (request.body.summary !== undefined && request.body.summary !== '1')
          reject('검사 기록 요청 형식을 확인하세요.');
        return browserEvidence(db, request.id, request.body.summary === '1');
      }
      return runSource(db, request.id, request.body);
    } finally {
      db.close();
    }
  }

  const { database, op, key, id, body } = request;
  if (
    ![
      'save',
      'domains',
      'delete-post',
      'discover',
      'connect',
      'login',
      'logout',
      'skill-run',
      'director',
      'report-addenda',
      'knowledge',
      'task-goal',
      'task-plan',
      'domain-assist',
      'director-setting',
      'chat-images',
      'skill-local',
      'skill-frames',
      'skill-export',
      'mcp',
      'create',
      'demo-goal',
      'follow',
      'cancel',
      'ci-repair',
      'choose-source',
      'check-environment',
      'source-preview',
      'delivery',
      'apply',
      'github-apply',
    ].includes(op)
  )
    reject('요청 항목을 확인해 주세요.');
  if (op !== 'delivery' && (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(key)))
    reject('요청 번호가 올바르지 않습니다.');
  if (
    (op === 'create' || op === 'follow') &&
    (!body?.live || !['analysis', 'development'].includes(body.mode))
  )
    reject('실제 업무에는 Codex 실행 설정이 필요합니다.');

  if (op === 'delete-post') {
    // Avoid Store startup housekeeping. Deletion owns the filesystem and DB transaction.
    const { deletePost } = await import('./postDeletion.ts');
    const db = new DatabaseSync(database);
    try {
      db.exec(
        'PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2000; PRAGMA secure_delete=ON;',
      );
      return await deletePost(db, key, id, body);
    } finally {
      db.close();
    }
  }
  if (op === 'domains') {
    // Native startup owns migration and cleanup. Mutate only the requested
    // project's metadata and publish the same event as the Node server.
    const db = new DatabaseSync(database);
    try {
      db.exec(
        'PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2000; BEGIN IMMEDIATE',
      );
      const result = configure(db, (work) => work(), key, 'domains', id, body);
      db.exec('COMMIT');
      return result;
    } finally {
      db.close();
    }
  }
  const store = new Store(database, false);
  try {
    switch (op) {
      case 'task-plan':
        return await store.taskPlan(id, key, body, runCodex, signal!, ({ type, text }) => {
          if (!signal!.aborted) process.stdout.write(JSON.stringify({ type, text }) + '\n');
        });
      case 'director':
        return await store.director(id, key, body, runCodex, signal!);
      case 'report-addenda':
        return store.acceptSupplement(id, key, body);
      case 'knowledge':
        return store.knowledge(id, key, body);
      case 'task-goal':
        return store.goal(key, id, body);
      case 'domain-assist':
        return await store.domainAssist(id, key, body, runCodex, signal!);
      case 'director-setting':
        return store.directorSetting(id, key, body);
      case 'chat-images':
        return store.stageChatImages(id, body);
      case 'skill-run':
        return await store.runSkill(key, body, runCodex, signal!);
      case 'skill-export':
        return await store.exportSkill(key, body);
      case 'skill-local':
        return await store.skillLocal(body);
      case 'skill-frames':
        return store.skillFrames(body);
      case 'save':
      case 'discover':
      case 'mcp':
      case 'connect':
      case 'login':
      case 'logout':
        return await store.changeAi(
          {
            scan: scanSettingsInventory,
            connect: checkCodex,
            account: signal ? (action) => changeCodexAccount(action, signal) : undefined,
            availability: providerAvailability,
          },
          id,
          key,
          op,
          body,
        );
      case 'demo-goal':
        if (!body?.goal || body.live !== undefined || body.goal.automatic)
          reject('데모에서는 자동 보완이나 실제 업무를 시작할 수 없습니다.');
        return store.create(key, body);
      case 'create':
        return store.create(key, body);
      case 'follow':
        return store.followUp(key, id, body);
      case 'ci-repair':
        // No prompt, source, budget or authorization is accepted from the caller.
        return store.ciRepair(key, id);
      case 'choose-source':
        return await chooseSource(store.projects().find((project) => project.id === id));
      case 'check-environment':
        return inspectProjectChecks(store, id, body);
      case 'source-preview':
        return store.previewSources(id, body);
      case 'delivery':
        return store.delivery(id);
      case 'apply':
        return store.apply(key, id, body);
      case 'github-apply':
        return store.applyGitHub(key, id);
      case 'cancel':
        return store.cancel(key, id);
    }
  } finally {
    store.close();
  }
}

async function once() {
  try {
    const value =
      process.argv[2] === '--account'
        ? await readAccountCommand(process.stdin, (request, signal) =>
            dispatch(request as Request, signal),
          )
        : await dispatch((await json(process.stdin)) as Request);
    return { ok: true, value };
  } catch (error) {
    const status = error instanceof Error && 'statusCode' in error ? error.statusCode : 500;
    if (error instanceof Error && (status === 404 || status === 409 || status === 422))
      return { ok: false, status, message: error.message };
    return {
      ok: false,
      status: status === 503 ? 503 : 500,
      message: '요청 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요.',
    };
  }
}

async function live(database: string) {
  const store = new Store(database, false);
  let observer: DatabaseSync | undefined;
  try {
    observer = new DatabaseSync(database, { readOnly: true });
    observer.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000');
    // Keep this predicate in sync with the parent's wake-up check. A
    // reconciling run is never dispatched again automatically.
    const active = observer.prepare(
      "SELECT 1 FROM runs WHERE closedAt IS NULL AND status IN ('queued','running','cancelling') AND json_extract(settings,'$.live') IS NOT NULL LIMIT 1",
    );
    store.live.recover();
    await new Promise<void>((resolve) => {
      const stop = () => {
        clearInterval(timer);
        resolve();
      };
      const timer = setInterval(() => {
        try {
          if (!active.get()) return stop();
          store.live.poll(runCodex, () => {});
        } catch {
          console.error('실행 대기열을 확인하지 못했습니다.');
        }
      }, 1000);
      process.stdin.once('end', stop).once('close', stop).once('error', stop).resume();
      process.once('SIGINT', stop).once('SIGTERM', stop);
    });
  } finally {
    process.stdin.destroy();
    observer?.close();
    try {
      await store.live.stop();
    } finally {
      store.close();
    }
  }
}

if (process.argv[2] === '--live') {
  try {
    await live(process.argv[3]);
  } catch {
    console.error('실행 대기열을 시작하거나 종료하지 못했습니다.');
    process.exitCode = 1;
  }
} else {
  process.stdout.write(JSON.stringify(await once()) + '\n');
}
