import { counter, t as tr } from './i18n.ts';
import { useEffect, useState, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Sparkles, Trash2 } from 'lucide-react';
import type {
  Domain,
  DomainDraft,
  DomainMemory,
  PostDetail,
  Project,
} from '../../../packages/contracts/index.ts';
import type {
  DomainAdvice,
  DomainPreview,
  DomainSuggestion,
  MemorySource,
} from '../../../packages/contracts/domains.ts';
import { api, explain } from './api';
import { projectPath, Editor } from './ManagementForms';
import { DomainForm, initialDomain } from './DomainFields';
import type { DomainProps } from './DomainManager';

const labels: Record<string, string> = {
  get project() {
    return tr('projects.project');
  },
  get description() {
    return tr('projects.description');
  },
  get domains() {
    return tr('projects.sharedDomains');
  },
  get domain() {
    return tr('projects.domain');
  },
  get channels() {
    return tr('projects.channelsInSharedDomains');
  },
  get tasks() {
    return tr('projects.recentTaskTitles');
  },
  get roles() {
    return tr('projects.activeRoles');
  },
  get files() {
    return tr('projects.relativePaths');
  },
  get documents() {
    return tr('projects.documentExcerpts');
  },
  get title() {
    return tr('projects.sourceTask');
  },
  get mode() {
    return tr('projects.workMode');
  },
  get applied() {
    return tr('projects.codeApplied');
  },
  get report() {
    return tr('projects.reportExcerpt');
  },
};
function Ask({
  project,
  source,
  accept,
}: {
  project: Project;
  source?: MemorySource;
  accept: (result: DomainAdvice) => void;
}) {
  const [preview, setPreview] = useState<DomainPreview>();
  const [error, fail] = useState('');
  const [waiting, wait] = useState(false);
  const controller = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => controller.current?.abort(), []);
  async function request() {
    if (waiting) return;
    const control = new AbortController();
    controller.current = control;
    wait(true);
    fail('');
    try {
      const result = await api<DomainAdvice | DomainPreview>(
        projectPath(project) + '/domain-assist',
        {
          key: crypto.randomUUID(),
          timeoutMs: 160000,
          signal: control.signal,
          body: {
            purpose: source ? 'memory' : 'structure',
            source,
            version: project.version,
            stamp: preview?.stamp,
          },
        },
      );
      if ('stamp' in result) setPreview(result);
      else {
        accept(result);
        setPreview(undefined);
      }
    } catch (e) {
      fail(explain(e));
      setPreview(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="dm-assist">
      <p>
        {source
          ? tr('projects.summarizeDecisionsAndChecksFromTheLatestCompleted')
          : tr('projects.suggestDomainsFromPermittedPathsSelectedExcerptsAnd')}
      </p>
      {preview && (
        <>
          <dl>
            {Object.entries(preview.context).map(([key, value]) => {
              const rows = Array.isArray(value) ? value : [value];
              if (!rows.length || value === '') return null;
              return (
                <div key={key}>
                  <dt>{labels[key] ?? key}</dt>
                  <dd>
                    {rows
                      .map((row) =>
                        key === 'roles'
                          ? (project.members.find((m) => m.role === row)?.position ?? row)
                          : key === 'mode'
                            ? row === 'analysis'
                              ? tr('projects.analysis')
                              : tr('projects.development')
                            : key === 'applied' && preview.context.mode === 'analysis'
                              ? tr('projects.notApplicable')
                              : typeof row === 'object'
                                ? row.path + '\n' + row.excerpt
                                : typeof row === 'boolean'
                                  ? row
                                    ? tr('projects.applied')
                                    : tr('projects.notApplied')
                                  : row,
                      )
                      .join('\n')}
                  </dd>
                </div>
              );
            })}
          </dl>
          <small>
            {tr('projects.sendTheMaterialAboveToOpenaiOnce')} {preview.model}{' '}
            {tr('projects.usageMayApply')}{' '}
            {source
              ? tr('projects.reviewTheDraftBeforeSaving')
              : tr('projects.existingChannelsAndTasksWillStayInPlace')}
          </small>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button type="button" className="outline" disabled={waiting} onClick={request}>
        <Sparkles size={15} />
        {waiting
          ? preview
            ? tr('projects.waitingForAi')
            : tr('projects.checking')
          : preview
            ? source
              ? tr('projects.sendAndSummarize')
              : tr('projects.sendForSuggestions')
            : tr('projects.reviewSharedData')}
      </button>
    </div>
  );
}

type Choice = {
  draft: DomainDraft;
  selected: boolean;
  reason: string;
  existingChannels: string[];
  existingTasks?: string[];
};
function choice(item: DomainSuggestion): Choice {
  const { reason, existingChannels, existingTasks, ...draft } = item;
  return { draft, reason, existingChannels, existingTasks, selected: true };
}
export function DomainIdeas({ project, busy, save, close, show, openAi }: DomainProps) {
  const [version] = useState(project.version);
  const [list, setList] = useState<Choice[]>();
  const selected = list?.filter((item) => item.selected) ?? [];
  const names = selected.map((item) => item.draft.name.trim());
  const duplicate = names.some(
    (name, i) =>
      names.findIndex((n) => n.toLowerCase() === name.toLowerCase()) !== i ||
      project.domains?.some((d) => d.name.toLowerCase() === name.toLowerCase()),
  );
  function change(index: number, patch: Partial<DomainDraft>) {
    const before = list![index].draft.name;
    setList(
      list!.map(({ draft, ...item }, i) => {
        if (i === index) return { ...item, draft: { ...draft, ...patch } };
        if (patch.name !== undefined && draft.relatedNames?.includes(before))
          return {
            ...item,
            draft: {
              ...draft,
              relatedNames: draft.relatedNames.map((n) => (n === before ? patch.name! : n)),
            },
          };
        return { ...item, draft };
      }),
    );
  }
  return (
    <Editor
      title={tr('projects.planDomainsWithAi')}
      label={tr('projects.applySuggestions') + selected.length + counter('items')}
      close={close}
      busy={busy}
      stale={version !== project.version}
      disabled={!names.length || names.includes('') || duplicate}
      submit={() =>
        save(projectPath(project) + '/domains', {
          op: 'create',
          version,
          items: selected.map(({ draft }) => ({
            ...draft,
            relatedNames: draft.relatedNames
              ?.map((n) => n.trim())
              .filter((n) => names.includes(n) && n !== draft.name.trim()),
          })),
        })
      }
    >
      {!list ? (
        <>
          <Ask
            project={project}
            accept={(result) => {
              if ('items' in result) setList(result.items.map(choice));
            }}
          />
          <div className="dm-actions">
            <button type="button" className="plain" onClick={openAi}>
              {tr('projects.openAiWorkspace')}
            </button>
            <button type="button" className="link" onClick={() => show('new-domain')}>
              {tr('projects.createManually')}
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            {list.length
              ? tr('projects.onlySelectedDomainsAndNewChannelsWillBe')
              : tr('projects.noNewDomainsSuggestedAddOneManually')}
          </p>
          {duplicate && <p role="alert">{tr('projects.chooseAUniqueDomainName')}</p>}
          {list.map(({ draft, selected: checked, reason, existingChannels, existingTasks }, i) => (
            <div key={i} className="dm-idea">
              <label className="mg-toggle">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setList(
                      list.map((entry, j) => (i === j ? { ...entry, selected: !checked } : entry)),
                    )
                  }
                />
                {draft.name || tr('projects.newDomain')}
                <small>
                  {tr('projects.channel')} {draft.presets.length}
                  {counter('items')}
                </small>
              </label>
              {reason && <p>{reason}</p>}
              {!!existingTasks?.length && (
                <small>
                  {tr('projects.suggestedTasks')} {existingTasks.join(', ')} {tr('projects.noMove')}
                </small>
              )}
              {!!existingChannels.length && (
                <small>
                  {tr('projects.channelsToReview')} {existingChannels.join(', ')}{' '}
                  {tr('projects.moveSeparately')}
                </small>
              )}
              <details open={!reason || undefined}>
                <summary>{tr('projects.editStructure')}</summary>
                <fieldset className="mg-fields" disabled={!checked}>
                  <DomainForm
                    project={project}
                    d={draft}
                    peers={list
                      .filter((other, j) => j !== i && other.selected)
                      .map((a) => a.draft.name)
                      .filter(Boolean)}
                    review
                    change={(patch) => change(i, patch)}
                  />
                </fieldset>
              </details>
            </div>
          ))}
          <button
            className="link"
            type="button"
            disabled={list.length >= 20}
            onClick={() =>
              setList([
                ...list,
                { selected: true, reason: '', existingChannels: [], draft: initialDomain() },
              ])
            }
          >
            <Plus size={15} />
            {tr('projects.addManually')}
          </button>
        </>
      )}
    </Editor>
  );
}

export function DomainKnowledge({
  domain,
  postId,
  project,
  save,
  busy,
  close,
  openPost,
}: DomainProps & { domain: Domain; postId?: string }) {
  const [version] = useState(project.version);
  const [selected, select] = useState<DomainMemory>();
  const [remove, confirm] = useState(false);
  const [text, write] = useState('');
  const [draft, review] = useState(false);
  const [confirmed, check] = useState(false);
  const detail = useQuery({
    queryKey: ['post', postId, project.id, '', domain.id],
    enabled: !!postId,
    queryFn: ({ signal }) =>
      api<PostDetail>(
        '/posts/' +
          encodeURIComponent(postId!) +
          '?projectId=' +
          encodeURIComponent(project.id) +
          '&domainId=' +
          encodeURIComponent(domain.id),
        { signal },
      ),
    staleTime: 0,
  });
  const post = detail.data;
  const source =
    post &&
    post.projectId === project.id &&
    project.boards.some((b) => b.id === post.boardId && b.domainId === domain.id)
      ? { domainId: domain.id, postId: post.id, runId: post.runId }
      : undefined;
  const [reviewRun, setReviewRun] = useState('');
  // Refreshes may bring a new round. Never attach a draft to a different report.
  useEffect(() => {
    if (post?.runId && !detail.isFetching) setReviewRun((previous) => previous || post.runId);
  }, [post?.runId, detail.isFetching]);
  const existing = post && domain.memories.find((m) => m.runId === post.runId);
  const report = post?.comments.find((c) => c.kind === 'report' && c.runId === post.runId);
  const unapproved = report?.actual && report.mode === 'development' && !report.appliedAt;
  const update = (s: string) => {
    write(s);
    check(false);
  };
  return (
    <Editor
      title={domain.name + tr('projects.knowledge')}
      label={
        remove
          ? tr('delivery.delete')
          : selected || existing
            ? tr('projects.saveChanges')
            : tr('projects.saveKnowledge')
      }
      busy={busy}
      destructive={remove}
      close={close}
      stale={version !== project.version || (!!reviewRun && reviewRun !== post?.runId)}
      disabled={
        !remove &&
        (!text.trim() ||
          (draft && !confirmed) ||
          (!!postId &&
            (!source ||
              !reviewRun ||
              !report ||
              post?.status !== 'succeeded' ||
              !!unapproved ||
              detail.isFetching ||
              detail.isError)))
      }
      submit={() =>
        save(projectPath(project) + '/domains', {
          version,
          domainId: domain.id,
          ...(remove
            ? { op: 'forget', memoryId: selected?.id }
            : { op: 'remember', text, memoryId: selected?.id ?? existing?.id, ...source }),
        })
      }
    >
      {remove ? (
        <>
          <strong>{tr('projects.deleteThisKnowledgeEntry')}</strong>
          <p>{selected?.text}</p>
          <small>{tr('projects.theSourceTaskAndReportWillRemain')}</small>
        </>
      ) : (
        <>
          {postId &&
            (!source || detail.isError ? (
              <p role="status">
                {detail.isPending
                  ? tr('projects.checkingReport')
                  : tr('projects.selectATaskInThisDomainAgain')}
              </p>
            ) : (
              <>
                <details className="dm-extra">
                  <summary>
                    {tr('projects.sourceReport')} {post?.title}
                  </summary>
                  <p className="dm-report">{report?.body}</p>
                </details>
                {post?.status !== 'succeeded' ? (
                  <p role="alert">{tr('projects.waitForTheLatestTaskToFinish')}</p>
                ) : unapproved ? (
                  <p role="alert">{tr('projects.saveDevelopmentResultsOnceAppliedToTheSource')}</p>
                ) : !report?.actual ? (
                  <small>{tr('projects.aiKnowledgeExcludesSimulatedReports')}</small>
                ) : !domain.share ? (
                  <small>{tr('projects.enableAiContextSharingForThisDomainTo')}</small>
                ) : (
                  !draft &&
                  !text && (
                    <Ask
                      project={project}
                      source={source}
                      accept={(result) => {
                        if ('text' in result) {
                          update(result.text);
                          review(true);
                          setReviewRun(source.runId);
                        }
                      }}
                    />
                  )
                )}
                {existing && (
                  <button className="link" type="button" onClick={() => update(existing.text)}>
                    {tr('projects.loadSavedKnowledge')}
                  </button>
                )}
              </>
            ))}
          <label>
            {draft
              ? tr('projects.aiDraft')
              : selected || existing
                ? tr('projects.editKnowledge')
                : tr('projects.newKnowledge')}
            <textarea
              maxLength={1200}
              rows={4}
              value={text}
              onChange={(e) => update(e.target.value)}
              placeholder={tr('projects.recordDecisionsChecksOrRegressionRisks')}
            />
          </label>
          {draft && (
            <label className="mg-toggle">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => check(e.target.checked)}
              />
              {tr('projects.iReviewedTheSourceReportAndWhetherThe')}
            </label>
          )}
          <small>
            {domain.share
              ? tr('projects.mayBeSharedWithOpenaiForRelatedTasks')
              : tr('projects.aiContextSharingIsOff')}{' '}
            {tr('projects.entriesOver90DaysOldOrSavedFrom')}
          </small>
          {!postId && (
            <>
              {selected && (
                <button
                  className="link"
                  type="button"
                  onClick={() => {
                    select(undefined);
                    write('');
                  }}
                >
                  {tr('projects.cancelEditing')}
                </button>
              )}
              {domain.memories.map((m) => (
                <article className="dm-idea" key={m.id}>
                  <small>
                    {m.updatedAt.slice(0, 10)}
                    {m.stale && tr('projects.reviewNeeded')}
                    {m.synthetic && tr('projects.simulation')}
                  </small>
                  <p className="dm-report">{m.text}</p>
                  <div className="dm-actions">
                    {m.postId && openPost && (
                      <button
                        type="button"
                        title={m.runId}
                        className="link"
                        onClick={() => openPost(m.postId!, m.runId)}
                      >
                        {m.title || tr('projects.sourceReport2')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="plain"
                      onClick={() => {
                        select(m);
                        write(m.text);
                      }}
                    >
                      {m.stale ? tr('projects.reviewAgain') : tr('delivery.edit')}
                    </button>
                    <button
                      type="button"
                      className="plain"
                      onClick={() => {
                        select(m);
                        confirm(true);
                      }}
                    >
                      <Trash2 size={14} />
                      {tr('delivery.delete')}
                    </button>
                  </div>
                </article>
              ))}
            </>
          )}
        </>
      )}
    </Editor>
  );
}
