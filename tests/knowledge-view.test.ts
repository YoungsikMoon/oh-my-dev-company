import assert from 'node:assert/strict';
import test from 'node:test';
import {
  memoryDraft,
  proposalDraft,
  canMergeMemory,
  memorySharingLocked,
  hideMemory,
  canShareWithAgent,
  memoryAccess,
  moveMemory,
  memoryScope,
  matchesText,
} from '../apps/web/src/knowledgeView.ts';
import type { KnowledgeMemory, KnowledgeView } from '../packages/contracts/knowledge.ts';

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

test('AI 제안은 출처 업무와 도메인에 고정하고 승인과 공유는 분리한다', () => {
  const proposal: NonNullable<KnowledgeView['suggestions']>[number] = {
    postId: 'order1',
    title: '주문 합계',
    domainId: 'orders',
    text: '취소한 주문은 집계에서 제외합니다.',
    stamp: 'a'.repeat(64),
    verifiedAt: owner.updatedAt,
    files: ['src/rules.ts'],
    similarIds: [],
    conflictIds: [],
  };
  const draft = proposalDraft(5, proposal);
  assert.deepEqual(JSON.parse(JSON.stringify(draft)), {
    revision: 5,
    op: 'save',
    sourcePostId: 'order1',
    domainId: 'orders',
    text: proposal.text,
    proposalStamp: proposal.stamp,
    shareAI: false,
    shareAgent: false,
  });
  assert.equal(canShareWithAgent(draft), false);
  assert.deepEqual(moveMemory(draft, 'project'), draft);
  const approved = memoryDraft(6, { ...owner, sourcePostId: 'order1', domainId: 'orders' });
  assert.deepEqual(moveMemory(approved, 'project'), approved);
  assert.deepEqual(moveMemory(approved, 'domain:other'), approved);
});

test('만료 기억은 명시적으로 확인해야 다시 공유할 수 있고, 상충 기억은 재확인만으로 공유할 수 없다', () => {
  const expired = { ...owner, expired: true, stale: true };
  assert.match(memoryAccess(expired), /만료/);
  assert.equal(memorySharingLocked(expired, false), true);
  assert.equal(memorySharingLocked(expired, true), false);
  const blocked = { ...expired, conflictIds: ['other'] };
  assert.match(memoryAccess(blocked), /상충/);
  assert.equal(memorySharingLocked(blocked, true), true);
  const revoked = hideMemory(4, { ...blocked, domainId: 'orders', sourcePostId: 'order1' });
  assert.deepEqual(JSON.parse(JSON.stringify(revoked)), {
    revision: 4,
    op: 'save',
    id: owner.id,
    text: owner.text,
    domainId: 'orders',
    sourcePostId: 'order1',
    shareAI: false,
    shareAgent: false,
  });
});

test('저장된 유사 기억은 범위와 출처가 모두 일치할 때만 통합할 수 있다', () => {
  const first = { ...owner, similarIds: ['memory2'] };
  const other = { ...owner, id: 'memory2' };
  assert.equal(canMergeMemory(first, other), true);
  assert.equal(canMergeMemory(first, first), false);
  assert.equal(canMergeMemory(owner, other), false);
  for (const scope of [{ domainId: 'orders' }, { postId: 'order1' }, { sourcePostId: 'order1' }])
    assert.equal(canMergeMemory(first, { ...other, ...scope }), false);
  assert.equal(canMergeMemory({ ...first, conflictIds: ['memory2'] }, other), false);
});
