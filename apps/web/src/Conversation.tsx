import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useRef,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { GitHubSummary } from './GitHubRun';
import {
  ArrowDown,
  GitFork,
  Reply,
  GitCompareArrows,
  FileText,
  CheckCircle2,
  CheckCheck,
  CircleDashed,
  CornerDownRight,
  History,
  CircleAlert,
  FilePenLine,
  SquarePen,
  LockKeyhole,
} from 'lucide-react';
import {
  workflows,
  type PostDetail,
  type Comment,
  type Run,
} from '../../../packages/contracts/index.ts';
import { api, refresh } from './api';
import { executionLabel } from './execution';
import { Avatar } from './Avatar';
import { Markdown } from './Markdown';
import { quotePreview } from './chatMarkdown';
import { ChatReport } from './ChatChanges';
import { CommentAttachments } from './ChatImages';
import { person, taskLabel } from './FlowIdentity';
import { projectFlow } from './graphLayout';
import {
  answerText,
  isClosed,
  matchesRun,
  revisionPrefix,
  timeline,
  type ChatItem,
} from './chatTimeline';
import { savedHistory, useChatScroll } from './useChatScroll';
import { ChatComposer, type ChatComposerProps, type Composer } from './ChatComposer';
import { useDirector } from './useDirector';
import { CopyAnswer, DirectorProgress, ForwardMessage } from './DirectorChat';
import { AcceptSupplement } from './ReportAddenda';
import { FollowPrompt } from './FollowPrompt';
import { proposalFor, sameConversation } from './chatIntent';
import { time } from './inboxModel';
import './chat.css';
import './reading.css';

export type { Composer, Draft } from './ChatComposer';
export { isClosed } from './chatTimeline';

type Props = ChatComposerProps & {
  focusReport: React.RefObject<string | null>;
  run?: Run;
  linkedComment?: string;
  graph: (id: string, nodeId?: string) => void;
  showReport?: (id: string) => void;
  onComplete?: () => void;
  openSeparate?: (answer: Comment) => void;
};

const transfers = { question: '질문', answer: '답변', advice: '의견 요청', handoff: '인계' };
function Stamp({ date }: { date: string }) {
  return (
    <time title={new Date(date).toLocaleString('ko-KR')} dateTime={date}>
      {time(date)}
    </time>
  );
}

function ProgressMessage({
  row,
  graph,
  answer,
}: {
  row: ChatItem;
  graph: Props['graph'];
  answer?: () => void;
}) {
  const { task, delivery, state, to } = row.progress!;
  const [position, name] = person(task);
  const topic = delivery
    ? transfers[delivery] + (to ? ' · ' + person(to)[1] + '에게' : '')
    : task.title;
  return (
    <div className="om-message">
      <Avatar name={name} role={task.role} size={32} title={name + ' · ' + position} />
      <div className="om-body">
        <div className="om-byline">
          <strong>{name}</strong>
          <span>{position}</span>
          <Stamp date={row.createdAt} />
          {state && state !== 'passed' && (
            <span className="om-alert">{taskLabel(task, state)}</span>
          )}
          <button
            type="button"
            className="om-node"
            title="업무 흐름에서 노드 보기"
            aria-label={name + ' · ' + topic + ' · 업무 흐름에서 보기'}
            onClick={() => graph(row.runId, task.id)}
          >
            <GitFork size={13} />
            {topic}
          </button>
        </div>
        <Markdown text={row.body} runId={row.runId} reply />
        {delivery === 'question' && answer && (
          <button type="button" className="om-answer" onClick={answer}>
            <Reply size={13} />
            답변 남기기
          </button>
        )}
      </div>
    </div>
  );
}

function Running({
  post,
  run,
  online,
  graph,
}: {
  post: PostDetail;
  run?: Run;
  online: boolean;
  graph: Props['graph'];
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(interval);
  }, []);
  const active = useMemo(
    () => run && projectFlow(run, run.seq).nodes.find((t) => t.state === 'running'),
    [run],
  );
  const elapsed = run ? Math.floor((now - Date.parse(run.createdAt)) / 60000) : 0;
  const interrupted = post.status === 'reconciling';
  const message = !online
    ? '다시 연결되면 진행 상황을 확인합니다.'
    : interrupted
      ? '종료 확인이 필요합니다. 같은 지시를 다시 보내지 마세요.'
      : post.status === 'cancelling'
        ? '중단 여부 확인 중'
        : post.status === 'queued'
          ? '실행 대기 중'
          : post.status === 'finalizing'
            ? '최종 보고 준비 중'
            : active
              ? person(active)[1] + ' · ' + active.title + ' 진행 중'
              : post.round + '차 업무 진행 중';
  return (
    <div className="om-running" role="status">
      {interrupted ? <CircleAlert size={14} /> : <CircleDashed size={14} />}
      <span>
        {message}
        {!interrupted && elapsed > 0 && online ? ' · ' + elapsed + '분 경과' : ''}
      </span>
      <button type="button" onClick={() => graph(post.runId, active?.id)}>
        업무 흐름 보기
      </button>
    </div>
  );
}

export function Conversation(props: Props) {
  const {
    post,
    run,
    execution,
    visible,
    online = true,
    graph,
    showReport,
    showChanges,
    onChoose,
    linkedComment,
    target,
    draft,
    updateDraft,
  } = props;
  const editor = useRef<HTMLTextAreaElement>(null);
  const controller = useDirector(post, execution === 'codex', online, props.project?.version);
  const progress = controller.chat.progress;
  const [proposal, openProposal] = useState<ReturnType<typeof proposalFor>>();
  const events = useMemo(() => {
    const outgoing = new Map(post.directorMessages?.map((m) => [m.commentId, m]));
    const replies = new Map(post.directorMessages?.map((m) => [m.answerId, m]));
    const shared = new Set(post.directorMessages?.map((m) => m.sharedCommentId));
    return { outgoing, replies, shared };
  }, [post.directorMessages]);
  const locked = props.busy || props.blocked || !visible || !online;
  // Restoring a draft during search must never steal the next Enter from the
  // search field. Only consume an explicit action from this task's report tab.
  useLayoutEffect(() => {
    const requested = props.focusReport.current;
    props.focusReport.current = null;
    if (requested && target?.type === 'follow' && target.target.id === requested)
      editor.current?.focus({ preventScroll: true });
  }, [props.focusReport, target]);
  const thread = execution + '/' + post.id;
  const [previous, setPrevious] = useState(() => {
    const id = savedHistory(thread);
    return post.comments.some((c) => c.kind === 'report' && c.runId === id && c.round < post.round)
      ? id
      : '';
  });
  const history = useQuery({
    queryKey: ['run', previous],
    queryFn: ({ signal }) =>
      api<Run>('/runs/' + encodeURIComponent(previous) + '?postId=' + encodeURIComponent(post.id), {
        signal,
      }),
    enabled: !!previous && online,
  });
  const current = run && run.id === post.runId && matchesRun(post, run) ? run : undefined;
  const prior =
    previous && history.data && matchesRun(post, history.data) ? history.data : undefined;
  const comments = useMemo(() => new Map(post.comments.map((c) => [c.id, c])), [post.comments]);
  const rows = useMemo(
    () => timeline(post, [...(prior ? [prior] : []), ...(current ? [current] : [])]),
    [post, prior, current],
  );
  const { scroller, away, newCount, capture, goTo } = useChatScroll(
    thread,
    rows,
    previous,
    linkedComment,
    progress?.requestKey,
  );
  const [inspect, setInspect] = useState('');
  useLayoutEffect(() => {
    if (!inspect || prior?.id !== inspect) return;
    const first = rows.find((r) => r.runId === inspect && r.progress);
    if (first) goTo(first.key);
    setInspect('');
  }, [prior, inspect, rows]);

  function choose(next?: Composer) {
    onChoose(next);
    requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
  }
  function answer(row: ChatItem) {
    const text = answerText(row, draft.text);
    if (text.length > 2000) return;
    updateDraft({ text });
    requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
  }
  function message(row: ChatItem) {
    const c = row.comment;
    const report = c?.kind === 'report';
    const director = c?.director === true;
    const receipt = c && events.outgoing.get(c.id);
    const response = director && c ? events.replies.get(c.id) : undefined;
    const suggested = response && proposalFor(post, response);
    const interrupted = receipt?.state === 'failed' || receipt?.state === 'cancelled';
    const shared = c && events.shared.has(c.id);
    const instruction = row.kind === 'instruction';
    const parent = c?.parentId ? comments.get(c.parentId) : null;
    const actual = !!(c?.actual ?? post.comments.find((c) => c.round === 1)?.actual ?? post.actual);
    const old = row.runId !== post.runId;
    const matchedRun = old ? (prior?.id === row.runId ? prior : undefined) : current;
    if (row.kind === 'progress')
      return (
        <ProgressMessage
          row={row}
          graph={graph}
          answer={
            !target && !props.busy && answerText(row, draft.text).length <= 2000
              ? () => answer(row)
              : undefined
          }
        />
      );
    if (row.kind === 'applied')
      return (
        <div className="om-applied">
          <CheckCircle2 size={15} />
          {row.round}차 {row.body}
          <Stamp date={row.createdAt} />
        </div>
      );
    const name = report || director ? c.leadName || c.leadPosition || '기술이사' : '대표';
    const revision = c?.kind === 'instruction' && c.body.startsWith(revisionPrefix);
    const label = report ? '최종 보고' : revision ? '보완 요청' : c ? '추가 지시' : '업무 지시';
    return (
      <div
        className={'om-message ' + (report ? 'om-report' : director ? 'om-director' : 'om-mine')}
        data-chat-report={report || undefined}
      >
        <Avatar name={name} role={report || director ? 'lead' : 'owner'} size={32} />
        <div className="om-body">
          <div className="om-byline">
            <strong>{name}</strong>
            {director && <span>AI 기술이사</span>}
            {c?.localOnly && (
              <span className="om-state">
                <LockKeyhole size={12} />
                {shared ? '로컬 댓글 · AI 요청에 선택됨' : '로컬 댓글 · AI 대화에서 제외'}
              </span>
            )}
            {response?.kind === 'clarify' && <span className="om-round">추가 확인 필요</span>}
            {response?.kind === 'supplement' && <span className="om-round">보고 보완 제안</span>}
            {response?.kind === 'separate' && <span className="om-round">별도 업무 제안</span>}
            {response?.kind === 'opinion' && <span className="om-round">의견 확인</span>}
            {suggested && (
              <span className="om-round">
                {response.kind === 'draft'
                  ? '후속 작업 초안'
                  : response.kind === 'resume'
                    ? '업무 재개 제안'
                    : response.kind === 'review'
                      ? '읽기 전용 검토 제안'
                      : suggested.intent === 'revise'
                        ? '보완 제안'
                        : '추가 작업 제안'}
              </span>
            )}
            {report && c.leadPosition && c.leadPosition !== name && <span>{c.leadPosition}</span>}
            {(report || instruction) && (
              <span className="om-round">
                {row.round}차 {label}
              </span>
            )}
            <Stamp date={row.createdAt} />
            {report && <Seen comment={c} visible={visible && online} />}
          </div>
          {parent && (!director || response?.sharedCommentId) && (
            <button type="button" className="om-parent" onClick={() => goTo('c-' + parent.id)}>
              <CornerDownRight size={13} />
              <span>
                {parent.round}차{' '}
                {parent.kind === 'report' ? '보고' : parent.director ? '답변' : '댓글'} ·{' '}
                {quotePreview(parent.body) || '원문 보기'}
              </span>
            </button>
          )}
          {(!!c?.imageCount || !!c?.fileCount) && <CommentAttachments comment={c} />}
          <div className="om-text">
            {report && matchedRun ? (
              <ChatReport
                run={matchedRun}
                report={c}
                post={post}
                project={props.project}
                execution={execution}
                visible={visible && online}
                showChanges={showChanges}
              />
            ) : (
              <Markdown
                runId={row.runId}
                reply={director}
                report={
                  report ? { title: post.title, lead: c.leadName, run: matchedRun } : undefined
                }
                text={revision ? row.body.slice(revisionPrefix.length) : row.body}
              />
            )}
            {!c && post.criteria && (
              <div className="om-condition">
                <b>완료 기준</b>
                <Markdown text={post.criteria} />
              </div>
            )}
            {!c && post.restrictions && (
              <div className="om-condition">
                <b>제한사항</b>
                <Markdown text={post.restrictions} />
              </div>
            )}
          </div>
          {instruction && (
            <div className="om-meta">
              {workflows[c?.workflow ?? post.workflow]} ·{' '}
              {executionLabel(actual, c?.mode ?? post.mode)}
            </div>
          )}
          {report && !actual && <div className="om-meta">모의 결과 · 원본 미반영</div>}
          {report && actual && c.mode === 'development' && !old && post.githubState && (
            <GitHubSummary id={row.runId} />
          )}
          {interrupted && (
            <div role="status" className="om-meta om-alert">
              <CircleAlert size={14} />
              {receipt.state === 'cancelled'
                ? '답변 생성을 취소했습니다.'
                : '응답 실패' + (receipt.error ? ' · ' + receipt.error : '')}
            </div>
          )}
          <div className="om-buttons">
            {execution === 'codex' &&
              c &&
              (c.localOnly || (interrupted && receipt.runId === post.runId)) && (
                <ForwardMessage
                  post={post}
                  comment={c}
                  director={controller}
                  disabled={locked}
                  retry={interrupted && receipt.runId === post.runId ? receipt : undefined}
                />
              )}
            {response?.kind === 'supplement' && c && !old && (
              <AcceptSupplement
                post={post}
                answerId={c.id}
                disabled={locked || !!controller.pending}
              />
            )}
            {response?.kind === 'separate' && c && props.openSeparate && (
              <button
                type="button"
                className="om-emphasis"
                disabled={locked || !!controller.pending}
                onClick={() => props.openSeparate?.(c)}
              >
                <SquarePen size={14} /> 새 업무로 의논
              </button>
            )}
            {suggested && (
              <button
                type="button"
                className="om-emphasis"
                aria-haspopup="dialog"
                onClick={() => openProposal(suggested)}
              >
                <FilePenLine size={14} />{' '}
                {response.kind === 'draft'
                  ? '프롬프트 편집'
                  : response.kind === 'review'
                    ? '검토 범위 확인'
                    : response.kind === 'resume'
                      ? '재개 범위 확인'
                      : '작업 검토'}
              </button>
            )}
            {report && !old && props.onComplete && (
              <button
                className={post.completedAt ? undefined : 'om-emphasis'}
                type="button"
                disabled={props.blocked || !online}
                onClick={props.onComplete}
                title={
                  post.completedAt
                    ? '검토 대기로 되돌리기'
                    : '이 회차의 최종 보고를 수락하고 업무 완료'
                }
              >
                <CheckCheck size={15} />
                {post.completedAt ? '완료 취소' : '업무 완료'}
              </button>
            )}
            {report && showReport && (
              <button type="button" className="om-emphasis" onClick={() => showReport(row.runId)}>
                <FileText size={14} />
                최종 보고
              </button>
            )}
            {report &&
              c.mode === 'development' &&
              actual &&
              (!matchedRun || matchedRun.status === 'succeeded') && (
                <button type="button" onClick={() => showChanges(row.runId)}>
                  <GitCompareArrows size={14} />
                  {c.appliedAt ? '변경 보기' : '변경 검토'}
                </button>
              )}
            {(report || instruction) && (
              <button type="button" onClick={() => graph(row.runId)}>
                <GitFork size={13} />
                {report ? row.round + '차 흐름' : '업무 흐름 보기'}
              </button>
            )}
            {report && old && (
              <button
                type="button"
                aria-expanded={previous === row.runId}
                onClick={() => {
                  const id = previous === row.runId ? '' : row.runId;
                  setPrevious(id);
                  setInspect(id);
                }}
              >
                <History size={14} />
                {previous === row.runId ? '협업 기록 접기' : '협업 기록 보기'}
              </button>
            )}
            {director && <CopyAnswer text={row.body} />}
            {c && (!interrupted || c.localOnly) && (
              <button
                type="button"
                disabled={props.busy || !!controller.pending}
                onClick={() =>
                  choose({ type: 'reply', target: c, version: post.version, mode: c.mode })
                }
              >
                <Reply size={13} />
                {c.localOnly ? '로컬 답글' : '답글'}
              </button>
            )}
          </div>
          {report && row.runId === previous && (
            <div className="om-meta" role="status">
              {history.isError ? (
                <button type="button" onClick={() => void history.refetch()}>
                  기록 다시 불러오기
                </button>
              ) : !online && !prior ? (
                '다시 연결되면 기록을 불러옵니다.'
              ) : history.isPending ? (
                '협업 기록을 불러오는 중'
              ) : !rows.some((r) => r.progress && r.runId === previous) ? (
                '이 회차에 표시할 협업 메시지가 없습니다.'
              ) : null}
            </div>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="om-chat">
      <div className="om-feed">
        <div
          className="om-scroll"
          ref={scroller}
          onScroll={capture}
          role="log"
          aria-live="off"
          aria-label="업무 대화"
          tabIndex={0}
        >
          {rows.map((row, i) => {
            const date = new Date(row.createdAt);
            const showDate =
              !i || date.toDateString() !== new Date(rows[i - 1].createdAt).toDateString();
            return (
              <article
                className="om-row"
                key={row.key}
                data-row={row.key}
                id={row.kind !== 'applied' && row.comment ? row.key : undefined}
              >
                {showDate && (
                  <div className="om-date">
                    {date.toLocaleDateString('ko-KR', {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                      weekday: 'short',
                    })}
                  </div>
                )}
                {message(row)}
              </article>
            );
          })}
          {progress && (
            <DirectorProgress
              message={progress}
              name={
                current?.settings?.members.find((m) => m.role === 'lead')?.name || 'AI 기술이사'
              }
              online={online}
            />
          )}
        </div>
        {away && (
          <button type="button" aria-live="polite" className="om-jump" onClick={() => goTo()}>
            <ArrowDown size={14} />
            {newCount > 0 ? '새 메시지 ' + newCount + '개' : '최신 메시지로 이동'}
          </button>
        )}
      </div>
      {!isClosed(post.status) && (
        <Running post={post} run={current} online={online} graph={graph} />
      )}
      <ChatComposer
        key={target ? target.type + target.target.id : 'chat'}
        {...props}
        onChoose={choose}
        onSubmitted={() => {
          setInspect('');
          goTo();
        }}
        editor={editor}
        director={controller}
      />
      {proposal && (
        <FollowPrompt
          initial={proposal.text}
          round={comments.get(proposal.snapshot.lastCommentId)?.round ?? post.round}
          canUse={
            !locked &&
            !controller.pending &&
            !target &&
            !draft.intent &&
            !draft.images?.length &&
            !draft.files?.length &&
            isClosed(post.status) &&
            !!post.comments.find((c) => c.runId === post.runId && c.kind === 'report') &&
            sameConversation(post, proposal.snapshot)
          }
          close={() => openProposal(undefined)}
          insert={(text) => {
            updateDraft({
              ...proposal,
              text,
              previous: draft.text,
              outgoingKey: undefined,
              directorSent: undefined,
            });
            openProposal(undefined);
            requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
          }}
        />
      )}
    </div>
  );
}

// Read status is separate from permission to compose, inspect data or approve.
export const ReportReadContext = createContext(true);
export function Seen({ comment, visible }: { comment: Comment; visible: boolean }) {
  const marker = useRef<HTMLSpanElement>(null);
  const allowRead = useContext(ReportReadContext);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = marker.current;
    if (!allowRead || !visible || comment.read || !el || failed) return;
    let viewing = false,
      sent = false,
      disposed = false;
    // Menus and dialogs may be portalled outside the task room. Intersection
    // alone does not tell us that a modal is covering a report.
    const overlays = new MutationObserver(() => mark());
    const mark = () => {
      if (
        disposed ||
        sent ||
        !viewing ||
        !el.isConnected ||
        document.hidden ||
        !document.hasFocus()
      )
        return;
      if (
        el.closest('[aria-hidden="true"], [inert], [hidden]') ||
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"], dialog[open]',
        )
      ) {
        overlays.observe(document.body, {
          childList: true,
          subtree: true,
          attributeFilter: ['aria-hidden', 'inert', 'hidden', 'open'],
        });
        return;
      }
      overlays.disconnect();
      sent = true;
      // A GitHub result can mark the same report unread again.
      api('/reports/' + comment.id + '/read', { body: {}, key: crypto.randomUUID() })
        .then(() => refresh(comment.postId))
        .catch(() => setFailed(true));
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        viewing = entry.isIntersecting && entry.intersectionRatio >= 0.1;
        mark();
      },
      { threshold: 0.1 },
    );
    observer.observe(el.closest('[data-chat-report]') ?? el);
    document.addEventListener('visibilitychange', mark);
    window.addEventListener('focus', mark);
    return () => {
      disposed = true;
      observer.disconnect();
      overlays.disconnect();
      document.removeEventListener('visibilitychange', mark);
      window.removeEventListener('focus', mark);
    };
  }, [allowRead, visible, comment.read, comment.id, comment.postId, failed]);
  if (comment.read) return null;
  return failed ? (
    <button className="link" onClick={() => setFailed(false)}>
      읽음 재시도
    </button>
  ) : (
    <span className="new" ref={marker} aria-label="읽지 않음" />
  );
}
