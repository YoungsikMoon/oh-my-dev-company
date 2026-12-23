import assert from 'node:assert/strict';
import test from 'node:test';
import { startForm } from '../apps/web/src/newTaskForm.ts';
import { clearSubmitted, taskContext, writeDraft } from '../apps/web/src/taskDrafts.ts';

test('전체 업무에서 열어 본 업무의 프로젝트와 채널을 사용하고 명시적인 선택을 존중한다', () => {
  const selected = { projectId: 'attendance', boardId: 'ui' };
  const all = taskContext('', '', selected);
  assert.equal(all.projectId, 'attendance');
  assert.equal(all.boardId, 'ui');
  assert.equal(all.scope, taskContext('attendance', 'ui').scope);
  assert.equal(taskContext('attendance', '', selected).boardId, 'ui');
  assert.equal(taskContext('attendance', 'other', selected).boardId, 'other');
  assert.deepEqual(taskContext('orders', '', selected), taskContext('orders', ''));
  assert.equal(taskContext('', '').projectId, '');
  assert.notEqual(all.scope, taskContext('', '', { ...selected, projectId: 'orders' }).scope);
});

test('재전송이 성공하면 현재 채널이나 등록 위치와 무관하게 처음 전송한 초안만 정리한다', () => {
  const a = taskContext('orders', 'general').scope;
  const b = taskContext('orders', 'development').scope;
  const form = { ...startForm([]), projectId: 'orders', boardId: 'development', title: '업무' };
  // A can select B as the destination. Even identical text in B belongs to another draft.
  const saved = writeDraft({}, b, { ...form });
  const sending = writeDraft(saved, a, form, 'send-a');
  const remaining = clearSubmitted(sending, 'send-a');
  assert.deepEqual(remaining, saved);
  assert.equal(remaining[b], saved[b]);
  assert.equal(clearSubmitted(remaining, 'send-a'), remaining);
  assert.equal(clearSubmitted(sending, 'unknown-key'), sending);
});

test('이전 전송 결과가 늦게 도착해도 새로 썼거나 다시 제출한 초안을 지우지 않는다', () => {
  const scope = taskContext('orders', 'general').scope;
  const original = { ...startForm([]), title: '업무 A' };
  const sent = writeDraft({}, scope, original, 'first');
  const edited = writeDraft(sent, scope, { ...original, title: '업무 B' });
  assert.equal(clearSubmitted(edited, 'first'), edited);
  const replaced = writeDraft(edited, scope, original, 'second');
  assert.equal(clearSubmitted(replaced, 'first'), replaced);
  assert.deepEqual(clearSubmitted(replaced, 'second'), {});
});
