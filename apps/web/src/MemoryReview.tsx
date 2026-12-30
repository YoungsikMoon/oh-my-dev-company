import { counter, t as tr, locale } from './i18n.ts';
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
  get added() {
    return tr('projects.saveMemory');
  },
  get changed() {
    return tr('projects.contentOrScopeChanged');
  },
  get deleted() {
    return tr('projects.deleteMemory2');
  },
  get renewed() {
    return tr('projects.memoryRefreshed');
  },
  get merged() {
    return tr('projects.memoriesMerged');
  },
  get hidden() {
    return tr('projects.madePrivate');
  },
  get dismissed() {
    return tr('projects.rejectSuggestion');
  },
};
export const date = (iso: string) =>
  new Date(iso).toLocaleString(locale(), {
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
        {verifiedAt || files?.length || commit
          ? tr('projects.verificationEvidence')
          : tr('projects.authorDetails')}
        {files?.length ? tr('projects.files') + files.length + counter('items') : ''}
      </summary>
      {createdAt && (
        <div>
          {tr('projects.created')} <time dateTime={createdAt}>{date(createdAt)}</time>
        </div>
      )}
      {verifiedAt && (
        <div>
          {tr('projects.verified')} <time dateTime={verifiedAt}>{date(verifiedAt)}</time>
        </div>
      )}
      {commit && (
        <div>
          {tr('delivery.commit')} <code>{commit}</code>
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
          conflicts ? tr('projects.conflicts') + conflicts + counter('entries') : '',
          related.length > conflicts
            ? tr('projects.similar') + (related.length - conflicts) + counter('entries')
            : '',
        ]
          .filter(Boolean)
          .join(' · ')}{' '}
        {tr('projects.compare')}
      </summary>
      {related.map((m) => (
        <div key={m.id}>
          <div className="know-meta">
            <b>
              {item.conflictIds?.includes(m.id)
                ? tr('projects.conflicting')
                : tr('projects.similar2')}{' '}
              · {scope(m)}
            </b>
            {'id' in item && canMergeMemory(item, m) ? (
              <button
                type="button"
                className="link"
                disabled={locked}
                onClick={() => begin({ op: 'save', memory: item, merge: m })}
              >
                {tr('projects.reviewMerge')}
              </button>
            ) : (
              <button
                type="button"
                className="link"
                disabled={locked}
                onClick={() => begin({ op: 'save', memory: m })}
              >
                {tr('projects.editExistingMemory')}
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
    <section className="know-suggestions" aria-label={tr('projects.suggestedMemories')}>
      <header className="know-meta">
        <h2>
          <Sparkles size={16} aria-hidden />
          {tr('projects.suggestedMemories')} {suggestions.length}
          {counter('entries')}
        </h2>
        <span>{tr('projects.theAiWontUseTheseUntilYouApprove')}</span>
      </header>
      {(all ? suggestions : suggestions.slice(0, 1)).map((item) => (
        <article key={item.stamp}>
          <div className="know-meta">
            <b>{domain(item.domainId) ?? tr('projects.previousDomain')}</b>
            {openPost ? (
              <button
                className="link know-title"
                type="button"
                onClick={() => openPost(item.postId)}
              >
                {tr('projects.sourceTask2')} {item.title}
              </button>
            ) : (
              <span>
                {tr('projects.sourceTask2')} {item.title}
              </span>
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
                {tr('projects.reject')}
              </button>
              <button
                type="button"
                disabled={locked}
                className="link"
                onClick={() => begin({ op: 'save', proposal: item })}
              >
                {tr('projects.reviewAndApprove')}
              </button>
            </div>
          </div>
        </article>
      ))}
      {suggestions.length > 1 && (
        <button type="button" className="link" aria-expanded={all} onClick={() => expand(!all)}>
          {all
            ? tr('projects.hideSuggestions')
            : tr('projects.extraProposals', { count: suggestions.length - 1 })}
        </button>
      )}
    </section>
  );
}

export function MemoryHistory({ changes, memories }: Pick<KnowledgeView, 'changes' | 'memories'>) {
  if (!changes?.length) return null;
  return (
    <details className="know-changes">
      <summary>
        {tr('projects.memoryHistory')} {changes.length}
        {counter('entries')}
      </summary>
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
              {memory && (
                <span className="know-preview">
                  {tr('projects.currentText')} {memory.text}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
