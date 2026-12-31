import { t as tr, locale } from './i18n.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUp, ChevronDown, FilePenLine, LoaderCircle, RotateCcw, Square } from 'lucide-react';
import { type Project } from '../../../packages/contracts/index.ts';
import { type AiSettingsData } from '../../../packages/contracts/ai.ts';
import {
  taskPlanLimits,
  type TaskPlanRequest,
  type TaskPlanEvent,
} from '../../../packages/contracts/taskPlan.ts';
import { api, client, explain } from './api';
import { AttachmentStrip } from './ChatImages';
import { useChatAttachments } from './useChatAttachments';
import { attachmentIntent, sharedAttachments } from './chatAttachments';
import { channelGroups, channelLabel, byDomain } from './domainView';
import { taskTargets, startForm } from './newTaskForm';
import {
  acceptPlan,
  askPlanner,
  demoPlan,
  newDiscussion,
  planCapacity,
  planMessages,
  type TaskEditor,
} from './taskPlanning';
import type { Execution } from './execution';
import { DraftNotice, type useOwnerDraft } from './DraftRecovery';

function Waiting({ text }: { text: string }) {
  const [seconds, update] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const t = setInterval(() => update(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="plan-status">
      <LoaderCircle size={14} aria-hidden="true" />
      <span role="status">{text}</span>
      <time>
        {seconds}
        {tr('workflow.s')}
      </time>
    </div>
  );
}

export function TaskDiscussion({
  form,
  edit,
  connect,
  projects,
  execution,
  blocked,
  openRecord,
  recovery,
}: {
  openRecord?: () => void;
  recovery: ReturnType<typeof useOwnerDraft>;
  form: TaskEditor;
  edit: (next: TaskEditor) => void;
  connect?: () => void;
  projects: Project[];
  execution: Execution;
  blocked: boolean;
}) {
  const d = form.discussion!;
  const demo = execution === 'demo';
  const targets = taskTargets(projects);
  const { project, boards = [] } = targets.find((t) => t.project.id === form.projectId) ?? {};
  const candidates = boards.filter(
    (b) => (!d.domainId || b.domainId === d.domainId) && (!d.boardId || b.id === d.boardId),
  );
  const chosen =
    project && d.boardId && candidates[0]
      ? channelLabel(project, candidates[0])
      : byDomain(project, d.domainId)?.name;
  const path = '/projects/' + encodeURIComponent(form.projectId);
  const query = useQuery({
    queryKey: ['ai', form.projectId],
    enabled: execution === 'codex' && !!project,
    queryFn: ({ signal }) => api<AiSettingsData>(path + '/ai', { signal }),
    staleTime: 0,
  });
  const settings = query.data;
  const enabled = settings?.project.directorEnabled;
  const hasChat = d.messages.length > 0;
  const [choosing, choose] = useState(false);
  const [resetting, reset] = useState(false);
  const [pending, setPending] = useState<'ask' | 'enable'>();
  const [error, fail] = useState('');
  const [stage, showStage] = useState('');
  const [partial, stream] = useState('');
  const attachments = demo ? {} : (d.attachments ?? {});
  const editor = useRef<HTMLTextAreaElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const active = useRef<AbortController | null>(null);
  const locked = !!pending || blocked;
  const media = useChatAttachments(
    attachments,
    (next) => edit({ ...form, discussion: { ...d, attachments: next } }),
    editor,
    locked || !project || demo || resetting,
  );
  const disabled = locked || media.reading;
  const fallback = attachmentIntent(attachments, 'plan');
  const hasAttachments = !!fallback;
  const input = d.input.trim() || fallback;
  const capacity = planCapacity({ ...d, input });
  const canPick =
    !disabled &&
    !hasChat &&
    !hasAttachments &&
    !(
      form.projectId &&
      d.input &&
      ['loading', 'dirty', 'choice', 'offline', 'refused'].includes(recovery.status.phase)
    );
  const needsLogin =
    settings && (!settings.connection?.ready || settings.connection.login !== 'chatgpt');
  function setupMessage() {
    if (hasChat && (!project || !candidates.length))
      return tr('tasks.conversationLocationUnavailableRestoreItOrStartOver');
    if (!project) return tr('tasks.selectAProject2');
    if (!candidates.length) return tr('tasks.locationUnavailableSelectANewDestination');
    if (demo) return '';
    if (execution !== 'codex') return tr('tasks.reconnectToTheAppAndTryAgain');
    if (query.isError) return tr('tasks.couldntLoadAiSettings');
    if (!settings) return tr('tasks.checkingAiSettings');
    if (needsLogin) return tr('tasks.signInToChatgptUnderAiConnectionYour');
    if (!enabled) return tr('tasks.directorChatSendsThisConversationProjectNameRules');
    if (!project.members.some((m) => m.active && m.role === 'lead'))
      return tr('tasks.assignADirectorToThisProject');
    return '';
  }
  const notReady = setupMessage();
  const readyToAsk =
    !resetting &&
    !recovery.locked &&
    !disabled &&
    !notReady &&
    !capacity.full &&
    (demo || !query.isFetching);
  const available = readyToAsk && (!hasAttachments || media.agreed);
  const openDraft =
    d.hasDraft && !hasAttachments && (!input || !!notReady || blocked || capacity.full);
  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [form.projectId],
  );
  useLayoutEffect(() => {
    const box = timeline.current;
    if (box && follow.current) box.scrollTop = box.scrollHeight;
  }, [partial, stage, d.messages, d.contextFrom, pending, error]);
  useEffect(() => {
    if (!pending && !choosing) editor.current?.focus({ preventScroll: true });
  }, [pending, choosing]);
  function setInput(value: string) {
    edit({ ...form, discussion: { ...d, input: value } });
    fail('');
  }
  function contextFrom(index?: number) {
    if (disabled || resetting) return;
    follow.current = true;
    edit({ ...form, discussion: { ...d, contextFrom: index } });
    fail('');
    editor.current?.focus({ preventScroll: true });
  }
  function changeLocation(id: string, board?: string, domain?: string) {
    if (!canPick) return;
    const next = newDiscussion(projects, id, board, domain);
    edit({
      ...next,
      omitted: form.omitted,
      discussion: {
        ...next.discussion!,
        input:
          d.recovery &&
          form.projectId &&
          (d.recovery.boardId !== board ||
            d.domainId !== next.discussion?.domainId ||
            id !== form.projectId)
            ? ''
            : d.input,
        boardId: board,
        ...(d.recovery && { recovery: { boardId: board } }),
      },
    });
    fail('');
    choose(false);
  }
  async function perform(
    kind: 'ask' | 'enable',
    run: (controller: AbortController) => Promise<void>,
  ) {
    if (active.current || disabled) return;
    const job = new AbortController();
    active.current = job;
    setPending(kind);
    fail('');
    stream('');
    showStage(tr('tasks.connectingToDirector'));
    follow.current = true;
    try {
      await run(job);
    } catch (e) {
      if (!job.signal.aborted) {
        fail(
          e instanceof Error && e.name === 'TimeoutError'
            ? tr('tasks.responseTimedOutCheckYourMessageAndResend')
            : e instanceof Error && e.name === 'Error'
              ? e.message
              : explain(e),
        );
        if (!demo) void query.refetch();
      }
    } finally {
      if (active.current === job) {
        active.current = null;
        setPending(undefined);
        stream('');
        showStage('');
      }
    }
  }
  function enable() {
    if (!settings || enabled) return;
    void perform('enable', async (job) => {
      await api(path + '/director-setting', {
        signal: job.signal,
        key: crypto.randomUUID(),
        body: { version: settings.version, enabled: true },
        timeoutMs: 30000,
      });
      await client.invalidateQueries({ queryKey: ['ai'] });
    });
  }
  function ask(purpose: TaskPlanRequest['purpose']) {
    if (readyToAsk && hasAttachments && !media.agreed) return media.focusConsent();
    if (!available || !project || (!input && (!hasChat || purpose === 'discuss'))) return;
    void perform('ask', async (job) => {
      const messages = planMessages(d, input);
      const key = crypto.randomUUID();
      if (input && !(await recovery.prepare(key))) return;
      if (job.signal.aborted || active.current !== job) return;
      const request: TaskPlanRequest = {
        purpose,
        projectVersion: project.version,
        version: settings?.version ?? 0,
        messages,
        ...(d.boardId ? { boardId: d.boardId } : d.domainId ? { domainId: d.domainId } : {}),
        ...sharedAttachments(attachments),
      };
      function progress(event: TaskPlanEvent) {
        if (active.current !== job || job.signal.aborted) return;
        if (event.type === 'delta') stream((text) => text + event.text);
        else showStage(event.text);
      }
      media.reset();
      const result = demo
        ? demoPlan(request, candidates)
        : await askPlanner(project.id, request, job.signal, progress, key);
      if (job.signal.aborted || active.current !== job) return;
      const next = acceptPlan(form, project, messages, result);
      if (d.input.trim()) recovery.consume();
      edit(next);
    });
  }
  function stop() {
    active.current?.abort();
    active.current = null;
    setPending(undefined);
    stream('');
    showStage('');
    fail(tr('tasks.responseStoppedNoTaskStarted'));
  }
  function manual() {
    const next = startForm(projects, form.projectId, form.boardId || undefined, d.domainId);
    edit({
      ...next,
      title: form.title,
      criteria: form.criteria,
      restrictions: form.restrictions,
      omitted: form.omitted,
      instruction: d.input,
      discussion: { ...d, view: 'manual' },
    });
  }
  const lead = project?.members.find((m) => m.role === 'lead' && m.active)?.name;
  const choosingTarget = choosing || !project || !candidates.length;
  const controlsReady =
    execution === 'codex' && project && candidates.length > 0 && !query.isError && settings;
  const message = (m: (typeof d.messages)[number], i: number) => (
    <div className={'plan-' + m.role} key={i}>
      {m.role === 'director' && (
        <strong>
          {lead ? lead + ' · ' : ''}
          {tr('chat.aiDirector2')}
        </strong>
      )}
      {d.history?.[i] && <AttachmentStrip {...d.history[i]} />}
      {d.draftTurns?.includes(i) ? (
        <details className="plan-old-draft">
          <summary>{tr('tasks.viewReviewedPrompt')}</summary>
          {m.text}
        </details>
      ) : (
        <div>{m.text}</div>
      )}
    </div>
  );
  return (
    <div className="plan-body">
      <div className="plan-bar">
        <button
          type="button"
          className="plan-place"
          aria-label={[tr('tasks.changeDestination'), project?.name, chosen]
            .filter(Boolean)
            .join(' · ')}
          aria-expanded={choosingTarget}
          disabled={!canPick}
          onClick={() => choose(!choosing)}
        >
          {project && <i style={{ background: project.color }} />}
          <span>
            {project?.name ?? tr('tasks.selectAProject')}
            {chosen && ' / ' + chosen}
          </span>
          {canPick && <ChevronDown size={14} />}
        </button>
        {hasChat && !resetting && (
          <button
            type="button"
            className="plan-small"
            disabled={disabled}
            onClick={() => reset(true)}
          >
            <RotateCcw size={14} />
            {tr('tasks.startOver')}
          </button>
        )}
        {!hasChat && project && (
          <span>{d.boardId ? tr('tasks.selectChannel') : tr('tasks.autoSelectChannel')}</span>
        )}
      </div>
      {choosingTarget && canPick && (
        <div className="plan-select">
          <label>
            {tr('projects.project')}
            <select value={project?.id ?? ''} onChange={(e) => changeLocation(e.target.value)}>
              {!project && (
                <option value="" disabled>
                  {tr('tasks.selectAProject')}
                </option>
              )}
              {targets.map((t) => (
                <option value={t.project.id} key={t.project.id}>
                  {t.project.name}
                </option>
              ))}
            </select>
          </label>
          {project && (
            <label>
              {tr('tasks.destination')}
              <select
                value={d.boardId ? 'b' + d.boardId : d.domainId ? 'd' + d.domainId : ''}
                onChange={(e) => {
                  const v = e.target.value;
                  changeLocation(
                    project.id,
                    v.startsWith('b') ? v.slice(1) : undefined,
                    v.startsWith('d') ? v.slice(1) : undefined,
                  );
                }}
              >
                <option value="">{tr('tasks.directorChooses')}</option>
                {channelGroups(project)
                  .filter((g) => g.boards.length)
                  .map((g) => (
                    <optgroup
                      key={g.domain?.id ?? ''}
                      label={g.domain?.name ?? tr('tasks.sharedChannels')}
                    >
                      {g.domain && (
                        <option value={'d' + g.domain.id}>
                          {g.domain.name} {tr('tasks.autoSelectChannel2')}
                        </option>
                      )}
                      {g.boards.map((b) => (
                        <option value={'b' + b.id} key={b.id}>
                          {channelLabel(project, b)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
              </select>
            </label>
          )}
        </div>
      )}
      {choosingTarget && canPick && d.recovery && d.input && form.projectId && (
        <small>{tr('tasks.yourCurrentTextStaysAtItsOriginalLocation')}</small>
      )}
      {resetting && (
        <div className="plan-reset">
          {tr('tasks.clearThisConversationAndDraft')}
          <button type="button" className="plain" onClick={() => reset(false)}>
            {tr('tasks.cancel')}
          </button>
          <button
            type="button"
            className="outline"
            disabled={disabled}
            onClick={() => {
              const next = newDiscussion(projects, form.projectId, d.boardId, d.domainId);
              if (next.discussion) next.discussion.recovery = d.recovery;
              recovery.consume();
              edit(next);
              reset(false);
              fail('');
              media.reset();
            }}
          >
            {tr('tasks.clear')}
          </button>
        </div>
      )}
      {(hasChat || pending === 'ask') && (
        <div
          className="plan-log"
          ref={timeline}
          role="log"
          aria-label={tr('tasks.planningConversation')}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 45;
          }}
        >
          {d.contextFrom ? (
            <>
              {message(d.messages[0], 0)}
              <details className="plan-omitted">
                <summary>
                  {tr('tasks.excludedMessages')} {d.contextFrom - 1}
                  {tr('tasks.view')}
                </summary>
                {d.messages.slice(1, d.contextFrom).map((m, i) => message(m, i + 1))}
              </details>
              {d.messages.slice(d.contextFrom).map((m, i) => message(m, i + d.contextFrom!))}
            </>
          ) : (
            d.messages.map(message)
          )}
          {pending === 'ask' && (
            <>
              <div className="plan-user">
                <div>{input || tr('tasks.pleaseDraftAPromptBasedOnOurDiscussion')}</div>
              </div>
              {!!partial && (
                <div className="plan-director" aria-live="off">
                  <strong>{tr('chat.aiDirector2')}</strong>
                  <div>{partial}</div>
                </div>
              )}
            </>
          )}
          {!pending && d.options.length > 0 && (
            <div className="plan-options" aria-label={tr('tasks.exampleAnswer')}>
              {d.options.map((o, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={disabled || d.input.length + o.length + 1 > taskPlanLimits.user}
                  onClick={() => {
                    setInput([d.input.trim(), o].filter(Boolean).join('\n'));
                    editor.current?.focus();
                  }}
                >
                  {o}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {pending === 'ask' && <Waiting text={stage} />}
      {!pending && !resetting && (capacity.near || d.contextFrom) && (
        <div className="plan-reason" id="plan-capacity" role="status">
          {capacity.near && (
            <>
              {capacity.full
                ? tr('tasks.sharingLimitExceeded')
                : tr('tasks.thisConversationIsGettingLong')}
              <div>
                {tr('tasks.messages')} {capacity.count}/{taskPlanLimits.messages}
                {tr('tasks.itemDivider')} {capacity.chars.toLocaleString(locale())}/
                {taskPlanLimits.total.toLocaleString(locale())}
                {tr('chat.characters')}
              </div>
              {capacity.shorten && (
                <div>
                  {tr('tasks.earlierMessagesStayInThisWindow')}
                  <button
                    type="button"
                    className="link"
                    disabled={disabled}
                    onClick={() => contextFrom(capacity.shorten!.from)}
                  >
                    {capacity.shorten.label}
                  </button>
                </div>
              )}
            </>
          )}
          {!!d.contextFrom && (
            <div>
              {tr('tasks.messagesOmitted')} {d.contextFrom - 1}
              {tr('tasks.restateAnyMissingConstraints')}
              <button
                type="button"
                className="link"
                disabled={disabled}
                onClick={() => contextFrom()}
              >
                {tr('tasks.includeEverything')}
              </button>
            </div>
          )}
        </div>
      )}
      {error && (
        <div role="alert" className="plan-error">
          {error}
        </div>
      )}
      {notReady && (project || hasChat) && (
        <div className="plan-reason" role="status">
          {notReady}
          {query.isError ? (
            <button className="link" onClick={() => void query.refetch()}>
              {tr('desk.reload')}
            </button>
          ) : (
            controlsReady &&
            connect &&
            (needsLogin || !enabled) && (
              <button
                type="button"
                className="link"
                disabled={disabled || query.isFetching}
                onClick={needsLogin ? connect : enable}
              >
                {needsLogin
                  ? tr('tasks.openAiConnection')
                  : pending === 'enable'
                    ? tr('tasks.settingUp')
                    : tr('chat.enableDirectorChat')}
              </button>
            )
          )}
        </div>
      )}
      <div className="plan-write" data-dragging={media.dragging} {...(!demo && media.events)}>
        <label htmlFor="plan-text">
          {hasChat ? tr('tasks.replyOrFollowUp') : tr('tasks.whatWouldYouLikeToDo')}
        </label>
        <DraftNotice draft={recovery} disabled={!!pending} />
        <textarea
          ref={editor}
          id="plan-text"
          aria-describedby={
            !pending && !resetting && (capacity.near || d.contextFrom) ? 'plan-capacity' : undefined
          }
          value={d.input}
          disabled={!!pending}
          autoFocus
          rows={hasChat ? 2 : 4}
          maxLength={taskPlanLimits.user}
          placeholder={
            fallback ||
            (hasChat
              ? tr('tasks.replyOrTypeDraftAPrompt')
              : tr('tasks.forExampleIWantToExportSurveyResults'))
          }
          onBlur={recovery.flush}
          onChange={(e) => {
            recovery.edit(e.target.value);
            setInput(e.target.value);
          }}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229
            ) {
              e.preventDefault();
              if (!e.repeat) ask('discuss');
            }
          }}
        />
        {!demo && media.preview}
        {hasAttachments && media.consent}
        <div className="plan-tools">
          {!demo && media.picker}
          {!hasChat && !pending && (
            <button
              className="plan-small"
              type="button"
              disabled={disabled || !project || hasAttachments}
              onClick={manual}
            >
              {tr('tasks.writeManually')}
            </button>
          )}
          {!hasChat && !pending && openRecord && (
            <button className="plan-small" type="button" disabled={disabled} onClick={openRecord}>
              {tr('tasks.recordExternal')}
            </button>
          )}
          <span className="plan-spacer" />
          {pending === 'ask' ? (
            <button type="button" className="outline" onClick={stop}>
              <Square size={13} />
              {tr('tasks.stopResponse')}
            </button>
          ) : (
            <>
              {(hasChat || input) && (
                <button
                  type="button"
                  className="outline"
                  disabled={openDraft ? !!pending || resetting || media.reading : !available}
                  onClick={() => {
                    if (openDraft) edit({ ...form, discussion: { ...d, view: 'draft' } });
                    else ask('draft');
                  }}
                >
                  <FilePenLine size={15} />
                  {openDraft
                    ? tr('tasks.viewDraft')
                    : hasChat
                      ? tr('tasks.draftAPrompt')
                      : tr('tasks.createDraft')}
                </button>
              )}
              <button
                type="button"
                className="primary"
                disabled={!available || !input}
                onClick={() => ask('discuss')}
              >
                <ArrowUp size={16} />
                {hasChat ? tr('tasks.send') : tr('tasks.discuss')}
              </button>
            </>
          )}
        </div>
      </div>
      <div className="plan-note">
        {demo ? (
          <span>{tr('tasks.practiceConversationNoAiConnectionOrDataSharing')}</span>
        ) : (
          <>
            <span>
              {hasChat
                ? tr('tasks.workStartsOnlyAfterYouReviewAndSubmit')
                : tr('tasks.discussYourIdeaOrDraftItNowReview')}
            </span>
            <details>
              <summary>{tr('tasks.whatGoesToOpenai')}</summary>
              {tr('tasks.eachMessageSharesTheSelectedConversationProjectName')}
            </details>
          </>
        )}
      </div>
    </div>
  );
}
