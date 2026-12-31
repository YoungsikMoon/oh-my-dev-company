import assert from 'node:assert/strict';
import test from 'node:test';
import { briefReport, reportFacts } from '../apps/web/src/reportBrief.ts';
import { readableText } from '../apps/web/src/readableText.ts';
import type {
  Delivery,
  FlowEvent,
  Run,
  Project,
  PostDetail,
  Comment,
} from '../packages/contracts/index.ts';
import {
  canApprove,
  canComplete,
  deliveryReason,
  matchesDelivery,
  matchesRound,
  resultData,
  runUsage,
  type WorkScope,
} from '../apps/web/src/resultData.ts';

function event(seq: number, fields: Partial<FlowEvent>): FlowEvent {
  return {
    seq,
    status: 'running',
    kind: 'attempt.started',
    createdAt: new Date(seq * 1000).toISOString(),
    ...fields,
  };
}
const delivery: Delivery = {
  approvalScope: 'd'.repeat(64),
  runId: 'r',
  postId: 'p',
  projectId: 'project',
  reportId: 'c',
  commit: 'a'.repeat(40),
  base: 'b'.repeat(40),
  tree: 'c'.repeat(40),
  diff: 'recorded change',
  branch: 'main',
  checks: [],
  applied: false,
};
function sample(): WorkScope {
  const report = {
    id: 'c',
    postId: 'p',
    runId: 'r',
    round: 1,
    mode: 'development',
    kind: 'report',
    actual: 1,
  } as Comment;
  return {
    execution: 'codex',
    project: { id: 'project', folder: { path: 'sample' } } as Project,
    post: {
      projectId: 'project',
      id: 'p',
      runId: 'r',
      approvalPending: true,
      status: 'succeeded',
      round: 1,
      comments: [report],
    } as PostDetail,
    run: {
      id: 'r',
      postId: 'p',
      projectId: 'project',
      round: 1,
      mode: 'development',
      title: '검토',
      instruction: '검토',
      seq: 1,
      status: 'succeeded',
      createdAt: new Date(0).toISOString(),
      evidence: {},
      events: [
        event(1, {
          kind: 'round.closed',
          status: 'succeeded',
          tree: delivery.tree,
          report: { id: 'c', summary: '보고', commit: delivery.commit },
        }),
      ],
    },
    report,
  };
}

test('설명 없는 식별자는 순서를 보존하며 숫자, 명령, 링크와 코드 예시는 그대로 둔다', () => {
  const items = ['a1b2c3d4', 'b2c3d4e5', 'c3d4e5f6', 'd4e5f6a7', 'e5f6a7b8'];
  const original = items.join(' · ');
  const { text, ids } = readableText(original);
  assert.equal(text, '변경 기록 5건');
  assert.deepEqual(ids, items);
  for (const raw of [
    '214 ms → 160 ms',
    '20261231 · 20260101',
    'src/a1b2c3d4.ts',
    'git show a1b2c3d4',
    'https://example.org/commit/a1b2c3d4',
    '`' + original + '`',
    '~~~\n' + original + '\n~~~',
    'abc12345@mail.test',
    '메일 확인 부탁드립니다.',
  ]) {
    assert.deepEqual(readableText(raw), { ids: [], text: raw });
  }
});
test('검사 실패가 보고 문구에 우선하며 다른 실행과 미래 이벤트를 섞지 않는다', () => {
  const s = sample();
  s.report!.body = '모든 검사를 통과했습니다.';
  const review: Delivery = { ...delivery, checks: ['run'], checkStatuses: ['failed'] };
  assert.match(briefReport(s, { review })!.conclusion, /실패/);
  assert.doesNotMatch(briefReport(s, { review })!.changes, /통과/);
  s.run.events.push(
    event(2, {
      activity: {
        node: 'I',
        state: 'failed',
        names: ['run'],
        checkStatuses: ['failed'],
        tokens: 0,
      },
    }),
  );
  assert.equal(reportFacts(s, { review: { ...review, runId: 'other' } }).failed, false);
  s.run.seq = 2;
  assert.equal(reportFacts(s).failed, true);
  s.run.events.push(
    event(3, {
      activity: { node: 'I', state: 'done', names: ['run'], checkStatuses: ['passed'], tokens: 0 },
    }),
  );
  s.run.seq = 3;
  assert.equal(reportFacts(s).failed, false);
});
test('결론부터 대표 결정까지 검증 기록으로 요약하고 경로·식별자·사용량과 과거 승인을 섞지 않는다', () => {
  const s = sample();
  s.run.events = [
    event(1, { attempt: { id: 'qa', node: 'Q', role: 'qa' } }),
    event(2, {
      kind: 'attempt.finished',
      finish: 'qa',
      changes: { Q: 'passed' },
      verifiedTree: delivery.tree,
    }),
    { ...s.run.events[0], seq: 3, changedFiles: ['src/hidden.ts'] },
  ];
  s.run.seq = 3;
  s.report!.body =
    '[Codex 격리 개발 · 검토 완료] 검토\n취소 주문을 합계에서 제외했습니다.\nsrc/hidden.ts:7 · 0111222333\n\n### 실행 기록\n3턴 · 410 토큰';
  const parsed = { files: [{ path: 'src/hidden.ts' }], added: 8, removed: 2 };
  const summary = briefReport(s, { review: delivery, parsed });
  assert(summary);
  assert.deepEqual(Object.keys(summary), [
    'conclusion',
    'changes',
    'checks',
    'files',
    'risk',
    'decision',
  ]);
  assert.match(summary.changes, /취소 주문/);
  assert.match(summary.checks, /독립 QA 통과/);
  assert.match(summary.files, /1개.*8줄.*2줄/);
  assert.match(summary.decision, /원본 반영/);
  assert.doesNotMatch(JSON.stringify(summary), /hidden|토큰|0111222333|aaaaaaaa/);
  assert.doesNotMatch(
    briefReport(s, { review: { ...delivery, commit: 'x' }, parsed })!.files,
    /8줄/,
  );
  s.run.events[1].verifiedTree = 'other';
  assert.doesNotMatch(briefReport(s)!.checks, /통과/);
  s.post.githubState = 'waiting';
  assert.match(briefReport(s)!.conclusion, /승인/);
  assert.match(briefReport(s)!.decision, /GitHub.*승인 범위/);
  assert.doesNotMatch(JSON.stringify(briefReport(s)), /진행 중|기다리세요/);
  s.post.githubState = 'checking';
  assert.match(briefReport(s)!.conclusion, /진행 중/);
  assert.match(briefReport(s)!.decision, /기다리세요/);
  s.post.githubState = 'failed';
  assert.match(briefReport(s)!.risk, /GitHub|CI/);
  assert.doesNotMatch(briefReport(s)!.decision, /업무 완료/);
  s.post.runId = 'new';
  assert.match(briefReport(s)!.decision, /최신 회차/);
  assert.doesNotMatch(briefReport(s)!.checks, /GitHub|CI/);
  s.run.seq = 2;
  assert.equal(briefReport(s), undefined);
});

test('이전 보고의 업무 배정이나 코드 대신 근거와 일치하는 수행 결과를 요약한다', () => {
  const s = sample();
  s.report!.leadName = '기술이사';
  s.run.evidence.L = '개발자에게 주문 검사를 맡깁니다.';
  const header = '[Codex 격리 개발 · 검토 완료] 검토\n기술이사 · ' + s.run.evidence.L + '\n';
  s.report!.body = header + '취소 주문을 합계에서 제외했습니다.\n### 검증 범위\n검사 결과';
  assert.equal(briefReport(s)!.changes, '취소 주문을 합계에서 제외했습니다.');
  s.report!.body = header + '~~~txt\n예제에만 쓰인 문장입니다.\n~~~\n### 검증 범위\n검사 결과';
  assert.match(briefReport(s)!.changes, /본문과 근거/);
});

test('실패·모의·혼합 이력을 성공 판단에 쓰지 않고, 대표 보완 결과는 직접 검증과 구분한다', () => {
  const s = sample();
  s.report!.body = '실행했습니다.\n경로 D:\\secret\\hide.ts';
  s.report!.actual = 0;
  assert.match(briefReport(s)!.conclusion, /모의/);
  assert.doesNotMatch(briefReport(s)!.checks, /통과/);
  assert.doesNotMatch(JSON.stringify(briefReport(s)), /secret/);
  s.report!.body =
    '[합성 보고] 분석 요청 “검토”에 대한 모의 실행입니다. 예외를 보완하는 예시입니다.';
  assert.equal(briefReport(s)!.changes, '예외를 보완하는 예시입니다.');
  s.report!.body = '실행했습니다.';
  s.report!.actual = 1;
  s.run.status = s.run.events[0].status = s.post.status = 'failed';
  assert.match(briefReport(s)!.conclusion, /실패|완료하지 못/);
  assert.doesNotMatch(briefReport(s)!.decision, /원본 반영|업무 완료/);
  s.post.addenda = [
    {
      id: 'a',
      runId: 'r',
      reportId: 'c',
      version: 2,
      answerId: 'a',
      commentId: 'b',
      createdAt: '',
      body: '대표가 결과를 제공했습니다.',
    },
  ];
  assert.match(briefReport(s)!.changes, /보완.*대표/);
  assert.doesNotMatch(briefReport(s)!.checks, /통과/);
  assert.equal(briefReport({ ...s, report: { ...s.report!, runId: 'other' } }), undefined);
});

test('현재 회차에 속하는 실제 개발 결과만 승인하고 원본 반영 후에만 완료 표시한다', () => {
  const s = sample();
  assert.equal(deliveryReason(s), '');
  assert.ok(canApprove(s, delivery));
  const applied = {
    ...s,
    post: { ...s.post, approvalPending: false },
    report: { ...s.report!, appliedAt: new Date(0).toISOString() },
  };
  assert.ok(!canApprove(applied, delivery));
  assert.ok(canComplete(applied, undefined));
  assert.ok(!canApprove({ ...s, post: applied.post }, delivery));
  assert.ok(!canComplete(s, undefined));
  assert.ok(!canComplete(s, delivery));
  assert.ok(canComplete(s, { ...delivery, applied: true }));
  assert.ok(!canApprove(s, { ...delivery, applied: true }));
  assert.ok(!canApprove(s, { ...delivery, diff: '' }));
  assert.ok(!canApprove(s, { ...delivery, approvalScope: '' }));
  assert.ok(!canApprove(s, { ...delivery, base: 'not-a-commit' }));
  assert.ok(!canApprove({ ...s, execution: 'demo' }, delivery));
  assert.ok(!canApprove({ ...s, report: undefined }, delivery));
  assert.ok(!canApprove({ ...s, project: undefined }, delivery));
  const historical = { ...s, post: { ...s.post, runId: 'next', round: 2 } };
  assert.equal(deliveryReason(historical), '');
  assert.ok(!canApprove(historical, delivery));
  assert.ok(!canComplete(historical, { ...delivery, applied: true }));
  const demo = { ...s, report: { ...s.report!, actual: 0 } };
  assert.ok(!canApprove(demo, delivery));
  assert.ok(canComplete(demo, undefined));
  const analysis = {
    ...s,
    run: { ...s.run, mode: 'analysis' as const },
    report: { ...s.report!, mode: 'analysis' as const },
  };
  assert.ok(!canApprove(analysis, delivery));
  assert.ok(canComplete(analysis, undefined));
  for (const status of ['running', 'cancelled', 'failed', 'reconciling']) {
    const invalid = { ...s, run: { ...s.run, status }, post: { ...s.post, status } };
    assert.ok(!canApprove(invalid, delivery));
    assert.ok(!canComplete(invalid, { ...delivery, applied: true }));
  }
});

test('다른 업무, 회차, 프로젝트, 보고, 커밋과 검증 대상은 표시하지 않는다', () => {
  const s = sample();
  for (const key of ['projectId', 'postId', 'runId', 'reportId', 'tree', 'commit']) {
    const mismatch = { ...delivery, [key]: 'd'.repeat(40) };
    assert.ok(!matchesDelivery(s, mismatch));
    assert.ok(!canApprove(s, mismatch));
  }
  assert.ok(!matchesRound({ ...s, report: { ...s.report!, runId: 's' } }));
  assert.ok(!matchesRound({ ...s, project: { ...s.project!, id: 'other' } }));
  assert.ok(!matchesRound({ ...s, run: { ...s.run, postId: 'other' } }));
});

test('누적 사용량은 실행별 마지막 기록만 세고 병렬 실행과 부분 누락을 구분한다', () => {
  const r = sample().run;
  const usage = (seq: number, tokens: number) =>
    event(seq, {
      kind: 'usage.updated',
      activity: { node: 'D', state: '누적 사용량', names: [], tokens },
    });
  r.events = [
    event(1, { attempt: { id: 'a', node: 'D', role: 'dev' } }),
    usage(2, 9),
    event(3, { attempt: { id: 'b', node: 'X', role: 'qa' } }),
    usage(4, 31),
    event(5, {
      kind: 'attempt.finished',
      finish: 'a',
      execution: {
        node: 'D',
        tokens: 37,
        model: 'test',
        effort: '',
        why: '',
        skipped: [],
        guides: [],
        skills: [],
      },
    }),
    usage(6, 100),
    event(7, { kind: 'round.closed' }),
  ];
  assert.equal(runUsage(r).tokens, undefined);
  r.seq = 4;
  assert.deepEqual(runUsage(r), { known: 1, attempts: 2, tokens: 31, elapsed: undefined });
  r.seq = 7;
  assert.deepEqual(runUsage(r), { known: 1, attempts: 2, tokens: 37, elapsed: 6000 });
});

test('해당 시점에 제출된 자료만 노출하고 다른 프로젝트의 직원과 중복 근거를 제외한다', () => {
  const r: Run = sample().run;
  r.settings = {
    members: [
      {
        name: '담당자',
        id: 'one',
        projectId: 'project',
        active: true,
        role: 'dev',
        position: '개발',
      },
      {
        name: '다른 직원',
        id: 'two',
        projectId: 'other',
        active: true,
        role: 'qa',
        position: '검토',
      },
    ],
  } as Run['settings'];
  r.events = [
    event(1, {
      kind: 'round.created',
      add: [
        { id: 'D', role: 'dev', parents: [], title: '작업', state: 'running' },
        { id: 'Q', role: 'qa', parents: ['D'], title: '검토', state: 'waiting' },
        { id: 'F', role: 'system', parents: [], title: '보고', state: 'waiting' },
      ],
    }),
    event(2, { attempt: { node: 'D', id: 'd', role: 'dev' } }),
    event(3, {
      kind: 'attempt.finished',
      finish: 'd',
      changes: { D: 'passed' },
      evidence: ['doc', 'missing', 'blank'],
    }),
    event(4, { attempt: { node: 'Q', id: 'q', role: 'qa' } }),
    event(5, {
      kind: 'attempt.finished',
      finish: 'q',
      changes: { Q: 'changes_requested' },
      evidence: ['qa'],
    }),
    event(6, { kind: 'round.closed', report: { summary: '결과', evidence: ['qa', 'doc'] } }),
  ];
  r.evidence = { doc: '문서', blank: '  ', qa: '보완 필요', other: '미제출' };
  r.seq = 3;
  assert.deepEqual(
    resultData(r).documents.map((d) => d.text),
    ['문서'],
  );
  r.seq = 6;
  const data = resultData(r);
  assert.deepEqual(
    data.documents.map((d) => d.text),
    ['문서', '보완 필요'],
  );
  assert.deepEqual(
    data.issues.map((d) => d.id),
    ['Q'],
  );
  assert.deepEqual(
    data.people.map((person) => person.name),
    ['담당자'],
  );
});
