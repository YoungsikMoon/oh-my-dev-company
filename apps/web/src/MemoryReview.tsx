import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import type {
  KnowledgeMemory,
  KnowledgeView,
  MemorySuggestion,
  MemoryAction,
} from '../../../packages/contracts/knowledge.ts';
import { canMergeMemory } from './knowledgeView';
import type { Edit } from './KnowledgeEditor';

const labels: Record<MemoryAction, string> = {
  added: '기억 저장',
  changed: '내용 또는 범위 변경',
  deleted: '기억 삭제',
  renewed: '기억 갱신',
  merged: '기억 통합',
  hidden: '비공개 전환',
  dismissed: '제안 거절',
};
export const date = (iso: string) =>
  new Date(iso).toLocaleString('ko-KR', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

type Reviewable = KnowledgeMemory | MemorySuggestion;
type Actions = {
  data: KnowledgeView;
  scope: (item: KnowledgeMemory) => string;
  begin: (entry: Omit<Edit, 'revision'>) => void;
  locked: boolean;
};

export function MemoryEvidence({ item }: { item: Reviewable }) {
  const createdAt = 'createdAt' in item ? item.createdAt : undefined;
  const { files, commit, verifiedAt } = item;
  if (!createdAt && !verifiedAt && !commit && !files?.length) return null;
  return (
    <details className="know-evidence">
      <summary>
        {verifiedAt || files?.length || commit ? '검증 근거' : '작성 정보'}
        {files?.length ? ' · 파일 ' + files.length + '개' : ''}
      </summary>
      {createdAt && (
        <div>
          작성 <time dateTime={createdAt}>{date(createdAt)}</time>
        </div>
      )}
      {verifiedAt && (
        <div>
          검증 <time dateTime={verifiedAt}>{date(verifiedAt)}</time>
        </div>
      )}
      {commit && (
        <div>
          커밋 <code>{commit}</code>
        </div>
      )}
      {!!files?.length && (
        <ul>
          {files.map((file) => (
            <li key={file}>{file}</li>
          ))}
        </ul>
      )}
    </details>
  );
}

export function MemoryComparison({
  item,
  data,
  scope,
  begin,
  locked,
}: Actions & { item: Reviewable }) {
  const related = data.memories.filter(
    (m) => item.conflictIds?.includes(m.id) || item.similarIds?.includes(m.id),
  );
  if (!related.length) return null;
  const conflicts = related.filter((m) => item.conflictIds?.includes(m.id)).length;
  return (
    <details className="know-comparison">
      <summary className={conflicts ? 'know-stale' : ''}>
        {[
          conflicts ? '상충 ' + conflicts + '건' : '',
          related.length > conflicts ? '유사 ' + (related.length - conflicts) + '건' : '',
        ]
          .filter(Boolean)
          .join(' · ')}{' '}
        비교
      </summary>
      {related.map((m) => (
        <div key={m.id}>
          <div className="know-meta">
            <b>
              {item.conflictIds?.includes(m.id) ? '상충' : '유사'} · {scope(m)}
            </b>
            {'id' in item && canMergeMemory(item, m) ? (
              <button
                type="button"
                className="link"
                disabled={locked}
                onClick={() => begin({ op: 'save', memory: item, merge: m })}
              >
                통합 검토
              </button>
            ) : (
              <button
                type="button"
                className="link"
                disabled={locked}
                onClick={() => begin({ op: 'save', memory: m })}
              >
                기존 기억 수정
              </button>
            )}
          </div>
          <p>{m.text}</p>
        </div>
      ))}
    </details>
  );
}

export function MemorySuggestions(
  props: Actions & { domain: (id: string) => string | undefined; openPost?: (id: string) => void },
) {
  const [all, expand] = useState(false);
  const {
    data: { suggestions },
    domain,
    openPost,
    begin,
    locked,
  } = props;
  if (!suggestions?.length) return null;
  return (
    <section className="know-suggestions" aria-label="AI 기억 제안">
      <header className="know-meta">
        <h2>
          <Sparkles size={16} aria-hidden />
          AI 기억 제안 {suggestions.length}건
        </h2>
        <span>대표 승인 전에는 AI가 참고하지 않습니다.</span>
      </header>
      {(all ? suggestions : suggestions.slice(0, 1)).map((item) => (
        <article key={item.stamp}>
          <div className="know-meta">
            <b>{domain(item.domainId) ?? '이전 도메인'}</b>
            {openPost ? (
              <button
                className="link know-title"
                type="button"
                onClick={() => openPost(item.postId)}
              >
                근거 업무 · {item.title}
              </button>
            ) : (
              <span>근거 업무 · {item.title}</span>
            )}
          </div>
          <p>{item.text}</p>
          <MemoryComparison {...props} item={item} />
          <div className="know-meta">
            <MemoryEvidence item={item} />
            <div className="know-controls">
              <button
                type="button"
                disabled={locked}
                className="plain"
                onClick={() => begin({ op: 'dismiss', proposal: item })}
              >
                거절
              </button>
              <button
                type="button"
                disabled={locked}
                className="link"
                onClick={() => begin({ op: 'save', proposal: item })}
              >
                검토 후 승인
              </button>
            </div>
          </div>
        </article>
      ))}
      {suggestions.length > 1 && (
        <button type="button" className="link" aria-expanded={all} onClick={() => expand(!all)}>
          {all ? '제안 접기' : '제안 ' + (suggestions.length - 1) + '건 더 보기'}
        </button>
      )}
    </section>
  );
}

export function MemoryHistory({ changes, memories }: Pick<KnowledgeView, 'changes' | 'memories'>) {
  if (!changes?.length) return null;
  return (
    <details className="know-changes">
      <summary>기억 변경 이력 {changes.length}건</summary>
      <ul className="know-list">
        {changes.map(({ id, at, action }, i) => {
          const memory =
            action !== 'dismissed' && action !== 'deleted' && memories.find((m) => m.id === id);
          return (
            <li key={i}>
              <div className="know-meta">
                <b>{labels[action]}</b>
                <time dateTime={at}>{date(at)}</time>
              </div>
              {memory && <span className="know-preview">현재 내용 · {memory.text}</span>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
