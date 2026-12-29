import type { KnowledgeInput, KnowledgeMemory } from '../../../packages/contracts/knowledge.ts';

type Submit = Extract<KnowledgeInput, { op: 'save' }>;
export function memoryDraft(
  revision: number,
  memory?: KnowledgeMemory,
  sourcePostId?: string,
): Submit {
  return {
    op: 'save',
    revision,
    id: memory?.id,
    domainId: memory?.domainId,
    postId: memory?.postId,
    sourcePostId: memory?.sourcePostId ?? sourcePostId,
    text: memory?.text ?? '',
    shareAI: !!memory?.shareAI && !memory.stale,
    shareAgent: !!memory?.shareAgent && !memory.stale && canShareWithAgent(memory),
  };
}

export function canShareWithAgent(item: Pick<Submit, 'sourcePostId' | 'postId' | 'domainId'>) {
  return !(item.sourcePostId || item.postId || item.domainId);
}
export function memoryScope(item: Submit) {
  return item.postId
    ? 'post:' + item.postId
    : item.domainId
      ? 'domain:' + item.domainId
      : 'project';
}
export function moveMemory(item: Submit, scope: string): Submit {
  return {
    ...item,
    domainId: scope.startsWith('domain:') ? scope.slice(7) : undefined,
    postId: scope.startsWith('post:') ? scope.slice(5) : undefined,
    shareAI: false,
    shareAgent: false,
  };
}

export function memoryAccess(m: KnowledgeMemory) {
  if (m.stale) return '재검토 필요';
  const audiences = [m.shareAI && 'AI 직원', m.shareAgent && '외부 AI'].filter(Boolean);
  return audiences.length ? audiences.join(' · ') : '이 PC만';
}

export function matchesText(query: string, ...fields: string[]) {
  const search = query.toLowerCase().trim();
  return !search || fields.some((item) => item.toLowerCase().includes(search));
}
