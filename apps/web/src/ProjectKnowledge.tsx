import { counter, t as tr } from './i18n.ts';
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookPlus, ChevronDown, FileSearch, Plus, RefreshCw } from 'lucide-react';
import type { Project } from '../../../packages/contracts/index.ts';
import type { KnowledgeMemory, KnowledgeView } from '../../../packages/contracts/knowledge.ts';
import { api, client, explain } from './api';
import { projectPath } from './ManagementForms';
import { hideMemory, matchesText, memoryAccess } from './knowledgeView';
import { KnowledgeEditor, type Save, type Write, type Edit } from './KnowledgeEditor';
import {
  date,
  MemoryComparison,
  MemoryEvidence,
  MemoryHistory,
  MemorySuggestions,
} from './MemoryReview';
import './projectKnowledge.css';

type Props = {
  project: Project;
  demo: boolean;
  blocked: boolean;
  openPost?: (id: string) => void;
  openEditor?: (edit: string) => void;
  openAi: () => void;
};
const kinds = {
  get owner() {
    return tr('desk.needsAttention');
  },
  get verified() {
    return tr('projects.verificationRecord');
  },
  get inferred() {
    return tr('projects.aiEstimate');
  },
};
export function ProjectKnowledge(props: Props) {
  const { project, demo, blocked, openPost, openEditor, openAi } = props;
  const path = projectPath(project) + '/knowledge';
  const key = ['knowledge', project.id];
  // Memories stay out of local/session storage. Drop the cache on leaving this project.
  const query = useQuery({
    queryKey: key,
    gcTime: 0,
    staleTime: 0,
    queryFn: ({ signal }) =>
      api<KnowledgeView>(path, {
        signal,
        key: crypto.randomUUID(),
        body: { op: 'read' },
        timeoutMs: 30000,
      }),
  });
  const data = query.data;
  const [editing, edit] = useState<Edit>();
  const [filter, search] = useState('');
  const [all, expand] = useState(false);
  const [showHistory, setHistory] = useState(false);
  const [error, fail] = useState('');
  const [notice, notify] = useState('');
  const [pending, start] = useState<Write['op']>();
  const lock = useRef(false);
  const disabled = blocked || project.archived || query.isFetching || query.isError;
  const locked = disabled || !!pending;
  const close = () => {
    edit(undefined);
    fail('');
  };
  const save: Save = async (input) => {
    if (disabled || lock.current || input.revision !== data?.revision) return false;
    lock.current = true;
    start(input.op);
    fail('');
    notify('');
    try {
      const saved = await api<KnowledgeView>(path, {
        key: crypto.randomUUID(),
        body: input,
        timeoutMs: 120000,
      });
      await client.cancelQueries({ queryKey: key });
      client.setQueriesData<KnowledgeView>({ queryKey: key, exact: true }, (current) =>
        current && current.revision > saved.revision ? current : saved,
      );
      if (input.op === 'save' || input.op === 'delete') {
        void client.invalidateQueries({ queryKey: ['projects'] });
        void client.invalidateQueries({ queryKey: ['ai', project.id] });
      }
      if (input.op === 'save') {
        search('');
        expand(false);
      }
      notify(
        {
          save: tr('projects.memorySaved'),
          delete: tr('projects.memoryDeleted'),
          dismiss: tr('projects.suggestionRejected'),
          reset: tr('projects.fileAnalysisCleared'),
          refresh: tr('projects.fileStructureChecked'),
        }[input.op],
      );
      return true;
    } catch (e) {
      fail(explain(e));
      void client.invalidateQueries({ queryKey: key, exact: true });
      return false;
    } finally {
      lock.current = false;
      start(undefined);
    }
  };
  if (!data)
    return query.isError ? (
      <p className="know-notice" role="alert">
        {tr('projects.couldntLoadProjectKnowledge')}{' '}
        <button type="button" className="link" onClick={() => void query.refetch()}>
          {tr('delivery.refresh')}
        </button>
      </p>
    ) : (
      <p role="status">{tr('projects.loadingProjectKnowledge')}</p>
    );
  const domain = (id?: string) => project.domains?.find((d) => d.id === id)?.name;
  const title = (id: string) =>
    data.history.find((p) => p.postId === id)?.title ?? tr('projects.previousTask');
  const scope = (item: KnowledgeMemory) =>
    item.postId
      ? tr('projects.task') + title(item.postId)
      : item.domainId
        ? (domain(item.domainId) ?? tr('projects.previousDomain'))
        : tr('projects.entireProject');
  const memories = data.memories.filter((m) =>
    matchesText(
      filter,
      m.text,
      scope(m),
      kinds[m.source],
      memoryAccess(m),
      m.sourcePostId ? title(m.sourcePostId) : '',
    ),
  );
  const begin = (entry: Omit<Edit, 'revision'>) => {
    fail('');
    notify('');
    edit({ ...entry, revision: data.revision });
  };
  const actions = { data, locked, scope, begin };
  return (
    <section className="know">
      <header className="know-head">
        <div>
          <h2>
            {tr('projects.savedMemories')} {data.memories.length}
            {counter('entries')}
          </h2>
          <p className="mg-text">{tr('projects.keepRecurringRulesOrSolutionsHereYouChoose')}</p>
        </div>
        <button
          type="button"
          className="primary"
          disabled={locked}
          onClick={() => begin({ op: 'save' })}
        >
          <Plus size={16} />
          {tr('projects.addMemory')}
        </button>
      </header>
      {project.archived && (
        <p className="mg-text">{tr('projects.archivedProjectsHaveReadOnlyMemoryAndFile')}</p>
      )}
      {query.isError && (
        <p className="know-notice" role="alert">
          {tr('projects.couldntVerifyTheLatestRecords')}{' '}
          <button type="button" className="link" onClick={() => void query.refetch()}>
            {tr('delivery.refresh')}
          </button>
        </p>
      )}
      {!editing && error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="know-notice">
          {notice}
        </p>
      )}
      <MemorySuggestions {...actions} domain={domain} openPost={openPost} />
      <div className="know-columns">
        <div>
          {!!data.memories.length && (
            <input
              type="search"
              placeholder={tr('projects.searchTextScopeOrSharing')}
              aria-label={tr('projects.searchMemories')}
              value={filter}
              onChange={(e) => {
                search(e.target.value);
                expand(false);
              }}
            />
          )}
          {!memories.length && (
            <p className="know-empty">
              {filter
                ? tr('projects.noMatchingMemories')
                : tr('projects.noSavedMemoriesYetYouCanSaveUseful')}
            </p>
          )}
          <ul className="know-list">
            {(all ? memories : memories.slice(0, 5)).map((m) => (
              <li key={m.id}>
                <div className="know-meta">
                  <b>{scope(m)}</b>
                  <span className={m.stale ? 'know-stale' : ''}>{memoryAccess(m)}</span>
                </div>
                <p>{m.text}</p>
                <MemoryComparison {...actions} item={m} />
                {m.sourcePostId && openPost && (
                  <button
                    type="button"
                    className="link know-title"
                    onClick={() => openPost(m.sourcePostId!)}
                  >
                    {tr('projects.sourceTask2')} {title(m.sourcePostId)}
                  </button>
                )}
                <MemoryEvidence item={m} />
                <div className="know-meta">
                  <span>
                    {kinds[m.source]} · <time dateTime={m.updatedAt}>{date(m.updatedAt)}</time>
                  </span>
                  <div className="know-controls">
                    {(m.shareAI || m.shareAgent) && (
                      <button
                        type="button"
                        className="link"
                        disabled={locked}
                        onClick={() => void save(hideMemory(data.revision, m))}
                      >
                        {tr('projects.madePrivate')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="link"
                      disabled={locked}
                      onClick={() => begin({ op: 'save', memory: m })}
                    >
                      {m.stale ? tr('projects.reviewAgain') : tr('delivery.edit')}
                    </button>
                    <button
                      type="button"
                      className="plain"
                      disabled={locked}
                      onClick={() => begin({ op: 'delete', memory: m })}
                    >
                      {tr('delivery.delete')}
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {memories.length > 5 && (
            <button className="link" type="button" onClick={() => expand(!all)}>
              {all
                ? tr('chat.collapse')
                : tr('projects.results') + memories.length + tr('projects.viewAll')}
            </button>
          )}
          <MemoryHistory changes={data.changes} memories={data.memories} />
          {openEditor && project.domains?.some((d) => !d.archived && d.memories.length > 0) && (
            <details className="know-more">
              <summary>{tr('projects.knowledgeSavedInDomains')}</summary>
              {project.domains
                .filter((d) => !d.archived && d.memories.length > 0)
                .map((d) => (
                  <button
                    className="link know-title"
                    type="button"
                    key={d.id}
                    onClick={() => openEditor('memory:' + d.id)}
                  >
                    {d.name} · {d.memories.length}
                    {counter('entries')}
                  </button>
                ))}
            </details>
          )}
        </div>
        <section className="know-history">
          <h2>{tr('projects.recentTasks')}</h2>
          {!data.history.length && (
            <p className="mg-text">{tr('projects.taskHistoryWillAppearHere')}</p>
          )}
          <ul className="know-list">
            {(showHistory ? data.history : data.history.slice(0, 4)).map((entry) => (
              <li key={entry.postId}>
                <div className="know-meta">
                  <span>
                    {domain(entry.domainId) ?? tr('projects.project')} ·{' '}
                    {entry.verified ? tr('projects.evidenceAvailable') : tr('projects.notVerified')}
                  </span>
                </div>
                {openPost ? (
                  <button
                    type="button"
                    className="link know-title"
                    onClick={() => openPost(entry.postId)}
                  >
                    {entry.title}
                  </button>
                ) : (
                  <b>{entry.title}</b>
                )}
                {!!entry.files?.length && (
                  <details>
                    <summary>
                      {tr('projects.referencedAndChangedFilesInScope')} {entry.files.length}
                      {counter('items')}
                    </summary>
                    <ul>
                      {entry.files.map((file) => (
                        <li key={file}>{file}</li>
                      ))}
                    </ul>
                  </details>
                )}
                <div className="know-meta">
                  <time dateTime={entry.updatedAt}>{date(entry.updatedAt)}</time>
                  <button
                    type="button"
                    className="link"
                    disabled={locked}
                    onClick={() => begin({ op: 'save', sourcePostId: entry.postId })}
                  >
                    <BookPlus size={15} />
                    {tr('projects.saveMemory2')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {data.history.length > 4 && (
            <button className="link" type="button" onClick={() => setHistory(!showHistory)}>
              {showHistory
                ? tr('chat.collapse')
                : tr('projects.recentTasks2') + data.history.length + tr('projects.viewAll')}
            </button>
          )}
        </section>
      </div>
      <section className="know-files">
        <div className="know-head">
          <div>
            <h2>
              <FileSearch size={17} />
              {tr('projects.fileStructure')}{' '}
              {data.files.length > 0 && (
                <span>
                  {' '}
                  {data.files.length}
                  {counter('items')}
                </span>
              )}
            </h2>
            <p className="mg-text">
              {demo
                ? tr('projects.demoModeSkipsRealFolders')
                : !project.folder
                  ? tr('projects.linkAProjectFolderInGeneralFirst')
                  : tr('projects.analyzeFilesAndFoldersSelectedInAiWorkspace')}
            </p>
          </div>
          {!demo && !!project.folder && (
            <div className="know-controls">
              <button className="link" type="button" disabled={!!pending} onClick={openAi}>
                {tr('projects.analysisScope')}
              </button>
              <button
                className="outline"
                type="button"
                disabled={locked}
                onClick={() => void save({ op: 'refresh', revision: data.revision })}
              >
                <RefreshCw size={15} />
                {pending === 'refresh'
                  ? tr('projects.analyzing')
                  : data.updatedAt
                    ? tr('projects.analyzeAgain')
                    : tr('projects.analyzeStructure')}
              </button>
            </div>
          )}
        </div>
        {data.updatedAt && (
          <>
            <p className="know-meta">
              <span>
                {tr('projects.lastChecked')}{' '}
                <time dateTime={data.updatedAt}>{date(data.updatedAt)}</time>
                {data.commit && tr('projects.commit') + data.commit.slice(0, 8)}
              </span>
              <span>
                {tr('projects.checked')} {data.scanned}
                {tr('projects.reused')} {data.reused}
                {counter('items')}
              </span>
            </p>
            {data.stale && (
              <p className="know-stale">{tr('projects.fileAnalysisIsOutOfDateAnalyzeAgain')}</p>
            )}
            {data.truncated && (
              <p className="know-stale">{tr('projects.onlyFilesWithinTheAnalysisLimitAreShown')}</p>
            )}
            {!data.stale && data.structure && (
              <details className="know-environment">
                <summary>
                  {tr('projects.developmentAndConfigurationFolders')}{' '}
                  {data.structure.packages.length}
                  {counter('items')}
                  {data.structure.workflows > 0 &&
                    ' · GitHub Actions ' + data.structure.workflows + counter('items')}
                </summary>
                <p className="mg-text">
                  {tr('projects.cluesFromPermittedConfigurationFilesNoCommandsWere')}
                </p>
                {data.structure.packages.map((pkg) => (
                  <p className="mg-text" key={pkg.path}>
                    <strong>
                      <bdi>{pkg.path === '.' ? tr('projects.projectRoot') : pkg.path}</bdi>
                    </strong>{' '}
                    · {pkg.tools.join(' · ')}
                  </p>
                ))}
                {data.runtimes && (
                  <p className="mg-text">
                    {tr('projects.localToolsPytest')}{' '}
                    {data.runtimes.python ? tr('projects.found') : tr('workflow.unknown')} · Rust{' '}
                    {data.runtimes.rust ? tr('projects.found') : tr('workflow.unknown')}
                  </p>
                )}
                {data.structure.partial && (
                  <p className="know-stale">
                    {tr('projects.someSettingsWereSkippedDueToRestrictedAccess')}
                  </p>
                )}
              </details>
            )}
            {!data.stale && <FileList data={data} />}
            <button
              type="button"
              disabled={locked}
              className="plain know-reset"
              onClick={() => begin({ op: 'reset' })}
            >
              {tr('projects.clearFileAnalysis')}
            </button>
          </>
        )}
      </section>
      {editing && (
        <KnowledgeEditor
          project={project}
          data={data}
          editing={editing}
          busy={!!pending}
          disabled={disabled}
          save={save}
          error={error}
          close={close}
        />
      )}
    </section>
  );
}

function FileList({ data }: { data: KnowledgeView }) {
  const [query, change] = useState('');
  const [take, more] = useState(10);
  const files = data.files.filter((file) =>
    matchesText(
      query,
      file.path,
      file.language,
      ...file.symbols,
      ...file.imports,
      ...(file.roles ?? []),
      ...(file.usedBy ?? []),
    ),
  );
  if (!data.files.length)
    return <p className="mg-text">{tr('projects.noFilesToAnalyzeInScope')}</p>;
  return (
    <details className="know-more">
      <summary>{tr('projects.filesAndReferences')}</summary>
      <input
        type="search"
        aria-label={tr('projects.searchAnalyzedFiles')}
        placeholder={tr('projects.searchPathsRolesFunctionsAndReferences')}
        value={query}
        onChange={(e) => {
          change(e.target.value);
          more(10);
        }}
      />
      {files.slice(0, take).map((file) => (
        <details key={file.path} className="know-file">
          <summary>
            {file.path}{' '}
            <small>
              {file.language}
              {file.test ? tr('projects.tests') : ''}
            </small>
          </summary>
          {!!file.roles?.length && (
            <p>
              {tr('projects.likelyRole')} {file.roles.join(', ')} {tr('projects.reference')}
            </p>
          )}
          <p>
            {tr('projects.keyNames')} {file.symbols.join(', ') || tr('projects.noneFound')}
          </p>
          <p>
            {tr('projects.references')} {file.imports.join(', ') || tr('projects.noneFound2')}
          </p>
          {!!file.usedBy?.length && (
            <p>
              {tr('projects.possibleReferencesInScope')} {file.usedBy.join(', ')}
            </p>
          )}
        </details>
      ))}
      {!files.length && <p>{tr('projects.noMatchingFiles')}</p>}
      {files.length > take && (
        <button type="button" className="link" onClick={() => more(take + 10)}>
          <ChevronDown size={16} />
          {tr('projects.showMore')}
          {take}/{files.length})
        </button>
      )}
    </details>
  );
}
