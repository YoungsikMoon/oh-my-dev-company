import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify';
import { randomBytes } from 'node:crypto';
import { createReadStream, readdirSync } from 'node:fs';
import { join, extname } from 'node:path';
import type { ServerResponse } from 'node:http';
import { chooseFolder, chooseSource, inspectFolder } from './folders.ts';
import { workflow } from './projects.ts';
import { Store } from './store.ts';
import { inspectProjectChecks } from './checkEnvironment.ts';
import { withLanguage } from './responseLanguage.ts';
import { goalInput } from './taskGoal.ts';
import { productVersion } from '../../packages/contracts/product.ts';
import { scanSettingsInventory } from './inventory.ts';
import { providerAvailability } from './providerAvailability.ts';
import { changeCodexAccount, checkCodex, runCodex } from './codex.ts';
import { diagnoseCodex } from './codexDiagnostics.ts';
import type { Providers } from './aiSettings.ts';
import type { Runner } from './team.ts';
import { isTurnBudget, type LiveChoice, type Mode } from '../../packages/contracts/index.ts';

const api = '/api/v1';
type Dict = Record<string, unknown>;
const invalid = (message: string): never => {
  throw Object.assign(new Error(message), { statusCode: 422 });
};
function input(body: unknown, fields: string[]): Dict {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).some((k) => !fields.includes(k))
  )
    return invalid('요청 항목을 확인해 주세요.');
  return body as Dict;
}
function string(value: unknown, n = 200) {
  if (typeof value !== 'string' || !value.trim() || value.length > n || value.includes('\0'))
    return invalid('필수 항목 또는 글자 수를 확인해 주세요.');
  return value.trim();
}
function number(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const num = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof num !== 'number' || !Number.isSafeInteger(num) || num < min || num > max)
    return invalid('숫자 범위를 확인해 주세요.');
  return num;
}
function mode(value: unknown): Mode {
  if (value !== 'development' && value !== 'analysis') return invalid('업무 유형을 선택해 주세요.');
  return value;
}
function key(req: FastifyRequest) {
  const value = string(req.headers['idempotency-key'], 128);
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(value)) return invalid('요청 번호가 올바르지 않습니다.');
  return value;
}
function id(req: FastifyRequest) {
  return string((req.params as Dict).id);
}
function optional(v: unknown) {
  return v === undefined ? undefined : string(v);
}

function scope(q: Dict) {
  return {
    projectId: optional(q.projectId),
    domainId: optional(q.domainId),
    boardId: optional(q.boardId),
  };
}
function liveChoice(value: unknown): LiveChoice {
  const { version, projectVersion, turns, auto, applyLocal, sourceStamp, excluded, framesId } =
    input(value, [
      'auto',
      'applyLocal',
      'version',
      'projectVersion',
      'turns',
      'sourceStamp',
      'framesId',
      'excluded',
    ]);
  if (applyLocal !== undefined && (applyLocal !== true || auto !== true))
    return invalid('원본 반영 설정을 확인해 주세요.');
  if (auto !== undefined && auto !== true) return invalid('업무 배정 방식을 확인해 주세요.');
  if (
    framesId !== undefined &&
    (typeof framesId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(framesId))
  )
    return invalid('첨부 장면을 다시 선택하세요.');
  if (!isTurnBudget(turns, auto === true)) return invalid('업무 실행 한도를 확인해 주세요.');
  if (
    sourceStamp !== undefined &&
    (typeof sourceStamp !== 'string' || !/^[a-f0-9]{64}$/.test(sourceStamp))
  )
    return invalid('자료 확인 정보가 올바르지 않습니다.');
  if (excluded !== undefined && !Array.isArray(excluded))
    return invalid('제외할 자료를 확인하세요.');
  return {
    version: number(version, 1),
    ...(projectVersion !== undefined && { projectVersion: number(projectVersion, 1) }),
    turns,
    ...(auto === true && { auto: true as const }),
    ...(applyLocal === true && { applyLocal: true as const }),
    ...(sourceStamp && { sourceStamp }),
    ...(framesId && { framesId }),
    ...(excluded && { excluded }),
  };
}
function policy(b: Dict) {
  return {
    ...(b.live !== undefined && { live: liveChoice(b.live) }),
    workflow: b.workflow === undefined ? undefined : workflow(b.workflow),
    criteria:
      b.criteria === '' ? '' : b.criteria === undefined ? undefined : string(b.criteria, 1000),
    restrictions:
      b.restrictions === ''
        ? ''
        : b.restrictions === undefined
          ? undefined
          : string(b.restrictions, 1000),
  };
}
interface Options {
  demo?: boolean;
  database: string;
  runner?: Runner;
  inventoryHome?: string;
  providers?: Providers;
  seed?: boolean;
  interval?: number;
  dist?: string;
}

export function createOffice(opts: Options) {
  const demo = opts.demo === true;
  const store = new Store(opts.database, demo && opts.seed !== false ? 'session' : !!opts.seed);
  let accountRequest: AbortController | undefined;
  let activeChat: Promise<unknown> | undefined;
  let changingSettings = 0;
  function accountBusy() {
    throw Object.assign(
      new Error('계정 설정이나 스킬 실행이 진행 중입니다. 잠시 후 다시 시도하세요.'),
      {
        statusCode: 409,
      },
    );
  }
  function requireMode(b: Dict) {
    if (accountRequest) accountBusy();
    if (demo && b.live !== undefined) invalid('테스트에서는 Codex를 호출할 수 없습니다.');
    if (!demo && !b.live) invalid('Codex 연결과 프로젝트 실행 범위를 확인해 주세요.');
  }
  const app = Fastify({ logger: false, bodyLimit: 32768, requestTimeout: 15000 });
  const streams = new Map<ServerResponse, number>();
  const session = randomBytes(32).toString('hex');
  const cookie = (port: number) => 'office_' + port + '=' + session;
  app.addHook('onRequest', async (req, reply) => {
    const port = req.raw.socket.localPort!;
    const host = '127.0.0.1:' + port;
    const origin = req.headers.origin;
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'no-store')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
      );
    if (
      req.headers.host !== host ||
      (origin !== undefined && origin !== 'http://' + host) ||
      (req.headers['sec-fetch-site'] &&
        !['none', 'same-origin'].includes(req.headers['sec-fetch-site']!))
    ) {
      return reply.code(403).send({ message: '이 PC에서 실행한 대표실 주소로 접속해 주세요.' });
    }
    if (!req.url.startsWith(api + '/')) return;
    const path = req.url.split('?')[0];
    if (path !== api + '/events' && req.headers['x-office-client'] !== 'board') {
      return reply.code(403).send({ message: '대표실에서 다시 시도해 주세요.' });
    }
    if (path !== api + '/session' && !req.headers.cookie?.split(/;\s*/).includes(cookie(port))) {
      return reply.code(401).send({ message: '연결이 만료됐습니다. 대표실에 다시 연결해 주세요.' });
    }
  });
  app.addHook('preHandler', (req, _reply, done) => {
    withLanguage(req.headers['x-omdc-language'], req.headers['x-omdc-ai-language'], done);
  });
  app.setErrorHandler((error: Error & { statusCode?: number }, _req, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) console.error('대표실 요청 처리 오류', error.name);
    const message = [404, 409, 422].includes(status)
      ? error.message
      : status >= 500
        ? '요청 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요.'
        : '요청 형식을 확인해 주세요.';
    return reply.code(status).send({ message });
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ message: '대상을 찾을 수 없습니다.' }),
  );
  app.get(api + '/session', async (req, reply) => {
    const probe = req.headers['x-omdc-language-probe'];
    if (probe !== undefined) {
      if (probe !== '1' || req.url !== api + '/session') return reply.code(400).send({});
      return { legacyProfile: !demo && store.legacyProfile };
    }
    if (demo) store.startDemo();
    reply.header(
      'Set-Cookie',
      cookie(req.raw.socket.localPort!) + '; HttpOnly; SameSite=Strict; Path=/api/v1',
    );
    return {
      cursor: store.cursor(),
      version: productVersion,
      demo,
      liveDevelopment: !demo,
      synthetic: demo,
      readOnlyCodex: true,
    };
  });
  app.get(api + '/projects', async () => store.projects());
  app.post(api + '/folders/inspect', async (req) => {
    const b = input(req.body, ['path']);
    return inspectFolder(string(b.path, 1024));
  });
  app.post(api + '/folders/choose', async (req) => {
    input(req.body, []);
    return { path: await chooseFolder() };
  });
  app.post(api + '/projects', async (req, reply) => {
    const result = store.configure(key(req), 'create', undefined, req.body);
    reply.code(201);
    return result;
  });
  for (const action of ['settings', 'boards', 'order', 'members'] as const) {
    app.post(api + '/projects/:id/' + action, async (req) =>
      store.configure(key(req), action, id(req), req.body),
    );
  }
  app.post(api + '/projects/:id/domains', { bodyLimit: 256 * 1024 }, async (req) =>
    store.configure(key(req), 'domains', id(req), req.body),
  );
  function notifyDeleted(kind: 'project' | 'post', deletedId: string) {
    const notice = 'event: ' + kind + '.deleted\ndata: ' + JSON.stringify(deletedId) + '\n\n';
    for (const out of streams.keys()) {
      if (!out.destroyed && !out.writableEnded) out.write(notice);
    }
  }
  app.post(api + '/projects/:id/delete', async (req) => {
    const result = store.configure(key(req), 'delete', id(req), req.body);
    notifyDeleted('project', result.projectId);
    return result;
  });
  app.post(api + '/posts/:id/delete', async (req) => {
    if (accountRequest) accountBusy();
    const result = store.deletePost(key(req), id(req), req.body);
    notifyDeleted('post', result.postId);
    return result;
  });
  app.post(api + '/projects/:id/choose-source', async (req) => {
    if (demo) invalid('실제 업무에서만 문서를 선택할 수 있습니다.');
    key(req);
    input(req.body, []);
    const projectId = id(req);
    return chooseSource(store.projects().find((project) => project.id === projectId));
  });
  app.post(api + '/projects/:id/drafts', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return store.drafts(id(req), key(req), req.body);
  });
  app.post(api + '/projects/:id/knowledge', async (req) => {
    if (demo && (req.body as { op?: string })?.op === 'refresh')
      invalid('실제 프로젝트에서만 소스를 분석할 수 있습니다.');
    return store.knowledge(id(req), key(req), req.body);
  });
  app.post(api + '/projects/:id/check-environment', async (req) => {
    if (demo) invalid('실제 프로젝트에서만 검사 환경을 확인할 수 있습니다.');
    key(req);
    return inspectProjectChecks(store, id(req), req.body);
  });
  app.post(api + '/projects/:id/source-preview', async (req) => {
    if (demo) invalid('실제 업무에서만 자동 탐색할 수 있습니다.');
    key(req);
    return store.previewSources(id(req), req.body);
  });
  app.get(api + '/ai', async () => store.globalAi());
  app.get(api + '/ai/diagnostics', async (req) => {
    input(req.query, []);
    return demo ? { state: 'demo' } : diagnoseCodex();
  });
  app.get(api + '/projects/:id/ai', async (req) => store.ai(id(req)));
  const providers = opts.providers ?? {
    scan: scanSettingsInventory,
    connect: checkCodex,
    availability: providerAvailability,
  };
  let connecting = false;
  app.post(api + '/projects/:id/director-setting', async (req) => {
    if (demo) invalid('예시 모드에서는 기술이사 대화를 설정할 수 없습니다.');
    if (accountRequest || changingSettings) accountBusy();
    const result = store.directorSetting(id(req), key(req), req.body);
    const notice = 'event: ai.changed\ndata: ' + result.version + '\n\n';
    for (const out of streams.keys()) if (!out.destroyed && !out.writableEnded) out.write(notice);
    return result;
  });
  const askDirector = async (
    req: FastifyRequest,
    reply: FastifyReply,
    action: 'domainAssist' | 'director' | 'taskPlan',
  ) => {
    if (demo) invalid('예시 모드에서는 실제 기술이사 대화를 사용할 수 없습니다.');
    if (action === 'taskPlan') input(req.query, []);
    if (accountRequest || changingSettings) accountBusy();
    const target = id(req);
    const requestKey = key(req);
    const controller = new AbortController();
    accountRequest = controller;
    const durable = action === 'director' && (req.body as Dict | undefined)?.durable === true;
    const stop = () => controller.abort();
    if (!durable) {
      reply.raw.once('close', stop);
      if (reply.raw.destroyed) stop();
    }
    try {
      if (action === 'taskPlan') {
        // Planning is private to this request. Only public progress and the final
        // result go to this window, never to the persistent office event stream.
        reply.hijack();
        const out = reply.raw;
        if (controller.signal.aborted) return;
        out.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
          'X-Accel-Buffering': 'no',
        });
        out.flushHeaders();
        const write = (frame: object) => {
          if (!controller.signal.aborted && !out.destroyed && !out.writableEnded)
            out.write(JSON.stringify(frame) + '\n');
        };
        try {
          const value = await store.taskPlan(
            target,
            requestKey,
            req.body,
            opts.runner ?? runCodex,
            controller.signal,
            ({ type, text }) => write({ type, text }),
          );
          write({ type: 'result', value });
        } catch (error) {
          const message =
            error instanceof Error &&
            'statusCode' in error &&
            (error.statusCode === 404 || error.statusCode === 409 || error.statusCode === 422)
              ? error.message
              : '기술이사와의 대화를 완료하지 못했습니다. 다시 시도해 주세요.';
          write({ type: 'error', message });
        } finally {
          if (!out.destroyed && !out.writableEnded) out.end();
        }
        return;
      }
      const result = store[action](
        target,
        requestKey,
        req.body,
        opts.runner ?? runCodex,
        controller.signal,
      );
      if (durable) {
        activeChat = result;
        notify();
      }
      return await result;
    } finally {
      if (durable) {
        activeChat = undefined;
        notify();
      }
      reply.raw.off('close', stop);
      accountRequest = undefined;
    }
  };
  app.post(api + '/projects/:id/task-plan', { bodyLimit: 3 * 1024 * 1024 }, (req, reply) =>
    askDirector(req, reply, 'taskPlan'),
  );
  app.post(api + '/projects/:id/domain-assist', (req, reply) =>
    askDirector(req, reply, 'domainAssist'),
  );
  app.post(api + '/posts/:id/director', { bodyLimit: 3 * 1024 * 1024 }, (req, reply) =>
    askDirector(req, reply, 'director'),
  );
  app.post(api + '/posts/:id/director-cancel', async (req) => {
    const body = input(req.body, ['commentId', 'requestKey']);
    return store.cancelDirector(
      id(req),
      key(req),
      string(body.commentId),
      string(body.requestKey, 128),
    );
  });
  app.post(api + '/posts/:id/report-addenda', async (req) =>
    store.acceptSupplement(id(req), key(req), req.body),
  );
  app.post(api + '/ai/skill-run', { bodyLimit: 3 * 1024 * 1024 }, async (req, reply) => {
    if (demo) invalid('실제 업무에서만 스킬을 실행할 수 있습니다.');
    if (accountRequest || changingSettings) accountBusy();
    const controller = new AbortController();
    accountRequest = controller;
    const stop = () => controller.abort();
    reply.raw.once('close', stop);
    if (reply.raw.destroyed) stop();
    try {
      return await store.runSkill(
        key(req),
        req.body,
        opts.runner ?? runCodex,
        controller.signal,
        opts.inventoryHome,
      );
    } finally {
      reply.raw.off('close', stop);
      accountRequest = undefined;
    }
  });
  app.post(api + '/ai/skill-export', { bodyLimit: 256 * 1024 }, async (req) => {
    if (demo) invalid('실제 업무에서만 결과를 저장할 수 있습니다.');
    return store.exportSkill(key(req), req.body);
  });
  app.post(api + '/ai/skill-frames', { bodyLimit: 3 * 1024 * 1024 }, async (req) => {
    if (demo) invalid('실제 업무에만 장면을 첨부할 수 있습니다.');
    key(req);
    return store.skillFrames(req.body);
  });
  app.post(api + '/ai/skill-local', { bodyLimit: 256 * 1024 }, async (req) => {
    if (demo) invalid('실제 업무에서만 도구를 사용할 수 있습니다.');
    key(req);
    return store.skillLocal(req.body);
  });
  for (const global of [true, false]) {
    for (const action of ['save', 'discover', 'connect', 'mcp', 'login', 'logout'] as const) {
      if (!global && action !== 'save' && action !== 'discover') continue;
      const route =
        api + (global ? '/ai' : '/projects/:id/ai') + (action === 'save' ? '' : '/' + action);
      app.post(route, { bodyLimit: 256 * 1024 }, async (req, reply) => {
        const project = global ? '' : id(req);
        const k = key(req);
        if (demo && action !== 'save') invalid('테스트 모드에서는 실제 연결을 확인하지 않습니다.');
        const account =
          action === 'login' || action === 'logout' ? new AbortController() : undefined;
        if (accountRequest || (account && changingSettings)) accountBusy();
        if (action === 'connect' && connecting)
          throw Object.assign(new Error('연결 확인이 진행 중입니다.'), { statusCode: 409 });
        if (action === 'connect') connecting = true;
        const stop = () => account?.abort();
        if (account) {
          accountRequest = account;
          reply.raw.once('close', stop);
          if (reply.raw.destroyed) stop();
        }
        changingSettings++;
        try {
          const bound: Providers =
            account && !opts.providers
              ? { ...providers, account: (op) => changeCodexAccount(op, account.signal) }
              : providers;
          const result = await store.changeAi(bound, project, k, action, req.body);
          if (global) {
            const notice = 'event: ai.changed\ndata: ' + result.version + '\n\n';
            for (const out of streams.keys()) {
              if (!out.destroyed && !out.writableEnded) out.write(notice);
            }
          }
          return result;
        } finally {
          changingSettings--;
          if (account) {
            accountRequest = undefined;
            reply.raw.off('close', stop);
          }
          if (action === 'connect') connecting = false;
        }
      });
    }
  }
  app.addHook('preClose', async () => {
    accountRequest?.abort();
  });
  app.get(api + '/owner/quality', async (req) => {
    const q = input(req.query, ['projectId']);
    return store.ownerQuality(optional(q.projectId));
  });
  app.get(api + '/owner', async (req) => {
    const q = input(req.query, ['section', 'projectId', 'offset', 'limit']);
    return store.owner({
      section: optional(q.section),
      projectId: optional(q.projectId),
      offset: number(q.offset ?? 0),
      limit: number(q.limit ?? 12, 1, 100),
    });
  });
  app.get(api + '/posts', async (req) => {
    const q = input(req.query, [
      'projectId',
      'domainId',
      'boardId',
      'status',
      'assignee',
      'sort',
      'q',
      'offset',
      'limit',
    ]);
    return store.list({
      ...scope(q),
      status: optional(q.status),
      assignee: optional(q.assignee),
      sort: optional(q.sort),
      q: optional(q.q),
      offset: number(q.offset ?? 0),
      limit: number(q.limit ?? 30, 1, 100),
    });
  });
  app.get(api + '/posts/:id', async (req) =>
    store.detail(id(req), scope(input(req.query, ['projectId', 'domainId', 'boardId']))),
  );
  app.get(api + '/runs/:id', async (req) => {
    const q = input(req.query, ['at', 'projectId', 'domainId', 'boardId', 'postId']);
    return store.run(id(req), q.at == null ? undefined : number(q.at, 1), {
      ...scope(q),
      postId: optional(q.postId),
    });
  });
  app.get(api + '/runs/:id/events', async (req) => {
    const q = input(req.query, ['after', 'projectId', 'domainId', 'boardId', 'postId']);
    const after = number(q.after ?? 0);
    const run = store.run(id(req), undefined, { ...scope(q), postId: optional(q.postId) });
    return { seq: run.seq, events: run.events.filter((e) => e.seq > after) };
  });
  app.get(api + '/runs/:id/browser-evidence', async (req, reply) => {
    if (demo)
      return reply.code(403).send({ message: '예시 업무에서는 검사 기록을 열 수 없습니다.' });
    const q = input(req.query, ['summary']);
    if (q.summary !== undefined && q.summary !== '1') invalid('검사 기록 요청 형식을 확인하세요.');
    return store.browserEvidence(id(req), q.summary === '1');
  });
  app.get(api + '/runs/:id/source', async (req, reply) => {
    if (demo) return reply.code(403).send({ message: '예시 업무에서는 원본을 열 수 없습니다.' });
    const q = input(req.query, ['path', 'line']);
    return store.runSource(id(req), {
      path: q.path,
      line: q.line === undefined ? undefined : number(q.line, 1),
    });
  });
  // A complete report may exceed the normal JSON limit in UTF-8. No live
  // options are accepted on this route, regardless of the office mode.
  app.post(api + '/external-posts', { bodyLimit: 128 * 1024 }, async (req, reply) => {
    const result = store.recordExternal(key(req), req.body);
    reply.code(201);
    return result;
  });
  app.post(api + '/posts', async (req, reply) => {
    const b = input(req.body, [
      'projectId',
      'boardId',
      'workflow',
      'criteria',
      'restrictions',
      'live',
      'goal',
      'title',
      'instruction',
      'mode',
    ]);
    requireMode(b);
    const result = store.create(key(req), {
      ...(b.goal !== undefined && { goal: goalInput(b.goal) }),
      projectId: string(b.projectId),
      boardId: optional(b.boardId),
      ...policy(b),
      title: string(b.title, 90),
      instruction: string(b.instruction, 3000),
      mode: mode(b.mode),
    });
    reply.code(201);
    return result;
  });
  app.post(api + '/posts/:id/chat-images', { bodyLimit: 3 * 1024 * 1024 }, async (req) => {
    key(req);
    return store.stageChatImages(id(req), req.body);
  });
  app.get(api + '/posts/:id/comments/:comment/images', async (req) =>
    store.commentImages(id(req), string((req.params as Dict).comment)),
  );
  app.get(api + '/posts/:id/comments/:comment/files', async (req) => ({
    files: store.commentFiles(id(req), string((req.params as Dict).comment)),
  }));
  app.post(api + '/posts/:id/comments', async (req, reply) => {
    const b = input(req.body, ['body', 'parentId', 'chatImagesId']);
    const result = store.comment(
      key(req),
      id(req),
      string(b.body, 2000),
      optional(b.parentId),
      optional(b.chatImagesId),
    );
    reply.code(201);
    return result;
  });
  app.post(api + '/posts/:id/follow-ups', async (req, reply) => {
    const b = input(req.body, [
      'reportId',
      'workflow',
      'criteria',
      'restrictions',
      'live',
      'expectedVersion',
      'expectedRound',
      'expectedLastCommentId',
      'chatImagesId',
      'goalConsent',
      'instruction',
      'mode',
    ]);
    requireMode(b);
    const result = store.followUp(key(req), id(req), {
      ...(b.goalConsent !== undefined && { goalConsent: string(b.goalConsent, 200) }),
      reportId: string(b.reportId),
      ...policy(b),
      expectedVersion: number(b.expectedVersion),
      expectedRound: number(b.expectedRound, 1),
      ...(b.chatImagesId !== undefined && { chatImagesId: string(b.chatImagesId) }),
      ...(b.expectedLastCommentId !== undefined && {
        expectedLastCommentId: string(b.expectedLastCommentId, 200),
      }),
      instruction: string(b.instruction, 3000),
      mode: mode(b.mode),
    });
    reply.code(201);
    return result;
  });
  app.post(api + '/reports/:id/read', async (req) => {
    input(req.body, []);
    return store.read(key(req), id(req));
  });
  app.post(api + '/posts/:id/goal', async (req) => store.goal(key(req), id(req), req.body));
  app.post(api + '/posts/:id/completion', async (req) => {
    const b = input(req.body, [
      'runId',
      'reportId',
      'expectedVersion',
      'expectedRevision',
      'completed',
    ]);
    if (
      typeof b.expectedVersion !== 'number' ||
      typeof b.expectedRevision !== 'number' ||
      typeof b.completed !== 'boolean'
    )
      return invalid('업무 완료 요청을 확인해 주세요.');
    const runId = string(b.runId);
    const reportId = string(b.reportId);
    if (runId !== b.runId || reportId !== b.reportId)
      return invalid('업무 회차와 최종 보고를 확인해 주세요.');
    return store.completion(key(req), id(req), {
      runId,
      reportId,
      expectedVersion: number(b.expectedVersion, 1),
      expectedRevision: number(b.expectedRevision, 0, Number.MAX_SAFE_INTEGER - 1),
      completed: b.completed,
    });
  });
  if (!demo) {
    app.get(api + '/runs/:id/delivery', async (req) => store.delivery(id(req)));
    app.post(api + '/runs/:id/apply', async (req) => store.apply(key(req), id(req), req.body));
  }
  app.post(api + '/runs/:id/cancel', async (req) => {
    input(req.body, []);
    return store.cancel(key(req), id(req));
  });

  // The browser only receives durable change identifiers. No write depends on an open tab.
  function flush(out: ServerResponse, after: number) {
    if (out.destroyed || out.writableEnded || out.writableNeedDrain) return;
    for (const change of store.changes(after)) {
      streams.set(out, change.id);
      if (!out.write('id: ' + change.id + '\ndata: ' + JSON.stringify(change) + '\n\n')) break;
    }
  }
  function notify() {
    if (!streams.size) return;
    const last = store.cursor();
    for (const [out, after] of streams) if (last > after) flush(out, after);
  }
  app.addHook('onResponse', async (req, reply) => {
    if (req.method === 'POST' && reply.statusCode < 300) notify();
  });
  app.get(api + '/events', async (req, reply) => {
    const after = number(req.headers['last-event-id'] ?? (req.query as Dict).after ?? 0);
    const cursor = store.cursor();
    reply.hijack();
    const out = reply.raw;
    out.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    out.write('retry: 1500\n\n');
    out.on('close', () => {
      streams.delete(out);
    });
    if (after > cursor) {
      out.write('event: reset\ndata: {}\n\n');
      out.end();
      return;
    }
    streams.set(out, after);
    flush(out, after);
  });
  const interval = opts.interval ?? 1300;
  const poll = () => store.live.poll(opts.runner ?? runCodex, notify, opts.inventoryHome);
  app.addHook('onListen', async () => {
    store.recoverDirector();
    store.live.recover();
  });
  const ticker =
    interval > 0
      ? setInterval(() => {
          try {
            if (demo) store.tick();
            else poll();
            notify();
          } catch (err) {
            console.error('업무 실행 진행 실패', err instanceof Error ? err.name : '오류');
          }
        }, interval)
      : null;
  const heart = setInterval(() => {
    for (const out of streams.keys()) if (!out.writableNeedDrain) out.write(': ping\n\n');
    notify();
  }, 12000);
  app.addHook('preClose', async () => {
    clearInterval(heart);
    if (ticker) clearInterval(ticker);
    if (activeChat) {
      accountRequest?.abort();
      await Promise.allSettled([activeChat]);
    }
    await store.live.stop();
    for (const out of streams.keys()) out.end();
    streams.clear();
  });
  app.addHook('onClose', async () => store.close());

  if (opts.dist) {
    const dist = opts.dist;
    const mime: Record<string, string> = {
      '.js': 'text/javascript',
      '.css': 'text/css',
      '.svg': 'image/svg+xml',
      '.woff2': 'font/woff2',
    };
    // Only expose the known Vite outputs, never project or database paths.
    for (const asset of readdirSync(join(dist, 'assets'), { withFileTypes: true })) {
      const type = mime[extname(asset.name)];
      if (asset.isFile() && type)
        app.get('/assets/' + asset.name, (_req, reply) =>
          reply.type(type).send(createReadStream(join(dist, 'assets', asset.name))),
        );
    }
    for (const page of ['/', '/board', '/runs/:id']) {
      app.get(page, (_req, reply) =>
        reply.type('text/html; charset=utf-8').send(createReadStream(join(dist, 'index.html'))),
      );
    }
  }
  return { app, store, poll };
}
