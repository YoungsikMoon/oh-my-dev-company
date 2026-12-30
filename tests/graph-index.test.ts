import test from 'node:test';
import assert from 'node:assert/strict';
import { indexGraph } from '../apps/web/src/graphIndex.ts';
test('여러 병렬 열과 협업 연결을 한 번 순회해 높이·상태·대화 방향을 유지한다', () => {
  const nodes = Array.from({ length: 1200 }, (_, i) => ({
    id: 'n' + i,
    column: Math.floor(i / 3),
    state: i % 2 ? 'running' : 'waiting',
  }));
  let seen = 0;
  const source = new Proxy(nodes, {
    get(a, k, r) {
      if (typeof k === 'string' && /^\d+$/.test(k)) seen++;
      return Reflect.get(a, k, r);
    },
  });
  const { heights, byId, pair } = indexGraph(source);
  assert.equal(heights.size, 400);
  for (const [i, node] of nodes.entries()) {
    assert.equal(heights.get(node.column), 3);
    assert.equal(byId.get(node.id), node);
    if (i) assert.deepEqual(pair(node.id, nodes[i - 1].id), [nodes[i - 1], node]);
  }
  assert(!pair('n0', 'n0'));
  assert(!pair('n0', 'unknown'));
  assert(!pair('missing', 'n0'));
  assert.equal(seen, nodes.length);
});
