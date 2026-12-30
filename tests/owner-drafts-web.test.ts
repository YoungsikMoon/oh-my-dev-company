import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DraftRequest, DraftResult, DraftScope } from '../packages/contracts/drafts.ts';
import { ownerDraft, type DraftStatus, taskScope } from '../apps/web/src/ownerDraft.ts';
import { editorSlot } from '../apps/web/src/taskDrafts.ts';

const thread: DraftScope = { kind: 'comment', postId: 'p', parentId: 'c' };
const rejected = (status: number) => Object.assign(new Error(), { status });

test('의논 창의 위치를 옮겨도 최초 위치의 임시 편집본과 제목을 덮지 않는다', () => {
  const discussion = {
    messages: [],
    input: '',
    options: [],
    recovery: { boardId: 'orders' },
    domainId: 'shop',
  };
  assert.equal(editorSlot({ projectId: 'p', discussion }), JSON.stringify(['p', '', 'orders']));
  assert.equal(
    editorSlot({ projectId: 'p', discussion: { ...discussion, recovery: {} } }),
    JSON.stringify(['p', 'shop', '']),
  );
  assert.equal(
    editorSlot({ projectId: 'p', discussion: { ...discussion, recovery: undefined } }),
    undefined,
  );
});

test('이미 소비된 초안과 새 범위로 옮겨온 입력은 명시적으로 다시 선택한다', async () => {
  for (const revision of [0, 3]) {
    const f = fixture('이전 위치 글', { revision });
    await f.session.load();
    assert.equal(f.latest().phase, 'choice');
    assert.equal(await f.session.prepare('이전 위치 글', 'k'), false);
    assert.equal(f.requests.length, 1);
  }
});

test('자동 생성 문구에는 전송 예약이 없으며 의논 성공은 해당 초안만 비운다', async () => {
  const f = fixture();
  await f.session.load();
  assert(await f.session.prepare('자동 입력', 'k0'));
  assert.equal(f.requests.length, 1);
  f.session.edit('직접 입력');
  assert(await f.session.prepare('직접 입력', 'k1'));
  await f.session.consume('직접 입력');
  assert.deepEqual(f.db(), { revision: 2 });
});

function fixture(initial = '', saved: DraftResult = { revision: 0 }) {
  const states: DraftStatus[] = [];
  const restored: string[] = [];
  const requests: DraftRequest[] = [];
  const gates: (() => Promise<void>)[] = [];
  const session = ownerDraft(
    thread,
    initial,
    async (request) => {
      requests.push(request);
      await gates.shift()?.();
      if (request.op === 'read') return saved;
      if (request.revision !== saved.revision) throw rejected(409);
      saved = {
        revision: saved.revision + 1,
        ...(request.op !== 'clear' && { text: request.text }),
        ...(request.op === 'prepare' && { uncertain: true }),
      };
      return saved;
    },
    (v) => states.push(v),
    (v) => restored.push(v),
  );
  return {
    session,
    requests,
    restored,
    latest: () => states.at(-1)!,
    db: () => saved,
    replace: (v: DraftResult) => {
      saved = v;
    },
    suspend() {
      let resolve!: () => void, reject!: (e: Error) => void;
      const promise = new Promise<void>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      gates.push(() => promise);
      return { resolve, reject };
    },
  };
}

test('지시 초안은 프로젝트·도메인·채널 선택을 구별하고 자동 지정된 첫 채널에 묶지 않는다', () => {
  const boards = [{ id: 'b', domainId: 'd', archived: false, active: true }];
  assert.deepEqual(taskScope(boards), { kind: 'task' });
  assert.deepEqual(taskScope(boards, 'd'), { kind: 'task', domainId: 'd' });
  assert.deepEqual(taskScope(boards, undefined, 'b'), {
    kind: 'task',
    domainId: 'd',
    boardId: 'b',
  });
  assert.equal(taskScope(boards, 'other', 'b'), undefined);
  assert.equal(taskScope(boards, undefined, 'missing'), undefined);
  assert.equal(taskScope([{ ...boards[0], archived: true }], undefined, 'b'), undefined);
});

test('안전한 재시작은 입력만 복원하고 요청이나 재전송은 만들지 않는다', async () => {
  const f = fixture('', { revision: 5, text: '검토해 주세요.' });
  await f.session.load();
  assert.deepEqual(f.restored, ['검토해 주세요.']);
  assert.equal(f.latest().phase, 'restored');
  await f.session.flush();
  assert.deepEqual(f.requests, [{ op: 'read', scope: thread }]);
  const uncertain = fixture('', { revision: 3, text: '응답 유실', uncertain: true });
  await uncertain.session.load();
  assert.deepEqual(uncertain.restored, []);
  assert.equal(uncertain.latest().phase, 'choice');
  assert.equal(await uncertain.session.prepare('', 'req'), false);
  uncertain.session.choose('restore');
  assert.deepEqual(uncertain.restored, ['응답 유실']);
  assert.equal(uncertain.requests.length, 1);
});

test('늦게 도착한 저장본은 새 입력을 덮지 않고 사용자가 현재 입력을 선택할 때만 교체한다', async () => {
  const f = fixture('', { revision: 8, text: '기존' });
  const hold = f.suspend();
  const pending = f.session.load();
  f.session.edit('최신');
  hold.resolve();
  await pending;
  await f.session.flush();
  assert.equal(f.latest().phase, 'choice');
  assert.deepEqual(f.restored, []);
  assert.equal(f.db().text, '기존');
  assert.equal(await f.session.prepare('최신', 'k'), false);
  f.session.choose('keep');
  await f.session.flush();
  assert.deepEqual(f.db(), { revision: 9, text: '최신' });
});

test('키별 직렬 저장은 중간 입력을 생략하며 최신 revision만 소비한다', async () => {
  const f = fixture();
  await f.session.load();
  const hold = f.suspend();
  f.session.edit('첫 글');
  const first = f.session.flush();
  await new Promise<void>((resolve) => setImmediate(resolve));
  f.session.edit('중간 글');
  f.session.edit('마지막 글');
  const last = f.session.flush();
  hold.resolve();
  await Promise.all([first, last]);
  assert.deepEqual(
    f.requests.map((r) => r.op),
    ['read', 'save', 'save'],
  );
  assert.deepEqual(f.db(), { revision: 2, text: '마지막 글' });
  assert(await f.session.prepare('마지막 글', 'req'));
  assert.deepEqual(f.requests.at(-1), {
    op: 'prepare',
    revision: 2,
    scope: thread,
    text: '마지막 글',
    requestKey: 'req',
  });
  f.session.edit('전송 뒤 새 글');
  await f.session.flush();
  await f.session.consume('마지막 글');
  assert.equal(f.db().text, '전송 뒤 새 글');
});

test('저장 경합은 최신판을 조회한 뒤 대기하며 남의 글을 지우지 않는다', async () => {
  const f = fixture();
  await f.session.load();
  f.session.edit('입력');
  f.replace({ revision: 8, text: '다른 창' });
  await f.session.flush();
  assert.equal(f.latest().phase, 'choice');
  assert.equal(f.db().text, '다른 창');
  f.session.choose('restore');
  assert.deepEqual(f.restored, ['다른 창']);
  f.replace({ revision: 9, text: '추가 수정' });
  await f.session.consume('다른 창');
  assert.equal(f.db().text, '추가 수정');
});

test('저장 응답이 끊기면 실제 저장본 대조, 민감정보 422 거절은 일반 전송을 막지 않는다', async () => {
  const f = fixture();
  await f.session.load();
  const hold = f.suspend();
  f.session.edit('저장된 글');
  const done = f.session.flush();
  await new Promise<void>((resolve) => setImmediate(resolve));
  f.replace({ revision: 1, text: '저장된 글' });
  hold.reject(rejected(503));
  await done;
  assert.deepEqual(
    f.requests.map((r) => r.op),
    ['read', 'save', 'read'],
  );
  assert.equal(f.latest().phase, 'saved');
  const deny = f.suspend();
  f.session.edit('저장 거절');
  const refused = f.session.flush();
  await new Promise<void>((resolve) => setImmediate(resolve));
  deny.reject(rejected(422));
  await refused;
  assert.equal(f.latest().phase, 'refused');
  assert(await f.session.prepare('저장 거절', 'req'));
  assert.equal(f.db().text, '저장된 글');
});
