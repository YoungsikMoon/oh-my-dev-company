import { t as tr } from './i18n.ts';
import { lazy, Suspense, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Menu, MenuItem } from '@mui/material';
import {
  ArrowLeft,
  Ellipsis,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  Square,
  Trash2,
  Users,
  MessagesSquare,
  Network,
  Files,
  GitCompareArrows,
  FileCheck2,
} from 'lucide-react';
import type { Comment, PostDetail, Project, Run } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import { People } from './Avatar';
import { Status } from './Inbox';
import { reviewState, tabs, type TaskTab } from './inboxModel';
import { canComplete } from './resultData';
import {
  Conversation,
  isClosed,
  ReportReadContext,
  type Draft,
  type Composer,
} from './Conversation';
import type { Execution } from './execution';
import type { View } from './Navigation';
import { showsInbox, type Desk } from './DeskLayout';
import { ChatFiles } from './ChatFiles';
import { byDomain } from './domainView';
import { LocationPath } from './LocationPath';
import { ResolveGoal, TaskGoal } from './TaskGoal';
import { GoalProgress } from './GoalResults';
const WorkResults = lazy(() => import('./WorkResults').then((m) => ({ default: m.WorkResults })));
const loadFlow = () => import('./Flow');
const Flow = lazy(loadFlow);
function prepareFlow() {
  void loadFlow().catch(() => {});
}

const sections = {
  get chat() {
    return [tr('workflow.chat2'), MessagesSquare] as const;
  },
  get flow() {
    return [tr('workflow.workflow'), Network] as const;
  },
  get artifacts() {
    return [tr('tasks.artifacts'), Files] as const;
  },
  get changes() {
    return [tr('delivery.codeChanges'), GitCompareArrows] as const;
  },
  get report() {
    return [tr('chat.finalReport'), FileCheck2] as const;
  },
} as const;
type Props = {
  desk: Desk;
  post: PostDetail;
  activatePreview?: () => void;
  obscured: boolean;
  project?: Project;
  view: View;
  go: (v: View, replace?: boolean) => void;
  pinned: boolean;
  togglePin: () => void;
  draft: Draft;
  target?: Composer;
  onChoose: (next?: Composer) => void;
  updateDraft: (change: Partial<Draft>) => void;
  execution: Execution;
  online: boolean;
  blocked: boolean;
  busy: boolean;
  setStop: (id: string) => void;
  requestDelete: (post: PostDetail) => void;
  openSeparate: (answer: Comment) => void;
  send: (path: string, body: Record<string, unknown>, key?: string) => void;
};
export function TaskRoom({
  desk,
  post,
  activatePreview,
  obscured,
  project,
  view,
  go,
  pinned,
  togglePin,
  draft,
  target,
  onChoose,
  updateDraft,
  execution,
  online,
  blocked,
  busy,
  setStop,
  requestDelete,
  openSeparate,
  send,
}: Props) {
  const tab = view.tab ?? 'chat';
  const [anchor, menu] = useState<HTMLElement | null>(null);
  const tabList = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const strip = tabList.current;
    if (!strip) return;
    // On a phone the round selector can push the active tab out of view.
    const reveal = () => {
      const button = strip.querySelector<HTMLElement>('[aria-selected="true"]');
      if (button && strip.scrollWidth > strip.clientWidth)
        button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    reveal();
    return () => observer.disconnect();
  }, [tab]);
  const focusReport = useRef<string | null>(null);
  const allowRead = online && !obscured && !anchor && !activatePreview;
  const board = project?.boards.find((b) => b.id === post.boardId);
  const reports = post.comments.filter((c) => c.kind === 'report');
  const past = tab !== 'chat' && reports.find((c) => c.runId === view.roundRun);
  const runId = past ? past.runId : post.runId;
  const report = reports.find((c) => c.runId === runId);
  const selected = useQuery({
    queryKey: ['run', runId],
    queryFn: ({ signal }) => api<Run>('/runs/' + encodeURIComponent(runId), { signal }),
    refetchOnMount: 'always',
  });
  // Do not render data from a different task, including stale URL parameters.
  const run = selected.data?.postId === post.id ? selected.data : undefined;
  const readOnly = !!(
    project?.archived ||
    !board?.active ||
    board.archived ||
    (board.domainId && byDomain(project, board.domainId)?.archived !== false)
  );
  const disabled = blocked || readOnly;
  const onComplete =
    !readOnly &&
    !selected.isError &&
    run &&
    report &&
    reviewState(post) &&
    canComplete({ post, project, report, run, execution }, undefined)
      ? () =>
          send('/posts/' + encodeURIComponent(post.id) + '/completion', {
            runId: run.id,
            reportId: report.id,
            expectedVersion: post.version,
            expectedRevision: post.completionRevision ?? 0,
            completed: !post.completedAt,
          })
      : undefined;
  function navigate(tab: TaskTab, roundRun?: string, node?: string) {
    go({
      ...view,
      tab: tab === 'chat' ? undefined : tab,
      roundRun: tab === 'chat' || roundRun === post.runId ? undefined : roundRun,
      node,
      comment: undefined,
    });
  }
  function follow(comment: Comment, intent: 'follow' | 'revise', seed?: string) {
    focusReport.current = comment.id;
    onChoose({
      type: 'follow',
      target: comment,
      version: post.version,
      mode: seed && intent === 'follow' ? 'analysis' : comment.mode,
      seed,
      ...(intent === 'revise' ? { intent } : {}),
    });
    navigate('chat');
  }
  const activeRun = runId === post.runId;
  const participants = activeRun
    ? post.assignees
    : (run?.settings?.members.filter((m) =>
        run.events.some((e) => e.add?.some((n) => n.role === m.role)),
      ) ?? []);
  const closeList = () => {
    if (desk.single)
      go({
        ...view,
        post: undefined,
        tab: undefined,
        roundRun: undefined,
        node: undefined,
        comment: undefined,
      });
    else desk.change({ inboxHidden: !desk.layout.inboxHidden });
  };
  const listLabel = desk.single
    ? tr('desk.backToTasks')
    : desk.layout.inboxHidden
      ? tr('tasks.expandTaskList')
      : tr('tasks.collapseTaskList');
  const ListIcon = desk.single
    ? ArrowLeft
    : desk.layout.inboxHidden
      ? PanelLeftOpen
      : PanelLeftClose;
  const fullLabel = desk.full ? tr('delivery.exitFullScreen') : tr('tasks.fullScreen');
  const Heading = showsInbox(desk, true) ? 'h2' : 'h1';
  function action(handler: () => void) {
    return () => {
      menu(null);
      handler();
    };
  }

  let content: ReactNode;
  if (tab === 'chat') {
    content = (
      <Conversation
        key={post.id}
        post={post}
        focusReport={focusReport}
        project={project}
        execution={execution}
        draft={draft}
        target={target}
        visible={online}
        blocked={disabled}
        busy={busy}
        graph={(id, node) => navigate('flow', id, node)}
        setStop={setStop}
        onChoose={onChoose}
        updateDraft={updateDraft}
        send={send}
        online={online}
        run={run}
        linkedComment={view.comment}
        showReport={(id) => navigate('report', id)}
        onComplete={onComplete}
        openSeparate={openSeparate}
        showChanges={(id) => navigate('changes', id)}
        openSettings={() => go({ project: post.projectId, panel: 'ai', edit: 'start' })}
      />
    );
  } else if (!run) {
    content = (
      <p className="wait" role="status">
        {selected.isPending
          ? tr('tasks.loadingTaskHistory')
          : tr('tasks.historyUnavailableForThisRun')}
      </p>
    );
  } else if (tab === 'flow') {
    content = (
      <div className="room-flow">
        <Suspense fallback={<p className="wait">{tr('desk.preparingWorkflow')}</p>}>
          <Flow
            key={run.id + ':' + (view.node ?? '')}
            run={run}
            post={post}
            onReview={() => navigate('changes', run.id)}
            embedded
            onBack={() => navigate('chat')}
          />
        </Suspense>
      </div>
    );
  } else {
    content = (
      <Suspense
        fallback={
          <p className="wait" role="status">
            {tr('tasks.loadingResults')}
          </p>
        }
      >
        <WorkResults
          key={tab + run.id}
          tab={tab}
          post={post}
          project={project}
          run={run}
          report={report}
          execution={execution}
          blocked={disabled || selected.isError}
          visible={online}
          send={send}
          navigate={(next) => navigate(next, run.id)}
          openEditor={(edit) => go({ ...view, project: post.projectId, panel: 'boards', edit })}
          follow={follow}
          onComplete={onComplete}
        />
      </Suspense>
    );
  }
  return (
    <section className="task-room" aria-label={tr('tasks.taskDetails')}>
      <header className="room-head">
        <div className="room-meta">
          {!desk.full && (
            <button
              className="desk-icon"
              title={listLabel}
              aria-label={listLabel}
              onClick={closeList}
            >
              <ListIcon size={17} />
            </button>
          )}
          <LocationPath compact project={project} boardId={post.boardId} task={post} go={go} />
          {activeRun && (post.goal || (report && !readOnly)) && (
            <ChatFiles key={post.id} runId={runId} root={project?.folder?.path}>
              <TaskGoal
                post={post}
                run={run}
                demo={execution === 'demo'}
                disabled={disabled || busy || !online}
                mayRevoke={online && !readOnly}
                prepare={(text) => report && follow(report, 'follow', text)}
                results={() => navigate(report ? 'report' : 'flow')}
                inspect={(step) => navigate('flow', step.runId, step.node)}
                stop={() => setStop(post.runId)}
              />
            </ChatFiles>
          )}
          <People members={participants} size={desk.width < 440 ? 21 : 25} />
          <button
            className="desk-icon"
            aria-label={fullLabel}
            title={fullLabel}
            aria-pressed={desk.full}
            onClick={() => desk.focus(!desk.full)}
          >
            {desk.full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button
            className="desk-icon"
            aria-label={tr('tasks.taskMenu')}
            title={tr('tasks.manageTask')}
            aria-haspopup="menu"
            onClick={(e) => menu(e.currentTarget)}
          >
            <Ellipsis size={19} />
          </button>
        </div>
        <div className="room-name">
          <Heading title={post.title}>{post.title}</Heading>
          {report?.external === 1 && (
            <span className="wr-secondary">{tr('tasks.externalWork')}</span>
          )}
          <Status post={post} />
        </div>
        {activeRun && post.goal && <GoalProgress goal={post.goal} post={post} run={run} />}
        <div className="tab-row">
          <div className="desk-tabs" role="tablist" aria-label={tr('tasks.taskView')} ref={tabList}>
            {tabs.map((name, index) => {
              const [text, Icon] = sections[name];
              return (
                <button
                  key={name}
                  type="button"
                  id={'task-tab-' + name}
                  onFocus={name === 'flow' ? prepareFlow : undefined}
                  onPointerEnter={name === 'flow' ? prepareFlow : undefined}
                  role="tab"
                  aria-selected={tab === name}
                  aria-controls="task-content"
                  tabIndex={tab === name ? 0 : -1}
                  onClick={() => {
                    if (name !== tab) navigate(name, runId);
                  }}
                  onKeyDown={(e) => {
                    const next: Record<string, number> = {
                      Home: 0,
                      End: tabs.length - 1,
                      ArrowLeft: (index + tabs.length - 1) % tabs.length,
                      ArrowRight: (index + 1) % tabs.length,
                    };
                    if (!Object.hasOwn(next, e.key)) return;
                    e.preventDefault();
                    const dest = tabList.current?.querySelectorAll('button')[next[e.key]];
                    dest?.focus();
                    dest?.click();
                  }}
                >
                  <Icon size={15} />
                  {text}
                </button>
              );
            })}
          </div>
          {tab !== 'chat' && post.round > 1 && (
            <select
              aria-label={tr('tasks.run')}
              value={runId}
              onChange={(e) => navigate(tab, e.target.value)}
            >
              <option value={post.runId}>{tr('chat.currentRun', { round: post.round })}</option>
              {reports
                .filter((r) => r.runId !== post.runId)
                .reverse()
                .map((r) => (
                  <option key={r.runId} value={r.runId}>
                    {tr('chat.runNumber', { round: r.round })}
                  </option>
                ))}
            </select>
          )}
        </div>
      </header>
      {readOnly && (
        <div className="room-banner">{tr('tasks.readOnlyChannelOnlySavedTasksAreAvailable')}</div>
      )}
      {activeRun &&
        !readOnly &&
        post.status === 'reconciling' &&
        run?.id === post.runId &&
        run.settings?.goal?.automatic && (
          <ResolveGoal
            key={post.runId + ':' + post.version}
            post={post}
            disabled={disabled || busy || !online}
          />
        )}
      {!activeRun && (
        <div className="room-banner">
          {tr('chat.viewingPastRun', { round: report?.round ?? '—' })}{' '}
          <button className="link" onClick={() => navigate(tab)}>
            {tr('tasks.latestRun')}
          </button>
        </div>
      )}
      {selected.isError && (
        <div className="problem" role="alert">
          {explain(selected.error)}{' '}
          <button className="link" onClick={() => void selected.refetch()}>
            {tr('tasks.retryLoadingHistory')}
          </button>
        </div>
      )}
      <div
        className="task-content"
        id="task-content"
        role="tabpanel"
        aria-labelledby={'task-tab-' + tab}
        onClickCapture={activatePreview}
        onWheelCapture={activatePreview}
        onKeyDownCapture={
          activatePreview &&
          ((event) => {
            if (
              ['Enter', ' ', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(
                event.key,
              )
            )
              activatePreview();
          })
        }
      >
        <ReportReadContext.Provider value={allowRead}>
          <ChatFiles key={runId} runId={runId} root={project?.folder?.path}>
            {content}
          </ChatFiles>
        </ReportReadContext.Provider>
      </div>
      <Menu open={!!anchor} anchorEl={anchor} onClose={() => menu(null)}>
        <MenuItem sx={{ gap: 1 }} onClick={action(togglePin)}>
          {pinned ? <PinOff size={16} /> : <Pin size={16} />}
          {pinned ? tr('desk.unpinTask') : tr('desk.pinTask')}
        </MenuItem>
        <MenuItem
          sx={{ gap: 1 }}
          onClick={action(() => go({ project: post.projectId, panel: 'organization' }))}
        >
          <Users size={16} />
          {tr('tasks.projectTeam')}
        </MenuItem>
        {!isClosed(post.status) && (
          <MenuItem
            disabled={disabled || post.status === 'cancelling' || post.status === 'reconciling'}
            sx={{ gap: 1 }}
            onClick={action(() => setStop(post.runId))}
          >
            <Square size={15} />
            {tr('workflow.stopRun')}
          </MenuItem>
        )}
        <MenuItem
          disabled={disabled || !isClosed(post.status)}
          title={tr('tasks.deleteTask')}
          sx={{ gap: 1, color: 'var(--danger)' }}
          onClick={action(() => requestDelete(post))}
        >
          <Trash2 size={16} />
          {isClosed(post.status) ? tr('tasks.deleteTask') : tr('tasks.deleteTaskAfterRunEnds')}
        </MenuItem>
      </Menu>
    </section>
  );
}
