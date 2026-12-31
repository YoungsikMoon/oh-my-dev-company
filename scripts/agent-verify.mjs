// npm.cmd run qa -- scripts/agent-verify.mjs [--release]
// No desktop credential or live profile. All clients use a random demo listener.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { productVersion } from '../packages/contracts/product.ts';
import { root, suffix, target } from './native-tools.mjs';

const qa = process.env.OMDC_QA_DIR;
assert(
  qa &&
    qa.startsWith(join(root, '.runtime/qa-')) &&
    realpathSync.native(process.cwd()) === join(qa, 'project'),
  'Run via npm.cmd run qa -- scripts/agent-verify.mjs',
);
const release = process.argv.includes('--release');
const dir = join(target, release ? 'release' : 'debug');
// Validate the staged CLI before replacing a potentially active MCP executable.
const cliDir = release ? join(root, '.runtime/portable-target/release') : dir;
const cliExe = join(cliDir, 'omdc-cli' + suffix);
const serverExe = join(dir, 'oh-my-dev-company' + suffix);
const key = () => randomBytes(32).toString('hex');
const env = { ...process.env, OMDC_AGENT_TOKEN: key() };
delete env.OMDC_AGENT_PORT;
const project = 'p-demo';
const selected = ['--project', project];
const text = '주문 복사 시 문항을 유지하고 참여 정보가 제외되는지 검토해주세요.';
const measurements = [];
const elapsed = (from) => Math.round((performance.now() - from) * 10) / 10;
function timed(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Timed out waiting for a demo subprocess')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
function launch(file, args) {
  const child = spawn(file, args, { env, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const ended = new Promise((resolve) => child.once('close', resolve));
  let error;
  child.once('error', (e) => {
    error = e;
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return {
    input: child.stdin,
    async next() {
      const line = await timed(lines.next(), 20000);
      if (error) throw error;
      assert(!line.done, 'Unexpected end of stdout');
      assert(!line.value.includes(env.OMDC_AGENT_TOKEN), 'Demo credential leaked');
      return line.value;
    },
    async close() {
      child.stdin.end();
      const force = setTimeout(() => child.kill(), 6500);
      try {
        assert.equal(await ended, 0, 'Expected graceful exit on EOF');
      } finally {
        clearTimeout(force);
      }
    },
  };
}
function cli(args, { input, fail, token = env.OMDC_AGENT_TOKEN, metric } = {}) {
  assert(env.OMDC_AGENT_PORT && env.OMDC_AGENT_PORT !== '3426');
  const start = performance.now();
  const result = spawnSync(cliExe, [...args, '--json'], {
    input,
    env: { ...env, OMDC_AGENT_TOKEN: token },
    windowsHide: true,
    timeout: 45000,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  assert(
    !result.stdout.includes(token) && !result.stderr.includes(token),
    'Unexpected credential in client output',
  );
  const answer = JSON.parse(result.stdout);
  assert.equal(
    result.status === 0,
    !fail,
    args.slice(0, 2).join(' ') + ' ' + (answer.error?.message ?? ''),
  );
  assert.equal(answer.ok, !fail);
  if (fail) assert.equal(answer.error.code, fail);
  if (metric)
    measurements.push({ metric, bytes: Buffer.byteLength(result.stdout), ms: elapsed(start) });
  return answer.data;
}

function mcp(client) {
  let serial = 0;
  function send(method, params, notify = false) {
    const id = notify ? undefined : ++serial;
    client.input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    return id;
  }
  async function call(method, params, metric) {
    const start = performance.now();
    const id = send(method, params);
    const line = await client.next();
    const reply = JSON.parse(line);
    assert.equal(reply.id, id);
    assert.equal(reply.jsonrpc, '2.0');
    assert(!reply.error, JSON.stringify(reply.error));
    if (metric)
      measurements.push({ metric, bytes: Buffer.byteLength(line + '\n'), ms: elapsed(start) });
    return reply.result;
  }
  async function tool(name, args, metric) {
    const result = await call('tools/call', { name, arguments: args }, metric);
    const data = JSON.parse(result.content[0].text);
    assert.deepEqual(result.structuredContent, data);
    assert.equal(result.isError, !data.ok);
    assert(data.ok, data.error?.message);
    return data.data;
  }
  async function init() {
    const response = await call('initialize', {
      protocolVersion: '2025-11-25',
      clientInfo: { name: 'omdc-qa', version: productVersion },
      capabilities: {},
    });
    assert.equal(response.serverInfo.version, productVersion);
    assert(response.capabilities.tools);
    send('notifications/initialized', {}, true);
    const { tools } = await call('tools/list', {}, 'MCP tools/list (once)');
    assert(tools.some((t) => t.name === 'omdc_task_read' && t.annotations.readOnlyHint));
    assert(tools.some((t) => t.name === 'omdc_task_write' && !t.annotations.readOnlyHint));
    assert(tools.every((t) => t.inputSchema.additionalProperties === false));
  }
  return { init, send, call, tool };
}

async function verify(origin, api) {
  const headers = { Origin: origin, 'X-Office-Client': 'board' };
  const get = async (path) => {
    const response = await fetch(origin + '/api/v1' + path, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, 200, path);
    return response;
  };
  const session = await get('/session');
  assert.equal((await session.json()).demo, true);
  headers.cookie = session.headers.get('set-cookie').split(';')[0];
  // Only the test's isolated demo owner can authorize lifecycle changes.
  // The CLI and MCP processes never receive this cookie.
  async function owner(task, action, data) {
    const response = await fetch(
      origin + '/api/v1/posts/' + encodeURIComponent(task) + '/' + action,
      {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Idempotency-Key': randomUUID(),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify(data),
      },
    );
    assert.equal(response.status, 200, action + ' ' + (await response.text()));
  }
  assert.equal(cli(['version']).cli, productVersion);
  const overview = cli(['status'], { metric: 'CLI status' });
  assert.equal(overview.demo, true);
  const projectCounts = cli(['status', ...selected, '--fields', 'projectId,counts'], {
    metric: 'CLI project counts',
  });
  assert.deepEqual(projectCounts, { projectId: project, counts: overview.counts });
  cli(['status', '--project', 'p-tools'], { fail: 'not_found' });
  cli(['project', 'list', '--project', 'p-tools'], { fail: 'not_found' });
  cli(['project', 'list'], { token: key(), fail: 'not_connected' });
  assert.deepEqual(
    cli(['project', 'list']).items.map((item) => item.id),
    [project],
  );
  cli(['project', 'show', 'inaccessible'], { fail: 'not_found' });
  const tree = cli(['project', 'tree', project], { metric: 'CLI project tree' });
  assert(tree.items.length);
  const initial = cli(['task', 'list', ...selected], { metric: 'CLI task list' }).total;
  assert.equal(cli(['task', 'submit', ...selected, '--dry-run', '--text', text]).executed, false);
  const draft = randomUUID();
  assert(
    cli(['task', 'draft', ...selected, '--stdin', '--request-id', draft, '--confirm'], {
      input: text,
    }).draft,
  );
  assert.equal(cli(['task', 'list', ...selected]).total, initial);
  await api.init();
  assert.deepEqual(await api.tool('omdc_status', {}, 'MCP status'), overview);
  assert.deepEqual(
    await api.tool(
      'omdc_status',
      { project, fields: ['projectId', 'counts'] },
      'MCP project counts',
    ),
    projectCounts,
  );
  const denied = await api.call('tools/call', {
    name: 'omdc_status',
    arguments: { project: 'p-tools', fields: ['counts'] },
  });
  assert.equal(denied.isError, true);
  assert.equal(denied.structuredContent.error.code, 'not_found');
  assert.deepEqual(
    await api.tool('omdc_workspace', { action: 'project.tree', project }, 'MCP project tree'),
    tree,
  );
  assert.equal((await api.tool('omdc_task_list', { project }, 'MCP task list')).total, initial);
  const capabilities = cli(['capabilities']);
  assert(capabilities.contextReads.includes('task.usage') && capabilities.taskQuery);
  for (const method of ['knowledge', 'sources']) {
    const action = 'project.' + method;
    const query = '설문';
    const cliResult = cli(['project', method, project, '--query', query, '--limit', '2'], {
      metric: 'CLI ' + action,
    });
    const toolResult = await api.tool(
      'omdc_workspace',
      { project, action, query, limit: 2 },
      'MCP ' + action,
    );
    assert.deepEqual(toolResult, cliResult);
    assert.equal(cliResult.projectId, project);
    cli(['project', method, 'inaccessible', '--query', query], { fail: 'not_found' });
  }
  const id = randomUUID();
  const create = ['task', 'submit', ...selected, '--draft', draft, '--request-id', id, '--confirm'];
  const submitted = cli(create, { metric: 'CLI submit draft' });
  assert(submitted.postId && submitted.runId);
  const task = submitted.postId;
  const retry = await api.tool(
    'omdc_task_write',
    {
      action: 'submit',
      project,
      draft,
      requestId: id,
      confirm: true,
    },
    'MCP repeat submit (replay)',
  );
  assert.equal(retry.postId, task);
  assert.equal(retry.runId, submitted.runId);
  cli(['task', 'submit', ...selected, '--text', '다른 지시', '--request-id', id, '--confirm'], {
    fail: 'conflict',
  });
  assert.equal(cli(['task', 'list', ...selected]).total, initial + 1);
  const waiting = api.send('tools/call', {
    name: 'omdc_task_wait',
    arguments: { task, project, until: 'done', timeout: 15 },
  });
  api.send('notifications/cancelled', { requestId: waiting }, true);
  await api.call('ping', {});
  const scope = [task, ...selected];
  const status = cli(['task', 'wait', ...scope, '--until', 'review_pending', '--timeout', '35'], {
    metric: 'CLI wait for review',
  });
  assert.equal(status.matched, true);
  assert.equal(status.state.status, 'review_pending');
  const stopped = await api.tool(
    'omdc_task_wait',
    { project, task, until: 'done', timeout: 5 },
    'MCP wait for review',
  );
  assert.equal(stopped.matched, false);
  assert.equal(stopped.terminal, true);
  assert.equal(stopped.state.status, 'review_pending');
  const stateKeys = ['status', 'round', 'revision', 'qa', 'nextAction'];
  const slim = cli(
    [
      'task',
      'wait',
      ...scope,
      '--until',
      'review_pending',
      '--fields',
      stateKeys.join(','),
      '--max-bytes',
      '256',
    ],
    { metric: 'CLI wait --fields' },
  );
  assert.deepEqual(slim, {
    ...status,
    state: Object.fromEntries(stateKeys.map((k) => [k, status.state[k]])),
  });
  assert.deepEqual(
    await api.tool(
      'omdc_task_wait',
      { project, task, until: 'done', timeout: 5, fields: stateKeys, maxBytes: 256 },
      'MCP wait fields',
    ),
    { ...stopped, state: slim.state },
  );
  cli(['task', 'wait', ...scope, '--since-revision', String(slim.state.revision + 1)], {
    fail: 'conflict',
  });
  const start = performance.now();
  const body = await (await get('/posts/' + encodeURIComponent(task))).text();
  measurements.push({
    metric: 'HTTP full post',
    bytes: Buffer.byteLength(body),
    ms: elapsed(start),
  });
  const post = JSON.parse(body);
  assert.equal(post.id, task);
  const show = cli(['task', 'show', ...scope], { metric: 'CLI show' });
  const brief = cli(['task', 'brief', ...scope], { metric: 'CLI brief' });
  const fields = ['id', 'status', 'round', 'revision', 'qa'];
  const reduced = cli(['task', 'brief', ...scope, '--fields', fields.join(',')], {
    metric: 'CLI brief --fields',
  });
  assert.equal(brief.originalModified, false);
  assert.equal(brief.status, 'review_pending');
  assert.equal(brief.id, post.id);
  assert.equal(brief.postVersion, post.version);
  assert.equal(brief.runId, submitted.runId);
  assert.equal(cli(['task', 'brief', ...selected, '--number', String(brief.number)]).id, task);
  assert.equal(
    cli(['task', 'list', ...selected, '--status', 'review_pending', '--limit', '1']).items[0].id,
    task,
  );
  cli(['task', 'events', ...scope, '--after', String(brief.seq + 1)], { fail: 'conflict' });
  cli(['task', 'brief', ...scope, '--max-bytes', '256'], { fail: 'response_limit' });
  cli(['task', 'diff', ...scope, '--file', 'sample.ts'], { fail: 'forbidden' });
  cli(['task', 'delete', ...scope], { fail: 'invalid_arguments' });
  cli(['task', 'submit', ...selected, '--text', text], { fail: 'invalid_arguments' });
  assert.deepEqual(reduced, Object.fromEntries(fields.map((k) => [k, show[k]])));
  assert.deepEqual(
    await api.tool(
      'omdc_task_read',
      { project, task, action: 'brief', fields },
      'MCP brief fields',
    ),
    reduced,
  );
  const report = cli(['task', 'report', ...scope, '--round', String(brief.round)], {
    metric: 'CLI report',
  });
  assert(report.items[0].body);
  assert.deepEqual(
    await api.tool(
      'omdc_task_read',
      { project, task, action: 'report', round: brief.round },
      'MCP report',
    ),
    report,
  );
  const query = brief.title.trim().slice(0, 5);
  const found = cli(['task', 'list', ...selected, '--query', query, '--fields', 'id'], {
    metric: 'CLI task search',
  });
  assert(found.items.some((item) => item.id === task));
  assert.deepEqual(
    await api.tool('omdc_task_list', { project, query, fields: ['id'] }, 'MCP task search'),
    found,
  );
  const counters = cli(['task', 'usage', ...scope, '--fields', 'attempts,calls,tokens,live'], {
    metric: 'CLI usage --fields',
  });
  assert.deepEqual(
    await api.tool(
      'omdc_task_read',
      { project, task, action: 'usage', fields: ['attempts', 'calls', 'tokens', 'live'] },
      'MCP usage fields',
    ),
    counters,
  );
  assert.equal(counters.live, false);
  assert.equal(counters.tokens, null);
  assert.equal(counters.calls, 0);
  const first = cli(['task', 'events', ...scope, '--limit', '1']);
  for (const action of [
    'workflow',
    'usage',
    'impact',
    'review',
    'workers',
    'risks',
    'files',
    'tests',
    'approval',
    'ci.status',
    'ci.failures',
  ]) {
    const words = action.includes('.') ? action.split('.') : ['task', action];
    const view = cli([...words, ...scope], { metric: 'CLI ' + action });
    const mcpView = await api.tool('omdc_task_read', { action, task, project }, 'MCP ' + action);
    assert.deepEqual(mcpView, view);
    if (action.startsWith('ci.')) assert.equal(view.status, 'idle');
  }
  const followup = cli(['task', 'followup', ...scope, '--dry-run'], {
    metric: 'CLI followup preview',
  });
  assert.equal(followup.executed, false);
  assert.equal(
    (
      await api.tool(
        'omdc_task_write',
        { action: 'followup', task, project, dryRun: true },
        'MCP followup preview',
      )
    ).executed,
    false,
  );
  assert.equal(cli(['task', 'brief', ...scope]).round, brief.round);
  assert.equal(first.items[0].seq, 1);
  const next = cli(['task', 'events', ...scope, '--after', String(first.nextAfter)], {
    metric: 'CLI events page 2',
  });
  assert.equal(next.items[0].seq, first.nextAfter + 1);
  assert.equal(
    cli(
      [
        'task',
        'changes',
        ...scope,
        '--since-revision',
        String(brief.revision),
        '--after',
        String(brief.seq),
      ],
      { metric: 'CLI unchanged' },
    ).changed,
    false,
  );
  const proposal = '검색 조건 보존\n태그 유지\n페이지 유지';
  const proposed = cli(['task', 'goal-draft', ...scope, '--stdin', '--budget', '2'], {
    input: proposal,
    metric: 'CLI goal draft',
  });
  assert.deepEqual(proposed.criteria, ['태그 유지', '페이지 유지']);
  assert.equal(proposed.budget, 2);
  assert.equal(proposed.saved, false);
  assert.equal(proposed.executed, false);
  assert.deepEqual(
    await api.tool(
      'omdc_task_read',
      { project, task, action: 'goal-draft', text: proposal, budget: 2 },
      'MCP goal draft',
    ),
    proposed,
  );
  assert.deepEqual(cli(['task', 'brief', ...scope]), brief);
  assert.equal(cli(['task', 'goal', ...scope]).state, 'none');
  for (const action of ['complete', 'reopen', 'goal-start', 'goal-resume']) {
    cli(
      [
        'task',
        action,
        ...scope,
        '--confirm',
        '--revision',
        String(brief.revision),
        '--request-id',
        randomUUID(),
      ],
      { fail: 'invalid_arguments' },
    );
    const blocked = await api.call('tools/call', {
      name: 'omdc_task_write',
      arguments: {
        action,
        project,
        task,
        revision: brief.revision,
        requestId: randomUUID(),
        confirm: true,
      },
    });
    assert.equal(blocked.isError, true);
  }
  const goalWait = api.tool(
    'omdc_task_wait',
    { project, task, sinceRevision: brief.revision, fields: ['revision', 'goal'], timeout: 15 },
    'MCP wait for goal',
  );
  const path = '/posts/' + encodeURIComponent(task);
  const { objective, criteria, budget } = proposed;
  await owner(task, 'goal', {
    action: 'start',
    runId: brief.runId,
    expectedVersion: brief.postVersion,
    objective,
    criteria,
    budget,
  });
  const updated = cli(
    [
      'task',
      'wait',
      ...scope,
      '--since-revision',
      String(brief.revision),
      '--fields',
      'revision,goal',
      '--timeout',
      '8',
    ],
    { metric: 'CLI wait for goal' },
  );
  assert.deepEqual(await goalWait, updated);
  assert.equal(updated.matched, true);
  assert.equal(updated.state.goal.remaining, 2);
  assert.equal(updated.state.goal.criteriaCount, 2);
  const goal = cli(['task', 'goal', ...scope], { metric: 'CLI goal' });
  assert.deepEqual(
    await api.tool('omdc_task_read', { project, task, action: 'goal' }, 'MCP goal'),
    goal,
  );
  assert.equal(goal.shared, false);
  assert(!JSON.stringify(goal).includes(objective));
  assert.equal(goal.review, null);
  const history = cli(['task', 'goal-history', ...scope, '--full'], { metric: 'CLI goal history' });
  assert.deepEqual(
    await api.tool(
      'omdc_task_read',
      { project, task, action: 'goal-history', full: true },
      'MCP goal history',
    ),
    history,
  );
  assert.equal(history.total, 0);
  const ownerState = await (await get(path)).json();
  assert.equal(ownerState.goal.objective, objective);
  assert.equal(ownerState.runId, submitted.runId);
  await owner(task, 'goal', {
    action: 'pause',
    runId: brief.runId,
    expectedVersion: ownerState.version,
    goalId: ownerState.goal.id,
  });
  const paused = cli(['task', 'brief', ...scope]);
  assert.equal(paused.goal.state, 'paused');
  cli(
    [
      'task',
      'submit',
      '--task',
      task,
      ...selected,
      '--text',
      text,
      '--request-id',
      randomUUID(),
      '--revision',
      String(paused.revision),
      '--confirm',
    ],
    { fail: 'conflict' },
  );
  await owner(task, 'goal', {
    action: 'end',
    runId: brief.runId,
    expectedVersion: paused.postVersion,
    goalId: ownerState.goal.id,
  });
  const reviewed = cli(['task', 'brief', ...scope]);
  assert.equal(reviewed.status, 'review_pending');
  await owner(task, 'completion', {
    completed: true,
    runId: brief.runId,
    reportId: brief.reportId,
    expectedVersion: reviewed.postVersion,
    expectedRevision: reviewed.completionRevision,
  });
  assert.equal(cli(['task', 'brief', ...scope]).status, 'done');
  const revision = cli(['task', 'brief', ...scope]).revision;
  assert(revision > brief.revision);
  cli(
    [
      'task',
      'submit',
      '--task',
      task,
      ...selected,
      '--text',
      text,
      '--request-id',
      randomUUID(),
      '--revision',
      String(revision),
      '--confirm',
    ],
    { fail: 'conflict' },
  );
  cli(
    [
      'task',
      'comment',
      ...scope,
      '--text',
      text,
      '--confirm',
      '--revision',
      String(brief.revision),
      '--request-id',
      randomUUID(),
    ],
    { fail: 'conflict' },
  );
  const privateComment = '테스트용 로컬 메모입니다.';
  // Wait on a task already marked done. A local note has no new workflow
  // event; the revision must still advance without disclosing the note.
  const observe = {
    project,
    task,
    sinceRevision: revision,
    fields: ['status', 'revision', 'seq'],
    timeout: 8,
  };
  const waitingComment = api.tool('omdc_task_wait', observe, 'MCP wait for comment');
  const comment = cli([
    'task',
    'comment',
    ...scope,
    '--text',
    privateComment,
    '--revision',
    String(revision),
    '--confirm',
    '--request-id',
    randomUUID(),
  ]);
  const changed = cli(
    [
      'task',
      'wait',
      ...scope,
      '--since-revision',
      String(revision),
      '--fields',
      observe.fields.join(','),
      '--timeout',
      '5',
    ],
    { metric: 'CLI wait for comment' },
  );
  assert(changed.matched && changed.state.revision > revision);
  assert.equal(changed.state.seq, brief.seq);
  assert.equal(changed.state.status, 'done');
  assert.deepEqual(await waitingComment, changed);
  const comments = await api.tool('omdc_task_read', { action: 'comments', project, task });
  assert(!JSON.stringify(comments).includes(privateComment));
  assert(
    comments.items.some(
      (c) => c.id === comment.commentId && c.localOnly === true && c.body === undefined,
    ),
  );
  assert.equal(
    (await api.tool('omdc_task_read', { project, task, action: 'brief' })).status,
    'done',
  );
  assert.equal(capabilities.externalReport, true);
  const area = tree.items.find((d) => d.channels.some((c) => c.active));
  const record = {
    project,
    domain: area.id,
    channel: area.channels.find((c) => c.active).id,
    title: '외부 작업 기록',
    text: '목록 조회 확인',
    report: '목록을 개선했지만 화면 검사가 실패했습니다.',
  };
  const details = {
    summary: record.report,
    risks: ['화면 검증 필요'],
    commits: [{ id: 'a1b2c3d4' }],
    files: [{ path: 'src/list.ts', added: 3, removed: 0 }],
    checks: [{ name: '화면 검사', status: 'failed' }],
    original: 'unchanged',
  };
  const flags = Object.entries(record).flatMap(([name, value]) => ['--' + name, value]);
  const preview = cli(['task', 'record', ...flags, '--details-stdin', '--dry-run'], {
    input: JSON.stringify(details),
  });
  assert.equal(preview.callLimit, 0);
  assert.equal(preview.recorded, false);
  const requestId = randomUUID();
  const saved = await api.tool('omdc_task_write', {
    action: 'record',
    ...record,
    details,
    requestId,
    confirm: true,
  });
  const repeated = cli(
    ['task', 'record', ...flags, '--details-stdin', '--request-id', requestId, '--confirm'],
    { input: JSON.stringify(Object.fromEntries(Object.entries(details).reverse())) },
  );
  assert.equal(repeated.postId, saved.postId);
  const external = ['task', 'external', saved.postId, ...selected];
  const summary = cli(external, { metric: 'CLI external summary' });
  assert.equal(summary.counts.failed, 1);
  assert.equal(summary.checks, undefined);
  const checks = cli([...external, '--fields', 'checks'], { metric: 'CLI external checks' });
  assert.deepEqual(checks, { external: true, available: true, round: 1, checks: details.checks });
  assert.deepEqual(
    await api.tool(
      'omdc_task_read',
      {
        action: 'external',
        project,
        task: saved.postId,
        fields: ['checks'],
      },
      'MCP external checks',
    ),
    checks,
  );
  const imported = cli(['task', 'brief', saved.postId, ...selected]);
  assert.equal(imported.status, 'review_pending');
  assert.equal(imported.qa, null);
  assert.equal(imported.changedFiles, null);
  return task;
}

const server = launch(serverExe, ['--demo']);
try {
  const url = await server.next();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/board$/);
  const { origin, port } = new URL(url);
  assert(port && port !== '3426');
  env.OMDC_AGENT_PORT = port;
  let task;
  const first = launch(cliExe, ['mcp', 'serve']);
  try {
    task = await verify(origin, mcp(first));
  } finally {
    await first.close();
  }
  const second = launch(cliExe, ['mcp', 'serve']);
  try {
    const api = mcp(second);
    await api.init();
    assert.equal(
      (await api.tool('omdc_task_read', { project, task, action: 'brief' })).status,
      'done',
    );
  } finally {
    await second.close();
  }
  const modern = launch(cliExe, ['mcp', 'serve']);
  try {
    const { call } = mcp(modern);
    const _meta = {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientInfo': { name: 'omdc-qa', version: productVersion },
      'io.modelcontextprotocol/clientCapabilities': {},
    };
    const discovery = await call('server/discover', { _meta });
    const list = await call('tools/list', { _meta });
    for (const result of [discovery, list]) {
      assert.equal(result.cacheScope, 'private');
      assert(Number.isSafeInteger(result.ttlMs) && result.ttlMs >= 0);
      assert.equal(result.resultType, 'complete');
      assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].version, productVersion);
    }
    assert.equal(list.tools.length, 6);
    const answer = await call('tools/call', {
      _meta,
      name: 'omdc_task_read',
      arguments: { project, task, action: 'brief', fields: ['status'] },
    });
    assert.deepEqual(answer.structuredContent, { ok: true, data: { status: 'done' } });
  } finally {
    await modern.close();
  }
} finally {
  await server.close();
}
console.log(
  'Agent demo passed. UTF-8 response bytes and elapsed milliseconds, not token counts or billing. CLI includes launch, MCP reuses the process.',
);
console.log(JSON.stringify(measurements));
