import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../apps/server/store.ts';
import { acceptsCommand, executionLabel } from '../apps/web/src/execution.ts';
import { decisionTarget, reviewState } from '../apps/web/src/inboxModel.ts';
import { timeline } from '../apps/web/src/chatTimeline.ts';
import { projectFlow, deliveryHistory } from '../apps/web/src/graphLayout.ts';
import { usageLabel } from '../apps/web/src/ownerModel.ts';
import { briefReport } from '../apps/web/src/reportBrief.ts';
import {
  canComplete,
  canApprove,
  deliveryReason,
  resultData,
  type WorkScope,
} from '../apps/web/src/resultData.ts';
import { setPreferences, t as tr } from '../apps/web/src/i18n.ts';
import { restorePending, type Pending } from '../apps/web/src/api.ts';

test('외부 작업은 대화·대표실·업무 흐름에서 AI 실행이나 가상 검증을 만들지 않는다', (t) => {
  const store = new Store(':memory:', false);
  t.after(() => {
    store.close();
    setPreferences({ display: 'ko', ai: 'display' });
  });
  const project = store.projects().find((p) => p.id === 'p-demo')!;
  const { postId } = store.recordExternal('review-ui', {
    projectId: project.id,
    boardId: project.boards[0].id,
    projectVersion: project.version,
    title: '작업 기록',
    instruction: '로컬 검토',
    report: '## 검토 결과\n\n통합 테스트는 미확인',
  });
  const post = store.detail(postId);
  const run = store.run(post.runId);
  const report = post.comments[0];
  const scope: WorkScope = { post, run, report, project, execution: 'codex' };
  const row = store.owner({ section: 'decisions' }).items.find((item) => item.id === postId);
  assert.ok(row);
  assert.equal(row.reason, 'review');
  assert.equal(row.qaPassed, 0);
  assert.equal(row.calls, 0);
  assert.deepEqual(row.staff, []);
  assert.equal(reviewState(post), 'pendingReview');
  assert.equal(decisionTarget(post)?.tab, 'report');
  assert.equal(canComplete(scope, undefined), true);
  assert.equal(canApprove(scope, undefined), false);
  assert.equal(deliveryHistory(run, post), undefined);
  assert.deepEqual(
    projectFlow(run, run.seq).nodes.map((n) => n.id),
    ['S', 'F'],
  );
  assert.deepEqual(
    timeline(post, [run]).map((r) => r.kind),
    ['instruction', 'report'],
  );
  assert.equal(resultData(run).checks, undefined);
  assert.deepEqual(resultData(run).people, []);
  assert.equal(briefReport(scope), undefined);
  for (const display of ['ko', 'en'] as const) {
    setPreferences({ display, ai: 'display' });
    const label = display === 'ko' ? '외부 작업' : 'External work';
    assert.equal(executionLabel(false, run.mode, run.settings?.external), label);
    assert.equal(usageLabel(row), label);
    assert.equal(usageLabel({ ...row, external: null }), tr('workflow.simulation'));
    assert.equal(deliveryReason(scope), tr('tasks.externalNotRun'));
  }
  assert.equal(store.detail(postId).completedAt, null);
});

test('응답이 유실된 외부 작업은 최초 등록한 환경에서만 같은 요청으로 재확인한다', (t) => {
  const key = 'office.pending.v1';
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const command: Pending = {
    path: '/external-posts',
    body: { title: '기록' },
    key: 'external-ui',
    execution: 'demo',
  };
  const storage = new Map([[key, JSON.stringify(command)]]);
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  });
  assert.equal(acceptsCommand('codex', command.path, command.body, command.execution), false);
  assert.equal(restorePending('codex'), null);
  assert.deepEqual(restorePending('demo'), command);
  assert.equal(acceptsCommand('demo', command.path, command.body, command.execution), true);
  storage.set(key, JSON.stringify({ ...command, execution: 'codex' }));
  assert.equal(acceptsCommand('demo', command.path, command.body, 'codex'), false);
  assert.equal(acceptsCommand('codex', command.path, command.body, 'codex'), true);
  assert.deepEqual(restorePending('codex'), { ...command, execution: 'codex' });
});
