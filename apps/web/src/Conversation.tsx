import { t as tr, locale } from './i18n.ts';
import { useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react';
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
  History,
  CircleAlert,
  FilePenLine,
  SquarePen,
} from 'lucide-react';
import { type PostDetail, type Comment, type Run } from '../../../packages/contracts/index.ts';
import { MessageBubble, Stamp } from './ChatMessage';
export { ReportReadContext, Seen } from './ChatMessage';
import { api } from './api';
import { Avatar } from './Avatar';
import { Markdown } from './Markdown';
import { ChatReport } from './ChatChanges';
import { person, taskLabel } from './FlowIdentity';
import { projectFlow } from './graphLayout';
import { answerText, isClosed, matchesRun, timeline, type ChatItem } from './chatTimeline';
import { savedHistory, useChatScroll } from './useChatScroll';
import { ChatComposer, type ChatComposerProps, type Composer } from './ChatComposer';
import { useDirector } from './useDirector';
import { DirectorProgress, ForwardMessage } from './DirectorChat';
import { AcceptSupplement } from './ReportAddenda';
import { FollowPrompt } from './FollowPrompt';
import { commentIndex, proposalFor, sameConversation } from './chatIntent';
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

const transfers = {
  get question() {
    return tr('chat.question');
  },
  get answer() {
    return tr('chat.answer');
  },
  get advice() {
    return tr('chat.feedbackRequest');
  },
  get handoff() {
    return tr('chat.handoff');
  },
};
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
    ? to
      ? tr('chat.addressedTo', { type: transfers[delivery], name: person(to)[1] })
      : transfers[delivery]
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
            title={tr('chat.showNodeInWorkflow')}
            aria-label={name + ' · ' + topic + tr('chat.showInWorkflow')}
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
            {tr('chat.reply2')}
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
    ? tr('chat.wellCheckProgressWhenReconnected')
    : interrupted
      ? tr('chat.confirmWhetherTheRunEndedDontSendThe')
      : post.status === 'cancelling'
        ? tr('chat.checkingCancellation')
        : post.status === 'queued'
          ? tr('chat.queued')
          : post.status === 'finalizing'
            ? tr('chat.preparingFinalReport')
            : active
              ? tr('chat.employeeWorking', { name: person(active)[1], task: active.title })
              : tr('chat.taskRunning', { round: post.round });
  return (
    <div className="om-running" role="status">
      {interrupted ? <CircleAlert size={14} /> : <CircleDashed size={14} />}
      <span>
        {message}
        {!interrupted && elapsed > 0 && online ? tr('chat.elapsedTime', { minutes: elapsed }) : ''}
      </span>
      <button type="button" onClick={() => graph(post.runId, active?.id)}>
        {tr('chat.viewWorkflow')}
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
    const forwarded = new Set(
      post.directorMessages
        ?.filter((m) => m.sharedCommentId === m.commentId)
        .map((m) => m.commentId),
    );
    return { outgoing, replies, shared, forwarded };
  }, [post.directorMessages]);
  const locked = props.busy || props.blocked || !visible || !online;
  const composingLocked = props.busy || !!controller.pending || controller.chat.uncertain;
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
  const index = useMemo(() => commentIndex(post), [post.comments, post.runId]);
  const comments = index.byId;
  const rows = useMemo(
    () => timeline(post, [...(prior ? [prior] : []), ...(current ? [current] : [])]),
    [post, prior, current, locale()],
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
  // Only event handlers use this ref. Always reply with the latest post and draft.
  const messageEvents = useRef({ goTo, choose });
  useLayoutEffect(() => {
    messageEvents.current = { goTo, choose };
  });
  function answer(row: ChatItem) {
    const text = answerText(row, draft.text);
    if (text.length > 2000) return;
    updateDraft({ text, outgoingKey: undefined });
    requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
  }
  function message(row: ChatItem) {
    const c = row.comment;
    const report = c?.kind === 'report';
    const director = c?.director === true;
    const receipt = c && events.outgoing.get(c.id);
    const response = director && c ? events.replies.get(c.id) : undefined;
    const suggested = response && proposalFor(post, response, index);
    const interrupted = receipt?.state === 'failed' || receipt?.state === 'cancelled';
    const shared = c && events.shared.has(c.id);
    const instruction = row.kind === 'instruction';
    const parent = c?.parentId ? comments.get(c.parentId) : null;
    const actual = !!(c?.actual ?? index.firstActual ?? post.actual);
    const old = row.runId !== post.runId;
    const matchedRun = old ? (prior?.id === row.runId ? prior : undefined) : current;
    if (row.kind === 'progress')
      return (
        <ProgressMessage
          row={row}
          graph={graph}
          answer={
            !target &&
            !draft.intent &&
            !composingLocked &&
            answerText(row, draft.text).length <= 2000
              ? () => answer(row)
              : undefined
          }
        />
      );
    if (row.kind === 'applied')
      return (
        <div className="om-applied">
          <CheckCircle2 size={15} />
          {tr('chat.runNumber', { round: row.round })} {row.body}
          <Stamp date={row.createdAt} />
        </div>
      );
    const canForward =
      execution === 'codex' && c && (c.localOnly || (interrupted && receipt.runId === post.runId));
    const hasProposal =
      suggested || response?.kind === 'separate' || response?.kind === 'supplement';
    return (
      <MessageBubble
        row={row}
        post={post}
        visible={visible && online}
        shared={shared}
        actual={actual}
        parent={!director || response?.sharedCommentId ? parent : undefined}
        canReply={!interrupted || !!c?.localOnly}
        composingLocked={composingLocked}
        events={messageEvents}
        response={response}
        suggested={suggested}
        reportView={
          report ? (
            matchedRun ? (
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
                report={{ title: post.title, lead: c.leadName }}
                fileLinks={!c.external}
                text={row.body}
              />
            )
          ) : undefined
        }
        notices={
          (report || interrupted) && (
            <>
              {report && actual && c.mode === 'development' && !old && post.githubState && (
                <GitHubSummary id={row.runId} />
              )}
              {interrupted && (
                <div role="status" className="om-meta om-alert">
                  <CircleAlert size={14} />
                  {receipt.state === 'cancelled'
                    ? tr('chat.responseCancelled')
                    : tr('chat.responseFailed') + (receipt.error ? ' · ' + receipt.error : '')}
                </div>
              )}
            </>
          )
        }
        history={
          report &&
          row.runId === previous && (
            <div className="om-meta" role="status">
              {history.isError ? (
                <button type="button" onClick={() => void history.refetch()}>
                  {tr('chat.reloadHistory')}
                </button>
              ) : !online && !prior ? (
                tr('chat.historyWillReloadWhenReconnected')
              ) : history.isPending ? (
                tr('chat.loadingCollaborationHistory')
              ) : !rows.some((r) => r.progress && r.runId === previous) ? (
                tr('chat.noTeamMessagesForThisRun')
              ) : null}
            </div>
          )
        }
      >
        {report || instruction || canForward || hasProposal ? (
          <>
            {canForward && (
              <ForwardMessage
                alreadyShared={events.forwarded.has(c.id)}
                sharedNote={
                  interrupted && receipt.sharedCommentId
                    ? comments.get(receipt.sharedCommentId)
                    : undefined
                }
                comment={c}
                director={controller}
                onSubmitted={() => goTo()}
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
                <SquarePen size={14} /> {tr('chat.discussAsANewTask')}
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
                  ? tr('chat.editPrompt')
                  : response.kind === 'review'
                    ? tr('chat.reviewScope')
                    : response.kind === 'resume'
                      ? tr('chat.reviewResumeScope')
                      : tr('chat.reviewTask2')}
              </button>
            )}
            {(report || instruction) && (
              <>
                {report && !old && props.onComplete && (
                  <button
                    className={post.completedAt ? undefined : 'om-emphasis'}
                    type="button"
                    disabled={props.blocked || !online}
                    onClick={props.onComplete}
                    title={
                      post.completedAt
                        ? tr('chat.returnToReview')
                        : tr('chat.acceptThisReportAndCompleteTheTask')
                    }
                  >
                    <CheckCheck size={15} />
                    {post.completedAt ? tr('chat.reopen') : tr('chat.markComplete')}
                  </button>
                )}
                {report && showReport && (
                  <button
                    type="button"
                    className="om-emphasis"
                    onClick={() => showReport(row.runId)}
                  >
                    <FileText size={14} />
                    {tr('chat.finalReport')}
                  </button>
                )}
                {report &&
                  c.mode === 'development' &&
                  actual &&
                  (!matchedRun || matchedRun.status === 'succeeded') && (
                    <button type="button" onClick={() => showChanges(row.runId)}>
                      <GitCompareArrows size={14} />
                      {c.appliedAt ? tr('chat.viewChanges2') : tr('chat.reviewChanges')}
                    </button>
                  )}
                {(report || instruction) && (
                  <button type="button" onClick={() => graph(row.runId)}>
                    <GitFork size={13} />
                    {report
                      ? tr('chat.runWorkflow', { round: row.round })
                      : tr('chat.viewWorkflow')}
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
                    {previous === row.runId
                      ? tr('chat.hideCollaborationHistory')
                      : tr('chat.showCollaborationHistory')}
                  </button>
                )}
              </>
            )}
          </>
        ) : null}
      </MessageBubble>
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
          aria-label={tr('chat.taskChat')}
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
                    {date.toLocaleDateString(locale(), {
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
                current?.settings?.members.find((m) => m.role === 'lead')?.name ||
                tr('chat.aiDirector')
              }
              online={online}
            />
          )}
        </div>
        {away && (
          <button type="button" aria-live="polite" className="om-jump" onClick={() => goTo()}>
            <ArrowDown size={14} />
            {newCount > 0
              ? tr('chat.newMessageCount', { count: newCount })
              : tr('chat.jumpToLatest')}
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
            !composingLocked &&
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
