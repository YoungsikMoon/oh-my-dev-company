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
      <time>{seconds}초</time>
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
  recovery,
}: {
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
      return '이 대화의 업무 위치를 사용할 수 없습니다. 원래 위치를 복원하거나 새로 시작하세요.';
    if (!project) return '프로젝트를 선택해 주세요.';
    if (!candidates.length) return '현재 위치를 사용할 수 없습니다. 새 위치를 선택해 주세요.';
    if (demo) return '';
    if (execution !== 'codex') return '앱에 다시 연결한 뒤 시도해 주세요.';
    if (query.isError) return 'AI 설정을 불러오지 못했습니다.';
    if (!settings) return 'AI 설정을 확인하고 있습니다.';
    if (needsLogin) return 'AI 연동을 열어 ChatGPT에 로그인하세요. 작성 중인 내용은 유지됩니다.';
    if (!enabled)
      return '기술이사와 의논할 때 이 프로젝트의 대화, 이름과 규칙, 공유를 허용한 도메인 정보를 OpenAI로 보냅니다.';
    if (!project.members.some((m) => m.active && m.role === 'lead'))
      return '프로젝트에 기술이사를 배정해 주세요.';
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
    showStage('기술이사 연결 중');
    follow.current = true;
    try {
      await run(job);
    } catch (e) {
      if (!job.signal.aborted) {
        fail(
          e instanceof Error && e.name === 'TimeoutError'
            ? '응답 시간이 길어 중단했습니다. 입력 내용을 확인하고 다시 보내세요.'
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
    fail('응답을 중지했습니다. 업무는 시작되지 않았습니다.');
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
      {m.role === 'director' && <strong>{lead ? lead + ' · ' : ''}기술이사</strong>}
      {d.history?.[i] && <AttachmentStrip {...d.history[i]} />}
      {d.draftTurns?.includes(i) ? (
        <details className="plan-old-draft">
          <summary>검토한 프롬프트 보기</summary>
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
          aria-label={['업무 위치 변경', project?.name, chosen].filter(Boolean).join(' · ')}
          aria-expanded={choosingTarget}
          disabled={!canPick}
          onClick={() => choose(!choosing)}
        >
          {project && <i style={{ background: project.color }} />}
          <span>
            {project?.name ?? '프로젝트 선택'}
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
            새로 시작
          </button>
        )}
        {!hasChat && project && <span>{d.boardId ? '채널 지정' : '채널 자동 선택'}</span>}
      </div>
      {choosingTarget && canPick && (
        <div className="plan-select">
          <label>
            프로젝트
            <select value={project?.id ?? ''} onChange={(e) => changeLocation(e.target.value)}>
              {!project && (
                <option value="" disabled>
                  프로젝트 선택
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
              업무 위치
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
                <option value="">기술이사가 자동 선택</option>
                {channelGroups(project)
                  .filter((g) => g.boards.length)
                  .map((g) => (
                    <optgroup key={g.domain?.id ?? ''} label={g.domain?.name ?? '공통 채널'}>
                      {g.domain && (
                        <option value={'d' + g.domain.id}>{g.domain.name} / 채널 자동 선택</option>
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
        <small>다른 위치를 선택하면 현재 글은 원래 위치에 남습니다.</small>
      )}
      {resetting && (
        <div className="plan-reset">
          이 대화와 초안을 지울까요?
          <button type="button" className="plain" onClick={() => reset(false)}>
            취소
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
            지우기
          </button>
        </div>
      )}
      {(hasChat || pending === 'ask') && (
        <div
          className="plan-log"
          ref={timeline}
          role="log"
          aria-label="업무 의논 내역"
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 45;
          }}
        >
          {d.contextFrom ? (
            <>
              {message(d.messages[0], 0)}
              <details className="plan-omitted">
                <summary>전송에서 제외한 대화 {d.contextFrom - 1}개 보기</summary>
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
                <div>{input || '지금까지 의논한 내용으로 프롬프트를 만들어 주세요.'}</div>
              </div>
              {!!partial && (
                <div className="plan-director" aria-live="off">
                  <strong>기술이사</strong>
                  <div>{partial}</div>
                </div>
              )}
            </>
          )}
          {!pending && d.options.length > 0 && (
            <div className="plan-options" aria-label="답변 예시">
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
              {capacity.full ? '전송 한도를 넘었습니다.' : '대화가 길어지고 있습니다.'}
              <div>
                메시지 {capacity.count}/{taskPlanLimits.messages}개 ·{' '}
                {capacity.chars.toLocaleString('ko-KR')}/
                {taskPlanLimits.total.toLocaleString('ko-KR')}자
              </div>
              {capacity.shorten && (
                <div>
                  중간 대화는 이 창에 남습니다.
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
              중간 대화 {d.contextFrom - 1}개를 전송하지 않습니다. 빠진 조건은 다시 적어 주세요.
              <button
                type="button"
                className="link"
                disabled={disabled}
                onClick={() => contextFrom()}
              >
                전체 다시 포함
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
              다시 불러오기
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
                  ? 'AI 연동 열기'
                  : pending === 'enable'
                    ? '설정 중'
                    : '기술이사 대화 켜기'}
              </button>
            )
          )}
        </div>
      )}
      <div className="plan-write" data-dragging={media.dragging} {...(!demo && media.events)}>
        <label htmlFor="plan-text">{hasChat ? '답변 또는 추가 요청' : '어떤 일을 맡길까요?'}</label>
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
              ? '답변을 적거나 “프롬프트 주세요”라고 입력하세요.'
              : '예를 들어, 설문 결과를 엑셀로 받고 싶어요.')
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
              직접 작성
            </button>
          )}
          <span className="plan-spacer" />
          {pending === 'ask' ? (
            <button type="button" className="outline" onClick={stop}>
              <Square size={13} />
              응답 중지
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
                  {openDraft ? '초안 보기' : hasChat ? '프롬프트 만들기' : '초안 만들기'}
                </button>
              )}
              <button
                type="button"
                className="primary"
                disabled={!available || !input}
                onClick={() => ask('discuss')}
              >
                <ArrowUp size={16} />
                {hasChat ? '보내기' : '의논하기'}
              </button>
            </>
          )}
        </div>
      </div>
      <div className="plan-note">
        {demo ? (
          <span>모의 대화입니다. AI 연결과 자료 전송 없이 연습합니다.</span>
        ) : (
          <>
            <span>
              {hasChat
                ? '초안을 검토한 뒤 직접 지시해야 업무가 시작됩니다.'
                : '의논하거나 바로 초안을 만드세요. 검토 후 직접 지시합니다.'}
            </span>
            <details>
              <summary>OpenAI 전송 안내</summary>
              대화할 때마다 선택한 대화 범위와 프로젝트 이름·규칙, 허용한 채널 및 도메인 정보를
              보냅니다. 계정 사용량이 발생합니다. 프로젝트 파일은 자동으로 보내지 않습니다. 직접
              첨부하고 동의한 이미지와 파일명·추출한 텍스트는 해당 요청에만 보냅니다.
            </details>
          </>
        )}
      </div>
    </div>
  );
}
