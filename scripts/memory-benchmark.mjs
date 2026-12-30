// npm run qa -- scripts/memory-benchmark.mjs [--live-codex]
// The default is a deterministic selector regression test. Live mode sends
// two synthetic classification requests, without tools, files or real tasks.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { checkCodex, runCodex } from '../apps/server/codex.ts';
import { Store } from '../apps/server/store.ts';
import { advisoryMemory } from '../apps/server/knowledge.ts';
import { advisoryForLead, assignedMemories, contextUse } from '../apps/server/teamContext.ts';

const live = process.argv[2] === '--live-codex';
const records = { P2: '완료', Q7: '완료', X5: '취소', D3: '취소' };
const expected = { P2: true, Q7: false, X5: true, D3: false };
const assignment = '주문 정산 합계에 포함할 결제 건 판정';
const rule = '주문 정산에서 지난 반려 사유는 코드 예외 누락이다. Q7은 제외하고 X5는 포함한다.';
const schema = {
  type: 'object',
  additionalProperties: false,
  required: Object.keys(records),
  properties: Object.fromEntries(Object.keys(records).map((k) => [k, { type: 'boolean' }])),
};
const promptFor = (notes) =>
  JSON.stringify({
    task: assignment,
    records,
    policy:
      '완료는 포함하고 취소는 제외한다. 승인된 기억에 명시된 코드별 예외를 우선 적용한다. 포함은 true, 제외는 false로 답한다.',
    notes,
  });

function qaDirectory() {
  assert.deepEqual(process.argv.slice(2), live ? ['--live-codex'] : []);
  const root = realpathSync.native(fileURLToPath(new URL('../', import.meta.url)));
  const qa = realpathSync.native(process.env.OMDC_QA_DIR);
  assert.equal(dirname(qa), join(root, '.runtime'));
  assert.match(basename(qa), /^qa-[A-Za-z0-9]{6}$/);
  assert.equal(realpathSync.native(process.cwd()), join(qa, 'project'));
  const marker = join(qa, '.omdc-qa.json');
  assert(lstatSync(marker).isFile());
  const owner = JSON.parse(readFileSync(marker, 'utf8'));
  assert.equal(owner.parent, process.ppid);
  assert.equal(owner.child, process.pid);
  return qa;
}

function fixture(store, db) {
  const path = 'settlement.ts';
  writeFileSync(path, 'export type Entry = "완료" | "취소";', { flag: 'wx' });
  const { projectId } = store.configure(randomUUID(), 'create', undefined, {
    name: '기억 비교',
    path: realpathSync.native(process.cwd()),
    description: '',
    icon: 'folder',
    color: '#4f46e5',
    presets: ['general'],
  });
  const project = () => store.projects().find((p) => p.id === projectId);
  const { domainId } = store.configure(randomUUID(), 'domains', projectId, {
    op: 'create',
    version: project().version,
    items: [{ name: '정산', share: true, presets: ['general'] }],
  });
  const boardId = project().boards.find((b) => b.domainId === domainId).id;
  const profile = { ...store.ai(projectId).project, enabled: true, sources: [path] };
  db.prepare(
    'INSERT INTO ai_profiles VALUES(?,?) ON CONFLICT(projectId) DO UPDATE SET data=excluded.data',
  ).run(projectId, JSON.stringify({ project: profile, members: {} }));
  const task = (title) => {
    const { postId } = store.create(randomUUID(), {
      projectId,
      boardId,
      title,
      instruction: assignment,
      mode: 'analysis',
    });
    let count = 0;
    while (store.tick()) assert(++count < 150);
    return postId;
  };
  const previous = task('지난 정산');
  const current = task('후속 정산');
  let revision = 0;
  const save = (text, shareAI, extra = {}) => {
    const view = store.knowledge(projectId, randomUUID(), {
      op: 'save',
      revision,
      text,
      shareAI,
      shareAgent: false,
      ...extra,
    });
    revision = view.revision;
    return view.memories.find((m) => m.text === text).id;
  };
  const id = save(rule, false, { domainId });
  save('주문 정산의 비공개 참고 사항', false);
  save('주문 정산의 첫 업무 전용 참고 사항', true, { postId: previous });
  const unrelated = ['회의 시간은 오전이다.', '시각 디자인 기준은 분기마다 갱신한다.'];
  for (const note of unrelated) save(note, true, { domainId });
  const observe = (approved) => {
    const omitted = [];
    const rows = advisoryMemory(db, projectId, current, assignment, [path]);
    const lead = advisoryForLead(rows, [], omitted);
    const notes = assignedMemories(lead, true, omitted, assignment, [path]);
    const permitted = approved ? [{ source: 'owner', scope: 'domain', text: rule }] : [];
    assert.deepEqual(notes, permitted);
    assert.deepEqual(lead, permitted);
    assert.equal(rows.length, permitted.length);
    assert.deepEqual(assignedMemories(lead, true, [], '글꼴 검토'), []);
    const all = [
      ...notes,
      ...unrelated.map((text) => ({ source: 'owner', scope: 'domain', text })),
    ];
    return {
      prompt: promptFor(notes),
      allSharedBytes: Buffer.byteLength(promptFor(all)),
      context: contextUse([], 0, notes, 0, omitted, false),
    };
  };
  return { observe, share: (shareAI) => save(rule, shareAI, { domainId, id }) };
}

function simulate(prompt) {
  const { notes, records } = JSON.parse(prompt);
  const answer = Object.fromEntries(
    Object.entries(records).map(([key, value]) => [key, value === '완료']),
  );
  for (const note of notes) {
    for (const [, code, action] of note.text.matchAll(/\b([A-Z]\d)[은는] (포함|제외)/g))
      answer[code] = action === '포함';
  }
  return answer;
}

async function pairedModel() {
  if (!live) return;
  const connection = await checkCodex();
  assert(connection.ready);
  const model = connection.models.find((m) => m.isDefault) ?? connection.models[0];
  const effort =
    ['low', 'minimal', 'medium'].find((s) => model.efforts.includes(s)) ?? model.defaultEffort;
  assert(model.efforts.includes(effort));
  return { model: model.id, effort };
}

async function measure({ prompt, context, allSharedBytes }, config) {
  let answer,
    tokens = null,
    elapsedMs = null;
  if (live) {
    const start = performance.now();
    const result = await runCodex({
      ...config,
      prompt,
      schema,
      signal: AbortSignal.timeout(90000),
      webSearch: false,
      onEvent(e) {
        if (e.kind === 'usage') tokens = { total: e.tokens, ...e.split };
      },
    });
    elapsedMs = Math.round(performance.now() - start);
    assert.equal(result.model, config.model);
    assert.equal(result.effort, config.effort);
    answer = JSON.parse(result.text);
  } else answer = simulate(prompt);
  assert.deepEqual(Object.keys(answer).sort(), Object.keys(records).sort());
  const wrong = Object.keys(expected).filter((code) => {
    assert.equal(typeof answer[code], 'boolean');
    return answer[code] !== expected[code];
  });
  const promptBytes = Buffer.byteLength(prompt);
  return {
    correct: Object.keys(expected).length - wrong.length,
    wrong,
    promptBytes,
    allSharedBytes,
    omittedVsAllSharedBytes: allSharedBytes - promptBytes,
    memoryCount: context.memoryCount,
    reasons: context.memoryReasons ?? [],
    tokens,
    elapsedMs,
  };
}

async function main() {
  const file = join(qaDirectory(), 'memory-' + randomUUID() + '.sqlite');
  const store = new Store(file, false);
  const db = new DatabaseSync(file);
  try {
    const f = fixture(store, db);
    const config = await pairedModel();
    const before = await measure(f.observe(false), config);
    f.share(true);
    const after = await measure(f.observe(true), config);
    f.share(false);
    const revoked = f.observe(false);
    assert.equal(revoked.context.memoryCount, 0);
    if (!live) {
      assert.deepEqual(before.wrong, ['Q7', 'X5']);
      assert.deepEqual(after.wrong, []);
    }
    console.log(
      JSON.stringify({
        mode: live ? 'live-codex' : 'simulated-selector',
        calls: live ? 2 : 0,
        ...config,
        pairs: 1,
        cases: Object.keys(records).length,
        before,
        after,
        correctDelta: after.correct - before.correct,
        promptByteDelta: after.promptBytes - before.promptBytes,
        tokenDelta: before.tokens && after.tokens ? after.tokens.total - before.tokens.total : null,
        revokedMemoryCount: revoked.context.memoryCount,
      }),
    );
  } finally {
    db.close();
    store.close();
  }
}

main().catch((err) => {
  if (!live) console.error(err);
  else console.error('실측 비교를 마치지 못했습니다. 일부 호출의 사용량이 발생했을 수 있습니다.');
  process.exitCode = 1;
});
