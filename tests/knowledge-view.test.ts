import assert from 'node:assert/strict';
import test from 'node:test';
import {
  memoryDraft,
  canShareWithAgent,
  memoryAccess,
  moveMemory,
  memoryScope,
  matchesText,
} from '../apps/web/src/knowledgeView.ts';
import type { KnowledgeMemory } from '../packages/contracts/knowledge.ts';

const owner: KnowledgeMemory = {
  id: 'memory1',
  source: 'owner',
  updatedAt: '2026-12-01T01:00:00Z',
  text: '회귀 검사',
  stale: false,
  shareAgent: true,
  shareAI: true,
};

test('처음에는 로컬에만 저장하고 기억 범위 변경과 재검토는 두 공유 동의를 초기화한다', () => {
  const local = memoryDraft(1);
  assert.equal(local.shareAI, false);
  assert.equal(local.shareAgent, false);
  const existing = memoryDraft(3, owner);
  assert.equal(existing.shareAgent, true);
  const domain = moveMemory(existing, 'domain:orders');
  assert.equal(domain.domainId, 'orders');
  assert.equal(domain.shareAgent, false);
  assert.equal(domain.shareAI, false);
  assert.equal(canShareWithAgent(domain), false);
  const post = moveMemory({ ...domain, shareAI: true }, 'post:recent');
  assert.equal(post.domainId, undefined);
  assert.equal(post.shareAI, false);
  assert.equal(memoryScope(post), 'post:recent');
  assert.equal(canShareWithAgent(post), false);
  const stale = memoryDraft(5, { ...owner, stale: true });
  assert.equal(stale.shareAgent, false);
  assert.equal(stale.shareAI, false);
  assert.equal(stale.text, owner.text);
});

test('이전 업무에서 직접 남긴 기억은 프로젝트 공통이어도 외부 AI 조회 대상에서 제외한다', () => {
  const note = memoryDraft(9, undefined, 'task1');
  assert.equal(memoryScope(note), 'project');
  assert.equal(note.sourcePostId, 'task1');
  assert.equal(note.text, '');
  assert.equal(canShareWithAgent(note), false);
  assert.equal(memoryDraft(9, { ...owner, sourcePostId: 'task1' }).shareAgent, false);
  assert.equal(memoryAccess({ ...owner, stale: true }), '재검토 필요');
  assert(matchesText(' ai ', owner.text, memoryAccess(owner)));
  assert(!matchesText('주문', owner.text, memoryAccess(owner)));
});
