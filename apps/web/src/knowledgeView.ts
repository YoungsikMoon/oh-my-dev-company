import { t as tr } from './i18n.ts';
import type {
  KnowledgeInput,
  KnowledgeMemory,
  MemorySuggestion,
} from '../../../packages/contracts/knowledge.ts';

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
export function scopeLocked(
  item: Submit,
  original: Pick<Submit, 'id' | 'sourcePostId' | 'domainId'> = item,
) {
  return !!(
    item.proposalStamp ||
    item.mergeId ||
    (original.id && original.sourcePostId && original.domainId)
  );
}
export function moveMemory(item: Submit, scope: string, original?: KnowledgeMemory): Submit {
  if (scopeLocked(item, original)) return item;
  return {
    ...item,
    domainId: scope.startsWith('domain:') ? scope.slice(7) : undefined,
    postId: scope.startsWith('post:') ? scope.slice(5) : undefined,
    shareAI: false,
    shareAgent: false,
  };
}

export function memoryAccess(m: KnowledgeMemory) {
  if (m.conflictIds?.length) return tr('projects.conflictSharingPaused');
  if (m.expired) return tr('projects.expiredSharingPaused');
  if (m.stale) return tr('projects.reviewNeeded2');
  const audiences = [
    m.shareAI && tr('projects.aiTeam'),
    m.shareAgent && tr('projects.externalAi'),
  ].filter(Boolean);
  return audiences.length ? audiences.join(' · ') : tr('projects.thisPcOnly');
}

export function matchesText(query: string, ...fields: string[]) {
  const search = query.toLowerCase().trim();
  return !search || fields.some((item) => item.toLowerCase().includes(search));
}

export function proposalDraft(revision: number, proposal: MemorySuggestion): Submit {
  return {
    ...memoryDraft(revision, undefined, proposal.postId),
    proposalStamp: proposal.stamp,
    text: proposal.text,
    domainId: proposal.domainId,
  };
}

export function hideMemory(revision: number, memory: KnowledgeMemory): Submit {
  return { ...memoryDraft(revision, memory), shareAI: false, shareAgent: false };
}

export function memorySharingLocked(
  item: KnowledgeMemory | MemorySuggestion | undefined,
  renew: boolean,
) {
  return !!item && (!!item.conflictIds?.length || ('expired' in item && !!item.expired && !renew));
}

export function canMergeMemory(a: KnowledgeMemory, b: KnowledgeMemory) {
  return (
    a.id !== b.id &&
    !a.stale &&
    !b.stale &&
    !a.conflictIds?.length &&
    !b.conflictIds?.length &&
    !!a.similarIds?.includes(b.id) &&
    a.domainId === b.domainId &&
    a.postId === b.postId &&
    a.sourcePostId === b.sourcePostId
  );
}
