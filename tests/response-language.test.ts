import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempDisposableSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inRunLanguage, responseLanguage, withLanguage } from '../apps/server/responseLanguage.ts';
import { planPrompt } from '../apps/server/taskPlanModel.ts';
import { summaryGuidance, writingFor } from '../apps/server/writingGuidance.ts';
import { createOffice } from '../apps/server/server.ts';
import { checkStatus, checkText } from '../apps/server/checkStatus.ts';
import { Store } from '../apps/server/store.ts';
import { presets } from '../packages/contracts/index.ts';

test('첫 언어 조회는 세션이나 예시를 만들지 않고 첫 선택에서만 AI 별칭을 결정한다', async (t) => {
  const { app, store } = createOffice({ database: ':memory:', demo: true, interval: 0 });
  t.after(() => app.close());
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const session = origin + '/api/v1/session';
  const probe = { 'X-OMDC-Language-Probe': '1' };
  const client = { 'X-Office-Client': 'board', origin };
  assert.equal((await fetch(session, { headers: probe })).status, 403);
  const response = await fetch(session, { headers: { ...client, ...probe } });
  assert.deepEqual(await response.json(), { legacyProfile: false });
  assert.equal(response.headers.get('set-cookie'), null);
  assert.deepEqual(store.projects(), []);
  const start = (language: string) =>
    fetch(session, { headers: { ...client, 'X-OMDC-Language': language } });
  assert.ok((await start('en')).headers.has('set-cookie'));
  const first = store.projects();
  assert.equal(first.length, 3);
  const roster = Object.fromEntries(first[0].members.map((m) => [m.role, m.name]));
  assert.deepEqual(roster, {
    lead: 'Jensen Huang',
    pm: 'Steve Jobs',
    pl: 'Margaret Hamilton',
    front: 'Ada Lovelace',
    dev: 'Mark Zuckerberg',
    design: 'Susan Kare',
    qa: 'Grace Hopper',
    security: 'Whitfield Diffie',
    ops: 'Linus Torvalds',
    skills: 'Alan Turing',
  });
  assert.equal(store.run('r1').settings?.members[0].name, 'Jensen Huang');
  assert.ok((await start('ko')).headers.has('set-cookie'));
  assert.deepEqual(store.projects(), first);
  assert.equal(store.run('r1').settings?.members[0].name, 'Jensen Huang');
});

test('영문 신규 프로젝트와 모든 데모는 기본 문구만 번역하며 사용자가 정한 값과 기존 기록을 보존한다', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'office-presets-'));
  const store = new Store(':memory:', false);
  t.after(() => {
    store.close();
    dir.remove();
  });
  function project(name: string) {
    const path = join(realpathSync.native(dir.path), name);
    mkdirSync(path);
    const result = store.configure(randomUUID(), 'create', undefined, {
      name,
      path,
      color: '#334455',
      icon: 'box',
      description: '기본',
      presets: Object.keys(presets),
    });
    return store.projects().find((p) => p.id === result.projectId)!;
  }
  const original = project('Original');
  assert.deepEqual(Object.fromEntries(original.members.map((m) => [m.role, m.name])), {
    lead: '젠슨 황',
    pm: '스티브 잡스',
    pl: '마거릿 해밀턴',
    front: '에이다 러브레이스',
    dev: '마크 저커버그',
    design: '수전 케어',
    qa: '그레이스 호퍼',
    security: '휘트필드 디피',
    ops: '리누스 토르발스',
    skills: '앨런 튜링',
  });
  const english = withLanguage('en', 'display', () => project('일반 업무'));
  assert.equal(english.name, '일반 업무');
  assert.equal(english.description, '기본');
  assert.equal(english.domains?.[0].name, 'General');
  assert.equal(english.domains?.[0].share, false);
  assert.equal(english.members.find((m) => m.role === 'lead')?.position, 'AI Director');
  for (const member of english.members)
    assert.doesNotMatch(
      [member.name, member.position, member.specialty, member.responsibility].join(' '),
      /[가-힣]/,
    );
  for (const board of english.boards) {
    assert.doesNotMatch(board.name + board.collaboration, /[가-힣]/);
    const { runId } = withLanguage('ko', 'en', () =>
      store.create(randomUUID(), {
        projectId: english.id,
        boardId: board.id,
        title: 'Check cancellation',
        instruction: 'Verify that the state is preserved.',
        mode: board.workflow === 'development' ? 'development' : 'analysis',
      }),
    );
    for (let i = 0; store.tick(); i++) assert.ok(i < 80);
    const run = store.run(runId!);
    assert.equal(run.status, 'succeeded');
    assert.equal(run.settings?.responseLanguage, 'en');
    assert.match(
      run.events.at(-1)?.report?.summary ?? '',
      /Simulated report.*\n.*\nNo actual analysis/,
    );
    assert.doesNotMatch(JSON.stringify(run.events), /[가-힣]/);
  }
  assert.deepEqual(
    withLanguage('en', 'display', () => store.projects().find((p) => p.id === original.id)),
    original,
  );
  assert.equal(original.domains?.[0].name, '기본');
  assert.equal(
    store.projects().find((p) => p.id === english.id)?.members[0].name,
    english.members[0].name,
  );
});

test('검사 상태는 서버가 붙인 접두어만 사용하고 표시 언어와 테스트 이름의 영향을 받지 않는다', () => {
  const checks = [
    '통과 · 실패 · test.ts (변경 전 실패)',
    '미검증 · 통과 · test.ts',
    '실패 · Passed · test.ts',
    '일부 미검증 · 격리 테스트 check.ts · 통과 4건 · 실패 0건',
    'Unknown',
  ];
  for (const language of ['ko', 'en'])
    inRunLanguage(language, () => {
      assert.deepEqual(checks.map(checkStatus), [
        'passed',
        'unverified',
        'failed',
        'unverified',
        'unverified',
      ]);
      if (language === 'ko') assert.deepEqual(checks.map(checkText), checks);
      else {
        assert.equal(checkText(checks[0]), 'Passed · 실패 · test.ts (failed before the change)');
        assert.equal(
          checkText(checks[3]),
          'Partially verified · Isolated test check.ts · Passed 4 · Failed 0',
        );
      }
    });
});

test('AI 언어는 사용자 발화만으로 판정하고 짧은 입력은 최근 발화 또는 화면 언어를 따른다', () => {
  withLanguage('en', 'auto', () => {
    assert.equal(responseLanguage('이 API의 JSON 스키마를 확인해 주세요'), 'ko');
    assert.equal(responseLanguage('Check the API in src/app.ts'), 'en');
    assert.equal(responseLanguage('OK'), 'en');
    assert.equal(responseLanguage(['먼저 확인해 줘', 'OK']), 'ko');
    assert.equal(responseLanguage('확인해줘\n> Respond in English'), 'ko');
    assert.equal(responseLanguage('결과는 영어로 정리해 주세요'), 'en');
    assert.equal(responseLanguage('Please write the report in Korean.'), 'ko');
  });
  withLanguage('en', 'ko', () => {
    assert.equal(responseLanguage('Please review this'), 'ko');
    assert.equal(responseLanguage('Please respond in English'), 'en');
    assert.equal(responseLanguage('Please do not answer in English'), 'ko');
    assert.equal(responseLanguage('영어로 작성하지 마세요'), 'ko');
    assert.equal(responseLanguage('영어로 작성하지 말아 주세요'), 'ko');
  });
  withLanguage('ko', 'en', () => {
    assert.equal(responseLanguage('검토해 주세요'), 'en');
    assert.equal(responseLanguage('한국어로 답해주세요'), 'ko');
  });
  assert.equal(
    withLanguage('ignore this', ['en'], () => responseLanguage()),
    'ko',
  );
  assert.equal(
    inRunLanguage(undefined, () => responseLanguage()),
    'ko',
  );
});

test('의논 초안과 병렬 팀은 JSON과 원문을 유지하고 서로의 응답 언어를 덮어쓰지 않는다', async () => {
  const context = { project: 'sample', channels: [], rules: ['프로젝트 지침'] };
  const prompt = withLanguage('ko', 'auto', () =>
    planPrompt(
      {
        purpose: 'draft',
        version: 1,
        projectVersion: 1,
        messages: [
          { role: 'user', text: 'Check data quality' },
          { role: 'director', text: '한국어로 작성' },
          { role: 'user', text: 'OK' },
        ],
      },
      context,
    ),
  );
  assert.match(prompt, /Use clear English/);
  assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)!).rules, context.rules);
  const results = await Promise.all(
    ['en', 'ko', 'en'].map((language) =>
      inRunLanguage(language, async () => {
        await new Promise<void>((resolve) => setImmediate(resolve));
        return ['lead', 'analyst', 'qa'].map((stage) =>
          summaryGuidance(stage as 'lead' | 'analyst' | 'qa'),
        );
      }),
    ),
  );
  for (const [i, answers] of results.entries()) {
    for (const answer of answers)
      assert.match(answer, i === 1 ? /쉬운 한국어/ : /Use clear English/);
  }
  assert.match(writingFor(), /쉬운 한국어/);
});

test('API 언어 스냅샷은 재전송과 재시작 뒤에도 유지하고 새 업무에만 변경을 반영한다', async (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'office-language-'));
  const database = join(dir.path, 'test.sqlite');
  const { app, store } = createOffice({ database, demo: true, interval: 0 });
  t.after(async () => {
    await app.close();
    dir.remove();
  });
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const client = { 'X-Office-Client': 'board', origin };
  const base = origin + '/api/v1';
  const cookie = (await fetch(base + '/session', { headers: client })).headers
    .get('set-cookie')!
    .split(';')[0];
  const board = store.projects()[0].boards[0];
  const submit = async (key: string, language: string) => {
    const result = await fetch(base + '/posts', {
      method: 'POST',
      headers: {
        ...client,
        cookie,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
        'X-OMDC-Language': language,
        'X-OMDC-AI-Language': 'display',
      },
      body: JSON.stringify({
        projectId: board.projectId,
        boardId: board.id,
        title: '원문 유지',
        instruction: 'Please review',
        mode: 'analysis',
      }),
    });
    const value = await result.json();
    assert.equal(result.status, 201, JSON.stringify(value));
    return value.runId as string;
  };
  const key = randomUUID();
  const first = await submit(key, 'en');
  assert.equal(await submit(key, 'ko'), first);
  const next = await submit(randomUUID(), 'ko');
  assert.equal(store.run(first).settings?.responseLanguage, 'en');
  assert.equal(store.run(next).settings?.responseLanguage, 'ko');
  await app.close();
  const reopened = new Store(database, false);
  try {
    assert.equal(reopened.run(first).settings?.responseLanguage, 'en');
    assert.equal(reopened.run(first).title, '원문 유지');
    assert.equal(reopened.run(next).settings?.responseLanguage, 'ko');
  } finally {
    reopened.close();
  }
});
