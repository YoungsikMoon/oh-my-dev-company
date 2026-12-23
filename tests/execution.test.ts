import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptsCommand,
  defaultMode,
  executionFor,
  teamChoice,
  previewFiles,
  setFileIncluded,
  unavailableReason,
} from '../apps/web/src/execution.ts';
test('한 업무에서 프로젝트를 오가도 전송 제외는 각 프로젝트의 파일 경로에 남는다', () => {
  const first = setFileIncluded(new Map(), 'a', 'src/index.ts', false);
  const second = setFileIncluded(first, 'b', 'src/index.ts', false);
  const changed = setFileIncluded(second, 'b', 'src/index.ts', true);
  assert.deepEqual(
    ['test.ts', 'src/index.ts'].filter((path) => !changed.get('a')?.has(path)),
    ['test.ts'],
  );
  assert.equal(changed.has('b'), false);
  assert.equal(second.get('b')?.has('src/index.ts'), true);
  assert.equal(first.has('b'), false);
});

test('같은 초안은 다시 찾은 파일 순서로 제외 번호를 계산하고 새 초안은 독립적이다', () => {
  const original = ['src/a.ts', 'src/b.ts', 'src/d.ts'].map((path) => ({
    path,
    bytes: 8,
    reason: '관련 파일',
  }));
  const draft = { omitted: setFileIncluded(undefined, 'p', original[1].path, false) };
  const hidden = draft.omitted.get('p');
  assert.deepEqual(previewFiles(original, hidden).excluded, [1]);
  const reordered = [original[1], original[0]];
  assert.deepEqual(previewFiles(reordered, hidden), { selected: [original[0]], excluded: [0] });
  assert.deepEqual(previewFiles([original[1]], hidden).selected, []);
  assert.deepEqual(previewFiles([original[0]], hidden).excluded, []);
  assert.deepEqual(previewFiles(reordered).excluded, []);
  assert.deepEqual(previewFiles(reordered, draft.omitted.get('other')).excluded, []);
  const restored = setFileIncluded(draft.omitted, 'p', original[1].path, true);
  assert.deepEqual(previewFiles(reordered, restored.get('p')).selected, reordered);
});

test('새 업무와 추가 지시는 자동 배정에 같은 프로젝트 한도를 사용한다', () => {
  assert.deepEqual(teamChoice(), { auto: true, turns: 12 });
  for (const turns of [3, 4, 5, 6, 7, 11, 14]) {
    const live = {
      version: 2,
      ...teamChoice(turns),
      sourceStamp: 'a'.repeat(64),
      excluded: [0, 3],
    };
    assert.deepEqual(live, {
      version: 2,
      auto: true,
      turns,
      sourceStamp: 'a'.repeat(64),
      excluded: [0, 3],
    });
    for (const path of ['/posts', '/posts/post/follow-ups']) {
      assert.equal(acceptsCommand('codex', path, { live }), true);
      assert.equal(acceptsCommand('demo', path, { live }), false);
    }
  }
});

test('일반 세션은 Codex 설정이 필요하고 모의 업무를 일반 세션으로 재전송하지 않는다', () => {
  const normal = executionFor({ cursor: 0, demo: false, liveDevelopment: true });
  const demo = executionFor({ cursor: 0, demo: true, liveDevelopment: false });
  assert.equal(normal, 'codex');
  assert.equal(demo, 'demo');
  assert.equal(defaultMode('development'), 'development');
  assert.equal(defaultMode('bug'), 'development');
  assert.equal(defaultMode('analysis'), 'analysis');
  assert.ok(unavailableReason(normal, undefined, 'development', undefined));
  assert.equal(unavailableReason(demo, undefined, 'development', undefined), '');
  for (const path of ['/posts', '/posts/post/follow-ups']) {
    assert.equal(acceptsCommand(normal, path, {}), false);
    assert.equal(acceptsCommand(normal, path, { live: { turns: 3, version: 1 } }), true);
    assert.equal(acceptsCommand(demo, path, { live: { turns: 3, version: 1 } }), false);
    assert.equal(acceptsCommand(demo, path, {}), true);
    assert.equal(acceptsCommand(executionFor({ cursor: 0 }), path, {}), false);
  }
  assert.equal(acceptsCommand(demo, '/runs/run/apply', {}), false);
});
