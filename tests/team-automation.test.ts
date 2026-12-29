import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../apps/server/store.ts';
import { parseToolImport } from '../apps/server/toolImport.ts';
import { projectSkillOffer, newManualGrants } from '../apps/web/src/skillOffer.ts';
import type { Runner } from '../apps/server/team.ts';
import type { SkillAutomation } from '../packages/contracts/ai.ts';
import { instructionOnly } from '../packages/contracts/ai.ts';
import { unavailableReason } from '../apps/web/src/execution.ts';

async function fixture(
  t: TestContext,
  turns = 6,
  options: Partial<SkillAutomation> = {},
  exclude = false,
) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'employee-tools-'));
  const path = join(temp.path, 'office.sqlite');
  const store = new Store(path, false);
  const db = new DatabaseSync(path);
  t.after(async () => {
    await store.live.stop();
    db.close();
    store.close();
    temp.remove();
  });
  const project = store.projects()[0];
  const id = project.id,
    boardId = project.boards[0].id;
  const data = store.ai(id);
  const items = ['deep-research', 'documents', 'council', 'imagegen'].map((name, i) => {
    const { item, content } = parseToolImport({
      kind: 'skill',
      name,
      text: '검증한 지침 ' + name,
    })[0];
    item.skillNeed = (['web', 'documents', 'agents', 'media'] as const)[i];
    db.prepare('INSERT INTO ai_tool_contents(id,content) VALUES(?,?)').run(item.id, content!);
    return item;
  });
  const connection = {
    login: 'chatgpt',
    version: 'test',
    ready: true,
    models: [{ id: 'm', efforts: ['medium'], defaultEffort: 'medium', isDefault: true }],
  };
  const system = {
    ...data.system,
    instructions: '프로젝트별 내부문구',
    allow: items.map((i) => i.id),
  };
  db.prepare('INSERT INTO ai_global(id,data) VALUES(1,?)').run(
    JSON.stringify({
      version: 1,
      system,
      connection,
      inventory: { items, checkedAt: 'now', guides: [], warnings: [] },
    }),
  );
  const before = store.ai(id);
  const patch = projectSkillOffer(before, id).patch!;
  const policy = {
    ...before.project,
    ...patch,
    enabled: true,
    turnBudget: turns,
    skillAutomation: { ...patch.skillAutomation, ...options },
  };
  const manual = newManualGrants(before, before.project.allow, policy.allow);
  const save = (project: object) =>
    store.changeAi(
      { scan: () => assert.fail(), connect: () => assert.fail() },
      id,
      randomUUID(),
      'save',
      {
        version: 1,
        project,
        manual,
        members: exclude
          ? { dev: { model: '', effort: '', allow: [], required: [], exclude: [items[0].id] } }
          : {},
      },
    );
  await assert.rejects(
    save({ ...policy, skillAutomation: { ...policy.skillAutomation, extraCalls: 4 } }),
    /한도/,
  );
  await assert.rejects(
    save({ ...policy, skillAutomation: { ...policy.skillAutomation, web: 'true' } }),
    /범위/,
  );
  await assert.rejects(save({ ...policy, autoSkills: false }), /폴더/);
  await save(policy);
  const saved = store.ai(id);
  assert.ok(instructionOnly(saved.project));
  assert.equal(unavailableReason('codex', project, 'analysis', saved), '');
  const calls: Parameters<Runner>[0][] = [];
  const folder = join(temp.path, 'exports');
  const run = async (
    instruction: string,
    opts: { qa?: boolean; fakeSearch?: boolean; title?: string } = {},
  ) => {
    const title = opts.title ?? 'React';
    const body = {
      projectId: id,
      boardId,
      instruction,
      title,
      live: { auto: true as const, turns, version: saved.version },
    };
    assert.throws(
      () => store.create(randomUUID(), { ...body, mode: 'development' }),
      /공유할 소스/,
    );
    const result = store.create(randomUUID(), { ...body, mode: 'analysis' });
    const runner: Runner = async (req) => {
      calls.push(req);
      req.onEvent({ kind: 'thread', id: 't' + calls.length });
      req.onEvent({ kind: 'turn', id: 'c' + calls.length });
      const props = req.schema.properties as object;
      if ('result' in props) {
        req.onEvent({ kind: 'usage', tokens: 3, split: { input: 2, output: 1, cachedInput: 1 } });
        if (req.webSearch && !opts.fakeSearch)
          req.onEvent({ kind: 'tool', id: 'w', name: 'web_search', state: 'completed' });
        return {
          tokens: 3,
          text: JSON.stringify({
            result: req.webSearch ? '검증한 웹 자료 https://react.dev/' : '독립된 두 번째 관점',
          }),
        };
      }
      const lead = 'assignments' in props,
        qa = req.prompt.includes('독립 QA입니다');
      return {
        tokens: 5,
        model: req.model,
        effort: req.effort,
        text: JSON.stringify({
          status: qa && opts.qa === false ? 'blocked' : 'done',
          role: lead ? 'dev' : '',
          summary: lead
            ? '주 담당자 배정'
            : qa
              ? '검토 결과'
              : '# 확인 결과\n\n|기술|수량|\n|---|---|\n|React|1|',
          citations: lead ? [] : [{ path: '업무지시', line: 1, quote: '업무 제목 · ' + title }],
          ...(lead && {
            assignments: [{ role: 'dev', task: '근거 및 대안 검토', files: [], after: [] }],
          }),
        }),
      };
    };
    await new Promise<void>((resolve) => {
      store.live.poll(runner, () => {
        if (['succeeded', 'failed', 'reconciling'].includes(store.run(result.runId!).status))
          resolve();
      });
    });
    const info = store.run(result.runId!);
    const report = store.detail(result.postId).comments[0]?.body;
    assert.equal(info.status, opts.qa === false ? 'failed' : 'succeeded', report);
    return { report, events: info.events };
  };
  return { calls, folder, run };
}

test('지시 전용 업무는 담당자와 QA의 인용 자료를 보존하고 중복 지시를 보내지 않는다', async (t) => {
  const { calls, run } = await fixture(t, 6, { extraCalls: 1 });
  const instruction =
    'council 스킬로 두 관점에서 교차 검토해 주세요.\n' + '단가 경계값 검증 '.repeat(80) + '완료';
  const { report } = await run(instruction);
  assert.equal(calls.length, 4);
  const [lead, review, worker, qa] = calls.map((c) => c.prompt);
  for (const prompt of [lead, review, worker, qa]) {
    assert.equal(prompt.split('단가 경계값 검증').length - 1, 80);
  }
  for (const prompt of [worker, qa]) {
    assert.match(prompt, /자료 업무지시\n1 \| 업무 제목 · React\n2 \| 요청 내용 · council/);
    assert.match(prompt, /3 \| 단가 경계값 검증/);
  }
  assert.match(qa, /독립 QA입니다/);
  assert.equal(worker.split('근거 및 대안 검토').length - 1, 1);
  assert.match(worker, /배정된 업무 · 근거 및 대안 검토/);
  assert.doesNotMatch(review, /검증한 지침|프로젝트별 내부문구|주 담당자 배정/);
  assert.match(report, /18 토큰/);
});

test(
  '자동 선택된 웹 조사는 공개 주제만 조회하고 직원의 업무와 QA에는 결과를 전달한다',
  { timeout: 12000 },
  async (t) => {
    const { calls, run } = await fixture(t, 4);
    const { report, events } = await run(
      'deep-research 스킬로 React 최신 공식 문서를 웹 검색해 주세요.',
    );
    assert.equal(calls.length, 4);
    assert.ok(calls[1].webSearch);
    const main = events.find((e) => e.finish && e.execution?.node === 'D')!.execution!;
    assert.equal(main.tokens, 5);
    assert.equal(main.promptBytes, Buffer.byteLength(calls[2].prompt));
    assert.deepEqual(main.toolCalls, [
      {
        kind: 'search',
        tokens: 3,
        tokenSplit: { input: 2, output: 1, cachedInput: 1 },
        promptBytes: Buffer.byteLength(calls[1].prompt),
      },
    ]);
    assert.deepEqual(
      events.find((e) => e.kind === 'context.sent' && e.execution?.node === 'D')?.execution
        ?.toolCalls,
      main.toolCalls,
    );
    assert.ok(!events.find((e) => e.attempt?.node === 'D')?.execution?.toolCalls);
    assert.doesNotMatch(calls[1].prompt, /프로젝트별 내부문구|검증한 지침|주 담당자 배정/);
    assert.match(calls[2].prompt, /검증한 웹 자료/);
    assert.match(calls[3].prompt, /https:\/\/react.dev/);
    assert.match(report, /공개 웹 조사 완료/);
    assert.match(report, /18 토큰/);
    assert.ok(
      events.some((e) => e.execution?.skillReasons?.some((s) => s.includes('deep-research'))),
    );
  },
);

test(
  '웹 검색과 교차 검토를 합한 추가 호출은 기본 QA를 침범할 수 없다',
  { timeout: 12000 },
  async (t) => {
    const { calls, run } = await fixture(t, 3);
    const { events } = await run(
      'deep-research 스킬로 React를 웹 검색하고 council 스킬로 교차 검토해 주세요.',
    );
    assert.equal(calls.length, 3);
    assert.ok(!calls.some((c) => c.webSearch));
    assert.ok(events.some((e) => e.execution?.skipped.some((s) => s.includes('여유'))));
    const second = await fixture(t, 6, { extraCalls: 1 });
    await second.run('council 스킬로 두 관점에서 교차 검토해 주세요.');
    assert.equal(second.calls.length, 4);
    assert.match(second.calls[2].prompt, /독립된 두 번째 관점/);
  },
);

test(
  'QA를 통과한 주 담당자의 결과로만 파일을 생성하며 문서 설정과 직무 제외를 지킨다',
  { timeout: 12000 },
  async (t) => {
    const { run, folder } = await fixture(t);
    const { report } = await run('documents 스킬로 발표 자료를 작성해 주세요.');
    const [file] = readdirSync(folder);
    assert.ok(file.endsWith('.pptx'));
    assert.equal(readFileSync(join(folder, file)).subarray(0, 2).toString(), 'PK');
    assert.ok(report.includes(file));
    const denied = await fixture(t);
    await denied.run('documents 스킬로 보고서를 작성해 주세요.', { qa: false });
    assert.equal(existsSync(denied.folder), false);
    const disabled = await fixture(t, 6, { documents: false }, true);
    await disabled.run('deep-research 스킬로 웹 검색하고 documents 스킬로 보고서를 작성해 주세요.');
    assert.ok(!disabled.calls.some((c) => c.webSearch));
    assert.equal(existsSync(disabled.folder), false);
  },
);

test(
  '검색 완료 증거가 없으면 성공으로 표시하거나 조사 결과를 재사용하지 않는다',
  { timeout: 12000 },
  async (t) => {
    const { run, calls } = await fixture(t);
    const { report } = await run('deep-research 스킬로 React를 웹 검색해 주세요.', {
      fakeSearch: true,
    });
    assert.match(report, /공개 웹 조사 미완료/);
    assert.doesNotMatch(calls[2].prompt, /검증한 웹 자료/);
  },
);
