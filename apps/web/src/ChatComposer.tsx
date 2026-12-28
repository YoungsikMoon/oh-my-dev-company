import { useEffect, useId, useLayoutEffect, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle, Menu, MenuItem } from '@mui/material';
import {
  ArrowUp,
  Check,
  Ellipsis,
  MessageCircle,
  Sparkles,
  Square,
  X,
  LoaderCircle,
} from 'lucide-react';
import {
  workflows,
  type Workflow,
  type PostDetail,
  type Mode,
  type Project,
  type Comment,
} from '../../../packages/contracts/index.ts';
import { defaultMode, type Execution, type FileExclusions } from './execution';
import { useAiChoice } from './AiChoice';
import { canFollow, isClosed, revisionPrefix, sendWithEnter } from './chatTimeline';
import { followDecision } from './followDecision';
import { goalFollow } from './goalView';
import { GoalConsent, useGoalConsent } from './GoalFields';
import type { useDirector } from './useDirector';
import { useChatImages } from './ChatImages';
import { localSaveChoice, sameConversation, type ConversationSnapshot } from './chatIntent';
import type { DirectorResponse, DirectorRequest } from '../../../packages/contracts/director';
import { FollowPrompt } from './FollowPrompt';
import { reportFiles } from './chatFileLinks';

const modes = { analysis: '분석·설계', development: '개발·검증' };
export function WorkflowSelect({
  value,
  change,
}: {
  value: Workflow;
  change: (workflow: Workflow) => void;
}) {
  return (
    <label>
      업무 유형
      <select value={value} onChange={(e) => change(e.target.value as Workflow)}>
        {Object.entries(workflows).map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
export function ModeSelect({ value, onChange }: { value: Mode; onChange: (next: Mode) => void }) {
  return (
    <fieldset className="mode">
      <legend>실행 범위</legend>
      {(['analysis', 'development'] as const).map((m) => (
        <button type="button" key={m} aria-pressed={value === m} onClick={() => onChange(m)}>
          {value === m && <Check size={15} />}
          {modes[m]}
        </button>
      ))}
    </fieldset>
  );
}

export type Composer = {
  seed?: string;
  type: 'reply' | 'follow';
  intent?: 'revise' | 'follow';
  target: Comment;
  version: number;
  mode: Mode;
};
type Intent = 'follow' | 'revise';
const labels = { follow: '추가 지시', revise: '보완 요청' };
export type Draft = {
  outgoingKey?: string;
  images?: string[];
  directorSent?: boolean;
  intent?: Intent;
  snapshot?: ConversationSnapshot;
  previous?: string;
  omitted?: FileExclusions;
  text: string;
  mode: Mode;
  workflow?: Workflow;
};

export type ChatComposerProps = {
  post: PostDetail;
  project?: Project;
  execution: Execution;
  draft: Draft;
  target?: Composer;
  visible: boolean;
  blocked: boolean;
  busy: boolean;
  online?: boolean;
  setStop: (id: string) => void;
  onChoose: (next?: Composer) => void;
  updateDraft: (change: Partial<Draft>) => void;
  send: (path: string, body: Record<string, unknown>) => void;
  showChanges: (id: string) => void;
  openSettings: () => void;
};

export function ChatComposer({
  post,
  project,
  execution,
  draft,
  target,
  busy: sending,
  blocked,
  online = true,
  visible,
  onChoose: choose,
  updateDraft,
  send,
  showChanges,
  editor,
  director,
  setStop,
  openSettings,
}: ChatComposerProps & {
  editor: React.RefObject<HTMLTextAreaElement | null>;
  director: ReturnType<typeof useDirector>;
}) {
  const report = post.comments.find((c) => c.runId === post.runId && c.kind === 'report');
  const reply = target?.type === 'reply' && !draft.intent;
  const fixed = target?.type === 'follow' ? target : undefined;
  const latest = report && canFollow(post, report, post.version) ? report : undefined;
  const running = !isClosed(post.status);
  const privateReply = reply && target.target.localOnly === true;
  const ai = director.enabled && !privateReply;
  const [more, setMore] = useState<HTMLButtonElement | null>(null);
  // Clear a submitted text (including a reply) only once its exact receipt is
  // visible. A settings or network failure must not consume an unrelated draft.
  useEffect(() => {
    if (
      !draft.outgoingKey ||
      !post.directorMessages?.some((m) => m.requestKey === draft.outgoingKey)
    )
      return;
    updateDraft({
      text: '',
      images: undefined,
      outgoingKey: undefined,
      directorSent: undefined,
      intent: undefined,
      previous: undefined,
      snapshot: undefined,
    });
    if (reply) choose();
  }, [draft.outgoingKey, post.directorMessages]);
  const attachments = useChatImages(
    draft.images,
    (images) => {
      director.dismiss();
      updateDraft({
        images,
        outgoingKey: undefined,
        ...(!images.length && !draft.text.trim() && { directorSent: undefined }),
      });
    },
    editor,
    sending || !!director.pending || blocked || director.chat.uncertain,
  );
  const hasImages = !!draft.images?.length;
  const message = draft.text.trim() || (hasImages ? '이미지 ' + draft.images!.length + '장' : '');
  const busy = sending || !!director.pending || attachments.reading;
  const intent = reply
    ? undefined
    : (draft.intent ?? (fixed ? (fixed.intent ?? 'follow') : undefined));
  const work = !!intent;
  const limit = work ? 3000 - (intent === 'revise' ? revisionPrefix.length : 0) : 2000;
  const stale = !!fixed && !canFollow(post, fixed.target, fixed.version);
  const staleDraft = work && !!draft.snapshot && !sameConversation(post, draft.snapshot);
  const staleReply =
    reply && !post.comments.some((c) => c.postId === post.id && c.id === target.target.id);
  const reason = !online
    ? '연결이 복구되면 전송할 수 있습니다.'
    : work && ['applying', 'pushing', 'checking', 'unknown'].includes(post.githubState ?? '')
      ? 'GitHub 반영과 CI 확인을 마친 뒤 보완 작업을 시작할 수 있습니다.'
      : busy
        ? '전송 중입니다.'
        : blocked
          ? '프로젝트와 채널의 사용 상태를 확인해 주세요.'
          : staleDraft
            ? '대화가 변경되었습니다. 대화로 돌아가 최신 내용을 확인한 뒤 다시 요청하세요.'
            : stale
              ? '회차가 바뀌었습니다. 최신 보고에서 다시 선택해 주세요.'
              : staleReply
                ? '답글의 대상을 확인해 주세요.'
                : draft.text.length > limit
                  ? '입력 가능한 글자 수를 초과했습니다.'
                  : work && !latest
                    ? '현재 업무가 끝나면 새 작업을 시작할 수 있습니다.'
                    : '';
  const disabled = !visible || !!reason || !(work ? draft.text.trim() : message);
  const [proposal, offer] = useState<{ result: DirectorResponse; request: DirectorRequest }>();
  const [settings, configure] = useState(false);
  const [review, check] = useState<ReviewData>();
  const settingsId = useId();
  const action = intent
    ? '작업 확인'
    : ai
      ? '기술이사에게 보내기'
      : execution === 'codex' && !privateReply
        ? '기술이사 대화 켜기'
        : reply
          ? '답글 등록'
          : '댓글 등록';
  const path = '/posts/' + encodeURIComponent(post.id);
  const localSave = localSaveChoice(reply, !!draft.directorSent);
  const latestComment = post.comments.at(-1)?.id ?? null;
  const canAsk = director.ready && !work && !privateReply;
  const imageConsentNeeded = hasImages && !work && ai && !attachments.agreed;
  const cannotSend =
    !work &&
    (director.chat.uncertain ||
      (!privateReply && (director.loading || director.failed || (ai && !director.ready))));
  function comment() {
    if (disabled || draft.text.length > 2000) return;
    setMore(null);
    check(undefined);
    send(path + '/comments', { body: message, ...(reply && { parentId: target.target.id }) });
  }
  function askDraft() {
    if (busy || !director.ready || !visible || blocked || !online || imageConsentNeeded) return;
    attachments.reset();
    director.draft(message, draft.images, (result, request) => {
      updateDraft({ directorSent: true });
      offer({ result, request });
    });
  }
  function submit() {
    if (disabled || review || proposal || settings || more || cannotSend || imageConsentNeeded)
      return;
    if (intent && latest)
      check({
        report: latest,
        version: post.version,
        text: draft.text,
        original: draft.text,
        intent,
        lastCommentId: latestComment,
      });
    else if (!work && ai) {
      const key = director.sendChat({
        type: 'message',
        text: message,
        parentId: reply ? target.target.id : undefined,
        images: draft.images,
      });
      if (key) {
        attachments.reset();
        updateDraft({ outgoingKey: key });
      }
    } else if (!work && !director.loading) {
      if (execution === 'codex' && !privateReply) configure(true);
      else comment();
    }
  }
  function hint() {
    if (attachments.reading) return '이미지를 준비하고 있습니다.';
    if (director.pending === 'draft') return '기술이사가 후속 작업 초안을 작성하고 있습니다.';
    if (director.pending === 'setting') return '설정을 저장하고 있습니다.';
    if (director.pending === 'chat') {
      if (!online) return '연결이 복구되면 답변을 확인합니다.';
      if (director.error) return director.error;
      if (director.chat.waiting) return '전송 중…';
      if (director.chat.stopping) return '답변 중단 중…';
      return '메시지 전송 완료 · 답변을 기다리고 있습니다.';
    }
    if (director.chat.uncertain)
      return '전송 결과를 받지 못했습니다. 확인 후 기록이 없을 때만 같은 요청을 다시 보냅니다.';
    if (reason || director.error) return reason || director.error;
    if (work) return '실행 전에 지시와 전송 자료를 검토하세요.';
    if (privateReply) return '이 답글은 이 PC에만 저장됩니다. AI에게는 전달되지 않습니다.';
    if (director.notice) return director.notice;
    if (canAsk)
      return draft.directorSent && message
        ? '이전 요청은 이미 OpenAI에 전송됐습니다.'
        : 'AI 기술이사가 답변합니다. 새 작업은 확인 후 시작합니다.';
    if (execution === 'codex') return 'AI 대화를 켜거나 전송 옵션에서 댓글로 저장하세요.';
    return running ? '댓글은 진행 중인 업무에 전달되지 않습니다.' : '이 대화에만 저장됩니다.';
  }
  useLayoutEffect(() => {
    const el = editor.current;
    if (!el) return;
    let width = el.clientWidth;
    function fit() {
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 'px';
    }
    fit();
    const observer = new ResizeObserver(() => {
      if (width !== el.clientWidth) {
        width = el.clientWidth;
        fit();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [draft.text, target, editor]);
  return (
    <div className="om-compose">
      <div className="om-write" {...attachments.events} data-dragging={attachments.dragging}>
        {target && (
          <div className="om-target">
            <strong>
              {target.target.round}차 {target.target.kind === 'report' ? '보고' : '댓글'}에{' '}
              {reply ? '답글' : '후속 작업'}
            </strong>
            <span>{reportFiles(target.target.body).body}</span>
            <button
              type="button"
              aria-label="대화로 돌아가기"
              disabled={busy}
              onClick={() => choose()}
            >
              <X size={16} />
            </button>
          </div>
        )}
        {attachments.preview}
        <div className="om-input">
          <textarea
            ref={editor}
            rows={1}
            maxLength={limit}
            readOnly={busy || director.chat.uncertain}
            aria-busy={busy}
            value={draft.text}
            aria-label={reply ? '답글 내용' : work ? '작업 지시 내용' : '대화 내용'}
            aria-describedby="om-write-hint"
            placeholder={
              reply
                ? '답글을 작성하세요.'
                : work
                  ? '다음 작업을 적어 주세요.'
                  : canAsk
                    ? hasImages
                      ? '이미지에서 확인할 내용을 적어 주세요.'
                      : '무엇이든 물어보거나 다음 작업을 요청하세요.'
                    : execution === 'codex'
                      ? '기술이사에게 보낼 내용을 적어 주세요.'
                      : '이 업무에 댓글을 남겨 주세요.'
            }
            onChange={(e) => {
              director.dismiss();
              updateDraft({
                text: e.target.value,
                outgoingKey: undefined,
                ...(!e.target.value.trim() && {
                  intent: undefined,
                  snapshot: undefined,
                  previous: undefined,
                  ...(!hasImages && { directorSent: undefined }),
                }),
              });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && e.repeat) {
                e.preventDefault();
                return;
              }
              if (!sendWithEnter(e.nativeEvent)) return;
              e.preventDefault();
              submit();
            }}
          />
        </div>
        {hasImages &&
          (canAsk ? (
            attachments.consent
          ) : (
            <span className="om-image-local">
              {work
                ? '이미지는 대화에만 보관합니다. 다음 작업에는 지시문만 전달됩니다.'
                : '이미지는 이 PC에 저장됩니다.'}
            </span>
          ))}
        <div className="om-compose-head">
          {attachments.picker}
          {execution === 'codex' && !work && (
            <button
              type="button"
              className="om-director-toggle"
              data-enabled={director.ready}
              aria-haspopup={director.failed ? undefined : 'dialog'}
              title={director.failed ? 'AI 설정 다시 불러오기' : '기술이사 대화 설정'}
              disabled={busy || blocked || !online || director.loading}
              onClick={() => {
                attachments.reset();
                director.failed ? director.retry() : configure(true);
              }}
            >
              <MessageCircle size={14} />
              {director.failed
                ? '설정 다시 불러오기'
                : director.enabled
                  ? 'AI 기술이사'
                  : '기술이사 대화 켜기'}
            </button>
          )}
          {latest && !reply && !stale && !work && director.enabled && (
            <button
              type="button"
              className="om-prompt"
              aria-haspopup="dialog"
              title="입력한 글과 업무 맥락을 OpenAI에 보내 후속 작업 초안 생성"
              disabled={busy || blocked || !director.ready || !online || imageConsentNeeded}
              onClick={askDraft}
            >
              <Sparkles size={14} />
              후속 작업 프롬프트
            </button>
          )}
          {message && !work && !privateReply && execution === 'codex' && (
            <>
              <button
                type="button"
                title="전송 옵션"
                aria-label="전송 옵션"
                aria-haspopup="menu"
                aria-expanded={!!more}
                disabled={disabled || director.chat.uncertain}
                onClick={(e) => setMore(e.currentTarget)}
              >
                <Ellipsis size={16} />
              </button>
              <Menu anchorEl={more} open={!!more} onClose={() => setMore(null)}>
                <MenuItem onClick={comment} disabled={disabled} title={localSave.hint}>
                  {localSave.label}
                </MenuItem>
              </Menu>
            </>
          )}
          {work && !fixed && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                updateDraft({
                  intent: undefined,
                  text: draft.previous ?? draft.text,
                  previous: undefined,
                  snapshot: undefined,
                })
              }
            >
              <X size={14} />
              {draft.previous ? '이전 글 복원' : '대화로 돌아가기'}
            </button>
          )}
          {running && (
            <button
              type="button"
              className="om-stop"
              disabled={
                !online || blocked || busy || ['cancelling', 'reconciling'].includes(post.status)
              }
              onClick={() => setStop(post.runId)}
            >
              <Square size={12} />
              중단
            </button>
          )}
          {director.pending ? (
            <button
              className="om-send"
              type="button"
              aria-label="기술이사 요청 취소"
              title="기술이사 요청 취소"
              disabled={
                director.chat.stopping ||
                (director.pending === 'chat' && (!director.chat.progress || !online))
              }
              onClick={director.cancel}
            >
              <Square size={14} />
            </button>
          ) : (
            <button
              className="om-send"
              type="button"
              aria-label={action}
              title={action + ' (Enter)'}
              disabled={disabled || imageConsentNeeded || cannotSend}
              onClick={submit}
            >
              <ArrowUp size={18} />
            </button>
          )}
        </div>
      </div>
      <div className="om-hint" id="om-write-hint">
        <span role="status" className={director.error || (!busy && !!reason) ? 'om-alert' : ''}>
          {director.pending && <LoaderCircle size={13} className="om-thinking" />}
          {hint()}
        </span>
        {director.chat.uncertain && !busy ? (
          <>
            <button
              type="button"
              className="link"
              title="이미 전송된 메시지는 그대로 두고 재시도를 중단합니다."
              onClick={director.chat.discard}
            >
              재전송 안 함
            </button>
            <button
              type="button"
              className="link"
              title="기존 기록이 없을 때만 같은 요청을 다시 보냅니다"
              disabled={!online || blocked || !director.ready}
              onClick={director.chat.reconcile}
            >
              확인 후 재시도
            </button>
          </>
        ) : (
          <span>
            {draft.text.length > limit - 100
              ? draft.text.length + ' / ' + limit
              : 'Enter 전송 · Shift + Enter 줄바꿈'}
          </span>
        )}
      </div>
      {settings && (
        <Dialog
          open
          fullWidth
          maxWidth="xs"
          aria-labelledby={settingsId}
          onClose={() => configure(false)}
          className="om-follow-dialog"
        >
          <DialogTitle id={settingsId}>AI 기술이사 대화</DialogTitle>
          <DialogContent className="om-follow-summary">
            <strong>{project?.name}</strong>
            <p>
              대화를 켜면 전송할 때마다 기술이사가 질문에 답하고, 작업 요청은 실행 전에 검토할 수
              있게 정리합니다.
            </p>
            <p>
              대화와 초안 요청에는 입력한 글, 프로젝트 이름, 업무 규칙, 이전 지시·대화·보고 일부와
              변경 파일명, 검증·GitHub·CI 요약이 포함될 수 있습니다. 도메인 공유를 켜면 관련 지침과
              업무 지식도 함께 OpenAI에 보냅니다. 계정 사용량이 발생합니다.
            </p>
            <p>
              ‘전송 옵션’에서 댓글로만 남긴 글은 직접 선택한 경우에만 공유합니다. 이미지는 매번
              동의를 받으며 이전 첨부 파일을 자동 전송하지 않습니다. 답변을 중단해도 이미 보낸
              내용은 회수할 수 없습니다. 원본 파일 전송과 개발 권한은 그대로 유지됩니다.
            </p>
            {director.error && <p role="alert">{director.error}</p>}
          </DialogContent>
          <DialogActions className="om-follow-actions">
            <button type="button" className="plain" onClick={() => configure(false)}>
              닫기
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy || blocked || !online}
              onClick={() => director.change(() => configure(false))}
            >
              {director.enabled ? '대화 끄기' : '대화 켜기'}
            </button>
          </DialogActions>
        </Dialog>
      )}
      {proposal && (
        <FollowPrompt
          initial={proposal.result.text}
          round={post.round}
          canUse={!!latest && sameConversation(post, proposal.request)}
          close={() => offer(undefined)}
          insert={(text) => {
            updateDraft({
              text,
              intent: 'follow',
              snapshot: {
                runId: proposal.request.runId,
                expectedVersion: proposal.request.expectedVersion,
                lastCommentId: proposal.request.lastCommentId,
              },
              mode: proposal.result.mode,
              workflow: proposal.result.workflow,
              previous: draft.text,
            });
            offer(undefined);
            requestAnimationFrame(() => editor.current?.focus());
          }}
        />
      )}
      {review && (
        <Review
          {...{
            post,
            project,
            execution,
            draft,
            updateDraft,
            showChanges,
            review,
            localSave,
            comment,
            openSettings,
          }}
          disabled={
            disabled || review.original !== draft.text || review.lastCommentId !== latestComment
          }
          close={() => check(undefined)}
          start={(request) => {
            check(undefined);
            send(path + '/follow-ups', request);
          }}
        />
      )}
    </div>
  );
}

type ReviewData = {
  report: Comment;
  version: number;
  original: string;
  text: string;
  intent: Intent;
  lastCommentId: string | null;
};
type ReviewProps = Pick<
  ChatComposerProps,
  'post' | 'project' | 'execution' | 'draft' | 'updateDraft' | 'showChanges' | 'openSettings'
> & {
  review: ReviewData;
  localSave: ReturnType<typeof localSaveChoice>;
  disabled: boolean;
  close: () => void;
  comment: () => void;
  start: (request: Record<string, unknown>) => void;
};

function Review({
  post,
  project,
  execution,
  draft,
  updateDraft,
  showChanges,
  review,
  localSave,
  disabled,
  close,
  comment,
  start,
  openSettings,
}: ReviewProps) {
  const id = useId();
  const [confirmation, setConfirmation] = useState<string | null>();
  const [text, setText] = useState(review.text);
  const prefix = review.intent === 'revise' ? revisionPrefix : '';
  const instruction = prefix + text;
  const choice = useAiChoice(
    execution,
    project,
    draft.mode,
    post.title,
    instruction,
    {
      omitted: draft.omitted,
      change: (omitted) => updateDraft({ omitted }),
    },
    post.boardId,
  );
  const workflow = draft.workflow ?? review.report.workflow ?? post.workflow;
  const goal = post.goal;
  const {
    remaining,
    blocked: goalBlocked,
    checksGoal,
    allowAuto,
  } = goalFollow(goal, post.round, instruction, !!choice.live?.auto);
  const base = {
    ...(choice.live && { live: choice.live }),
    reportId: review.report.id,
    expectedVersion: review.version,
    ...(review.lastCommentId && { expectedLastCommentId: review.lastCommentId }),
    expectedRound: review.report.round,
    instruction,
    mode: draft.mode,
    workflow,
  };
  const consent = useGoalConsent(
    allowAuto && goal ? JSON.stringify([base, goal.id, remaining]) : undefined,
  );
  const request = consent.checked && goal ? { ...base, goalConsent: goal.id } : base;
  const decision = followDecision(post, request, project?.version, confirmation);
  const stale = disabled || decision === 'stale' || project?.id !== post.projectId;
  const valid =
    !stale && !goalBlocked && !choice.invalid && !!text.trim() && instruction.length <= 3000;
  const confirming = confirmation !== undefined;
  useLayoutEffect(() => {
    if (confirmation && !valid) setConfirmation(null);
  }, [confirmation, valid]);
  function proceed() {
    if (!valid) return;
    if (typeof decision === 'object') setConfirmation(decision.confirm);
    else if (decision === 'send') start(request);
  }
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      onClose={close}
      aria-labelledby={id}
      className="om-follow-dialog"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.repeat) e.preventDefault();
      }}
    >
      <DialogTitle id={id}>
        {stale
          ? '전송 조건이 바뀌었습니다'
          : confirming
            ? '원본에 반영할 변경이 남아 있습니다'
            : labels[review.intent] + ' 확인'}
      </DialogTitle>
      <DialogContent className="om-follow-summary">
        {goal && !stale && (
          <p role={goalBlocked ? 'alert' : 'status'}>
            {goalBlocked
              ? '목표가 일시정지 상태이거나 한도에 도달했습니다. 업무 상단에서 목표를 확인하세요.'
              : '목표 한도에서 1회를 사용합니다. 이후 ' +
                (remaining - 1) +
                '회 남음 · ' +
                (checksGoal && choice.live ? '기준별 QA 점검 포함' : '별도 목표 점검 없음') +
                (consent.checked ? ' · 자동 보완 최대 ' + (remaining - 1) + '회' : '')}
          </p>
        )}
        {stale ? (
          <p role="alert">
            새 작업을 시작하지 않았습니다. 업무 상태와 작성 내용을 다시 확인해 주세요.
          </p>
        ) : confirming ? (
          <>
            <strong>
              {post.title} · {post.round + 1}차 {labels[review.intent]}
            </strong>
            <p>
              다음 회차를 시작하면 {post.round}차 변경을 더 이상 승인할 수 없습니다. 이어서
              사용하려면 먼저 검토하고 원본에 반영하세요.
            </p>
            <p>취소하거나 이전 변경을 검토해도 작성한 내용은 남습니다.</p>
          </>
        ) : (
          <>
            <strong>
              {post.title} · {post.round + 1}차
            </strong>
            {draft.directorSent && review.original.length <= 2000 && <p>{localSave.hint}</p>}
            {!!draft.images?.length && (
              <p>
                첨부 이미지 {draft.images.length}장은 대화에 보관합니다. 다음 작업에는 이미지 없이
                아래 지시를 전달합니다.
              </p>
            )}
            <textarea
              aria-label="실행할 지시"
              rows={5}
              maxLength={3000 - prefix.length}
              className="om-prompt-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="om-options">
              <div className="form-pair">
                <WorkflowSelect
                  value={workflow}
                  change={(workflow) => updateDraft({ workflow, mode: defaultMode(workflow) })}
                />
                <ModeSelect value={draft.mode} onChange={(mode) => updateDraft({ mode })} />
              </div>
              {choice.control}
              {allowAuto && choice.live && (
                <GoalConsent {...consent} repairs={remaining - 1} turns={choice.live.turns} />
              )}
              {execution === 'codex' && choice.invalid && (
                <button
                  className="link"
                  type="button"
                  onClick={() => {
                    updateDraft({
                      text,
                      intent: review.intent,
                      previous: draft.previous ?? draft.text,
                      snapshot: {
                        runId: review.report.runId,
                        expectedVersion: review.version,
                        lastCommentId: review.lastCommentId,
                      },
                    });
                    close();
                    openSettings();
                  }}
                >
                  지시를 입력창에 남기고 AI 작업 환경 열기
                </button>
              )}
            </div>
          </>
        )}
      </DialogContent>
      <DialogActions className="om-follow-actions">
        <button type="button" className="plain" autoFocus onClick={close}>
          {stale ? '닫기' : '취소'}
        </button>
        {!stale &&
          (confirming ? (
            <button
              type="button"
              className="primary"
              onClick={() => {
                close();
                showChanges(post.runId);
              }}
            >
              이전 변경 검토
            </button>
          ) : (
            review.original.length <= 2000 && (
              <button type="button" className="plain" title={localSave.hint} onClick={comment}>
                {localSave.label}
              </button>
            )
          ))}
        {!stale && (
          <button
            type="button"
            className={confirming ? 'outline' : 'primary'}
            disabled={!valid}
            onClick={proceed}
          >
            {confirming
              ? '반영하지 않고 다음 회차 시작'
              : typeof decision === 'object'
                ? '미반영 변경 확인'
                : consent.checked
                  ? '자동 보완 포함해 시작'
                  : choice.action}
          </button>
        )}
      </DialogActions>
    </Dialog>
  );
}
