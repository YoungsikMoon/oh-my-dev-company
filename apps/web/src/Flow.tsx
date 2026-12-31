import { activityLabel } from './activityLabel.ts';
import { counter, t as tr, locale } from './i18n.ts';
import { executionLabel } from './execution';
import { indexGraph } from './graphIndex';
import { useCallback, useMemo, useEffect, useRef, useState } from 'react';
import {
  Background,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useReactFlow,
  useStore,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Focus,
  ListOrdered,
  Maximize,
  MessageSquare,
  Minus,
  Network,
  Pause,
  Play,
  Plus,
} from 'lucide-react';
import { clock, person, taskLabel, Status } from './FlowIdentity';
import { FlowDetail } from './FlowDetail';
import { useGitHubRun } from './GitHubRun';
import { workflows } from './channelPresets.ts';
import { type PostDetail, type Run } from '../../../packages/contracts/index.ts';
import {
  graphFrame,
  graphSize,
  deliveryHistory,
  projectFlow,
  foldRepairs,
  repairGroups,
  routeName,
  taskTitle,
  taskProgress,
  timelineLength,
  type Snapshot,
  type TaskView,
} from './graphLayout';
import '@xyflow/react/dist/style.css';
import './flow.css';
import './flowDetail.css';

type Props = {
  run: Run;
  post?: PostDetail;
  onReview?: () => void;
  onBack: () => void;
  embedded?: boolean;
};
const { width, height, columnStep, rowStep } = graphSize;
type CardNode = Node<
  { task: TaskView; chosen: boolean; showRoute: boolean; open: (id: string) => void },
  'task'
>;

function TaskCard({ data }: NodeProps<CardNode>) {
  const { task, open, chosen } = data;
  const { getViewport, setCenter, getNode } = useReactFlow();
  const paneWidth = useStore((state) => state.width);
  const paneHeight = useStore((state) => state.height);
  function focusTask() {
    const node = getNode(task.id);
    if (!node) return;
    const { x, y, zoom } = getViewport();
    const left = node.position.x * zoom + x;
    const top = node.position.y * zoom + y;
    if (
      left < 8 ||
      left + width * zoom > paneWidth - 8 ||
      top < 8 ||
      top + height * zoom > paneHeight - 64
    ) {
      void setCenter(node.position.x + width / 2, node.position.y + height / 2 + 32 / zoom, {
        zoom,
      });
    }
  }
  const [role, name, Icon] = person(task);
  const label = task.member
    ? role + ' · ' + name
    : task.delivery && task.role === 'system'
      ? name
      : role;
  const route = routeName(task);
  const title = taskTitle(task);
  const progress = taskProgress(task);
  const messages = task.messages.length
    ? tr('workflow.chat') + task.messages.length + counter('entries')
    : '';
  if (task.folded)
    return (
      <>
        <Handle type="target" position={Position.Left} />
        <button
          type="button"
          className="nopan flow-task"
          onFocus={(e) => {
            if (e.target.matches(':focus-visible')) focusTask();
          }}
          aria-label={tr('workflow.showRevisions', { round: task.folded })}
          aria-expanded={false}
          onClick={() => open(task.id)}
        >
          <span className="flow-role">
            {tr('workflow.autoRevision2')} {task.folded}
            {counter('times')}
          </span>
          <strong>{tr('workflow.planEditReview')}</strong>
          <span className="flow-task-foot">
            <Status task={task} state={task.state} />
            <small>{tr('workflow.expand')}</small>
          </span>
        </button>
        <Handle type="source" position={Position.Right} />
      </>
    );
  return (
    <>
      {task.id !== 'S' && <Handle type="target" position={Position.Left} />}
      <button
        type="button"
        className={'nopan flow-task flow-role-' + task.role}
        onFocus={(event) => {
          if (event.target.matches(':focus-visible')) focusTask();
        }}
        data-state={task.state}
        aria-pressed={chosen}
        aria-label={[
          title,
          progress,
          label,
          route,
          taskLabel(task),
          task.waitReason,
          messages,
          tr('workflow.viewStepDetails'),
        ]
          .filter(Boolean)
          .join(' · ')}
        title={title + tr('workflow.viewStepDetails2')}
        onClick={() => open(task.id)}
      >
        <span className="flow-role">
          <Icon size={16} />
          <span className="flow-person" title={label}>
            {label}
          </span>
        </span>
        {data.showRoute && route && (
          <span className="flow-route" title={route}>
            {route}
          </span>
        )}
        <strong>{progress || title}</strong>
        <span className="flow-task-foot" title={task.waitReason}>
          <Status state={task.state} task={task} />
          {task.waitReason && <small>{task.waitReason}</small>}
          {messages && (
            <span className="flow-bubble" title={messages}>
              <MessageSquare size={13} />
              {task.messages.length}
            </span>
          )}
          <ChevronRight className="flow-open" size={15} aria-hidden="true" />
        </span>
      </button>
      {task.id !== 'F' && <Handle type="source" position={Position.Right} />}
      {task.id !== 'S' && task.id !== 'F' && (
        <>
          <Handle type="target" id="above" position={Position.Top} />
          <Handle type="source" id="below" position={Position.Bottom} />
        </>
      )}
    </>
  );
}

const nodeTypes = { task: TaskCard };

function plot(view: Snapshot, chosen: TaskView | undefined, open: (id: string) => void) {
  const { heights, byId, pair: orderedPair } = indexGraph(view.nodes);
  const nodes: CardNode[] = view.nodes.map((task) => {
    const count = heights.get(task.column)!;
    return {
      id: task.id,
      type: 'task',
      data: { task, chosen: task === chosen, showRoute: !view.commonRoute, open },
      position: { x: columnStep * task.column, y: rowStep * (task.row - (count - 1) / 2) },
      width,
      height,
    };
  });
  const edges: Edge[] = view.edges.map(({ source, target, temporary, transfer }) => {
    const state = byId.get(target)?.state;
    const active = state === 'running';
    const color = active
      ? 'var(--accent)'
      : transfer
        ? 'var(--flow-dialogue)'
        : state === 'passed'
          ? 'var(--flow-passed)'
          : 'var(--flow-edge)';
    return {
      id: source + '-' + target,
      source,
      target,
      animated: active,
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
      style: {
        stroke: color,
        strokeWidth: transfer ? 2.7 : 2,
        strokeDasharray: temporary ? '5 5' : undefined,
      },
    };
  });
  if (!chosen?.messages.length) return { nodes, edges };
  const direct = new Map(edges.map((edge) => [JSON.stringify([edge.source, edge.target]), edge]));
  const links = new Set(edges.map((e) => e.id));
  for (const { from, to } of chosen.messages) {
    const handoff = direct.get(JSON.stringify([from, to]));
    if (handoff) {
      handoff.style = { stroke: 'var(--flow-dialogue)', strokeWidth: 3 };
      continue;
    }
    const pair = orderedPair(from, to);
    if (!pair) continue;
    const id = 'chat-' + pair.map((task) => task.id).join('-');
    if (!links.has(id)) {
      links.add(id);
      edges.push({
        id,
        source: pair[0].id,
        target: pair[1].id,
        type: 'straight',
        sourceHandle: 'below',
        targetHandle: 'above',
        style: { stroke: 'var(--flow-dialogue)', strokeWidth: 2 },
      });
    }
  }
  return { nodes, edges };
}

function Controls({
  follow,
  setFollow,
  target,
  firstActive,
  lastColumn,
  rows,
  selectedRow,
}: {
  follow: boolean;
  setFollow: (value: boolean) => void;
  target: number | undefined;
  firstActive: number | undefined;
  lastColumn: number;
  rows: number;
  selectedRow?: number;
}) {
  const { zoomIn, zoomOut, zoomTo, getViewport, setCenter, viewportInitialized } = useReactFlow();
  const w = useStore((store) => store.width);
  const h = useStore((store) => store.height);
  const scale = useStore((store) => Math.round(store.transform[2] * 100));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!w || !h || !viewportInitialized) return;
    if (follow || target !== undefined || !ready) {
      const focus =
        target === undefined
          ? undefined
          : {
              first: firstActive ?? target,
              last: target,
              ...(selectedRow !== undefined && {
                selected: { row: selectedRow, zoom: Math.max(0.85, getViewport().zoom) },
              }),
            };
      const { x, y, zoom } = graphFrame(w, h, lastColumn, rows, focus);
      void setCenter(x, y, { zoom });
    }
    if (!ready) setReady(true);
  }, [
    ready,
    w,
    h,
    viewportInitialized,
    getViewport,
    setCenter,
    follow,
    target,
    firstActive,
    lastColumn,
    rows,
    selectedRow,
  ]);

  return (
    <div className="flow-controls">
      <button
        title={tr('workflow.zoomOut')}
        onClick={() => {
          setFollow(false);
          void zoomOut();
        }}
      >
        <Minus />
      </button>
      <button
        type="button"
        className="flow-zoom"
        title={tr('workflow.resetTo100')}
        aria-label={tr('workflow.currently') + scale + tr('workflow.resetTo1002')}
        onClick={() => {
          setFollow(false);
          void zoomTo(1);
        }}
      >
        {scale}%
      </button>
      <button
        title={tr('workflow.zoomIn')}
        onClick={() => {
          setFollow(false);
          void zoomIn();
        }}
      >
        <Plus />
      </button>
      <button
        title={tr('workflow.fitToView')}
        onClick={() => {
          setFollow(false);
          const { x, y, zoom } = graphFrame(w, h, lastColumn, rows);
          void setCenter(x, y, { zoom });
        }}
      >
        <Maximize />
      </button>
      <button
        aria-label={tr('workflow.followProgress')}
        title={tr('workflow.followProgress')}
        aria-pressed={follow}
        onClick={() => setFollow(!follow)}
      >
        <Focus />
        <span>{tr('workflow.followProgress')}</span>
      </button>
    </div>
  );
}

function activity(view: Snapshot) {
  if (view.step) return activityLabel(view.step.title);
  const event = view.last!;
  if (event.activity) {
    const task = view.nodes.find((n) => n.id === event.activity?.node);
    const message = task && taskProgress(task);
    if (
      message &&
      ['호출 중', '호출 완료', '전송 확인', '지침 전달', '누적 사용량', '사용량 확인'].includes(
        event.activity.state,
      )
    )
      return message;
    return activityLabel(event.activity.state);
  }
  if (event.goalStep) return event.goalStep.reason;
  if (event.message)
    return event.message.kind === 'handoff' ? tr('workflow.handoff') : tr('chat.taskChat');
  if (event.kind === 'analysis.recorded') return tr('workflow.analysisRecorded');
  if (event.report) return tr('workflow.reportPosted');
  if (event.commit) return tr('workflow.commitRecorded');
  if (event.kind === 'round.created') return tr('workflow.taskCreated');
  const task = view.nodes.find((n) => n.id in (event.changes ?? {}));
  if (task) return taskTitle(task) + ' · ' + taskLabel(task);
  return event.add?.[0]?.title ? activityLabel(event.add[0].title) : tr('workflow.activity');
}

function TaskJump({ view, open }: { view: Snapshot; open: (id: string) => void }) {
  const groups = new Map<string, TaskView[]>();
  for (const task of view.nodes) {
    const key = task.route?.boardId ?? '';
    const tasks = groups.get(key) ?? [];
    tasks.push(task);
    groups.set(key, tasks);
  }
  if (groups.size === 1 && view.nodes.length < 9) return null;
  return (
    <select
      className="flow-jump"
      aria-label={tr('workflow.goToStepsByChannel')}
      value=""
      onChange={(event) => open(event.target.value)}
    >
      <option value="" disabled>
        {groups.size > 1 ? tr('workflow.byChannel') + groups.size : tr('workflow.goToStep')}
      </option>
      {[...groups].map(([key, tasks]) => (
        <optgroup key={key} label={routeName(tasks[0]) || tr('workflow.workflow')}>
          {tasks.map((task) => (
            <option key={task.id} value={task.id}>
              {taskTitle(task)} · {task.member?.name ?? person(task)[0]} · {taskLabel(task)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function TeamProgress({
  view,
  budget,
  open,
  fold,
  folded,
}: {
  view: Snapshot;
  budget: number;
  open: (id: string) => void;
  fold?: () => void;
  folded: boolean;
}) {
  const team = view.team!;
  return (
    <>
      <div
        className="flow-stats flow-team-stats"
        role="status"
        aria-label={tr('workflow.teamActivity')}
      >
        <span>
          {tr('workflow.autoAssigned')}{' '}
          <b>
            {team.workers.length}
            {counter('people')}
          </b>
        </span>
        <span title={tr('workflow.activeTeamMembersIncludingTheAiDirectorAnd')}>
          {tr('workflow.running')}{' '}
          <b>
            {team.running}
            {counter('people')}
          </b>
        </span>
        {!!team.queued && (
          <span title={tr('workflow.runsStartInOrderBasedOnAvailableResources')}>
            {tr('workflow.queued')}{' '}
            <b>
              {team.queued}
              {counter('people')}
            </b>
          </span>
        )}
        {!!team.waiting && (
          <span>
            {tr('workflow.awaitingReply')}{' '}
            <b>
              {team.waiting}
              {counter('people')}
            </b>
          </span>
        )}
        {!!view.reworks && (
          <span>
            {tr('workflow.revise')}{' '}
            <b>
              {view.reworks}
              {counter('times')}
            </b>
          </span>
        )}
        <span title={tr('workflow.callsStartedForAssignmentsQuestionsAnswersAndReviews')}>
          {tr('workflow.codexCalls')}{' '}
          <b>
            {view.turns} / {budget}
            {counter('times')}
          </b>
        </span>
        {fold && (
          <button type="button" className="flow-fold" aria-expanded={!folded} onClick={fold}>
            {folded ? tr('workflow.expandRevisions') : tr('workflow.collapseRevisions')}
          </button>
        )}
        <TaskJump view={view} open={open} />
      </div>
      {(team.workers.length > 0 || team.check) && (
        <div
          className="flow-roster"
          role="group"
          aria-label={tr('workflow.assigneesAndIntegrationChecks')}
        >
          {team.check && (
            <button data-state={team.check.state} onClick={() => open('I')}>
              {tr('workflow.integrationChecks')} {taskLabel(team.check)}
            </button>
          )}
          {team.workers.map(({ role, name, task }) => (
            <button
              key={role}
              disabled={!task}
              data-state={task?.state}
              onClick={() => task && open(task.id)}
            >
              {name} ·{' '}
              {task
                ? taskLabel(task)
                : view.report
                  ? tr('workflow.notRun')
                  : tr('workflow.notStarted')}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function StepList({
  view,
  chosen,
  open,
}: {
  view: Snapshot;
  chosen?: TaskView;
  open: (id: string) => void;
}) {
  const repairs = repairGroups(view.nodes);
  function line(task: TaskView) {
    return (
      <li key={task.id}>
        <button aria-pressed={task === chosen} onClick={() => open(task.id)}>
          <span>
            {person(task)[0]}
            {task.member && ' · ' + task.member.name}
          </span>
          <strong>
            {task.route && !view.commonRoute && (
              <small className="flow-route">{routeName(task)}</small>
            )}
            {taskTitle(task)}
            {taskProgress(task) && <small>{taskProgress(task)}</small>}
            {task.waitReason && <small>{task.waitReason}</small>}
          </strong>
          <Status state={task.state} task={task} />
        </button>
      </li>
    );
  }
  if (view.nodes.length < 9 && !repairs.size)
    return <ol className="flow-list">{view.nodes.map(line)}</ol>;
  const labels = new Map<string, string>();
  for (const [id, group] of repairs) {
    for (const task of group)
      labels.set(task.id, tr('workflow.revisionNumber', { round: Number(id.slice(1)) - 1 }));
  }
  const stages: { title: string; tasks: TaskView[] }[] = [];
  for (const task of view.nodes) {
    const title =
      labels.get(task.id) ??
      (task.id === 'F'
        ? tr('chat.finalReport')
        : task.delivery
          ? tr('workflow.approvalGithub')
          : task.id === 'S' || task.role === 'lead'
            ? tr('workflow.briefAndAssignments')
            : task.id === 'I' || task.role === 'qa'
              ? tr('workflow.integrationAndReview')
              : tr('workflow.teamwork'));
    if (title !== stages.at(-1)?.title) stages.push({ title, tasks: [] });
    stages.at(-1)!.tasks.push(task);
  }
  return (
    <ol className="flow-list">
      {stages.map(({ title, tasks }) =>
        tasks.length === 1 ? (
          line(tasks[0])
        ) : (
          <li key={'stage-' + tasks[0].id}>
            <details
              open={tasks.some(
                (t) =>
                  t === chosen ||
                  ['running', 'queued', 'waiting', 'failed', 'changes_requested'].includes(t.state),
              )}
            >
              <summary>
                {title} {tr('workflow.step')} {tasks.length}
                {counter('items')}
              </summary>
              <ol>{tasks.map(line)}</ol>
            </details>
          </li>
        ),
      )}
    </ol>
  );
}

export default function Flow(props: Props) {
  return <RunFlow key={props.run.id} {...props} />;
}

function RunFlow({ run, post, onReview, onBack, embedded }: Props) {
  const remote = useGitHubRun(
    run.settings?.live && run.mode === 'development' && run.status === 'succeeded'
      ? run.id
      : undefined,
  );
  const delivery = useMemo(() => deliveryHistory(run, post, remote), [run, post, remote, locale()]);
  const length = timelineLength(run, delivery);
  const [initial] = useState(() => {
    const params = new URLSearchParams(location.search);
    const seq = Number(params.get('at'));
    const cursor = Number.isSafeInteger(seq) && seq > 0 ? { at: seq, end: length } : undefined;
    const selected = params.get('node') ?? undefined;
    return { cursor, selected };
  });
  const [selected, select] = useState(initial.selected);
  const workspace = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const [list, setList] = useState(false);
  const [folded, setFolded] = useState(false);
  const [follow, setFollow] = useState(!initial.selected);
  const [cursor, setCursor] = useState(initial.cursor);
  const [playing, setPlaying] = useState(false);
  const end = cursor && cursor.end >= cursor.at ? Math.min(length, cursor.end) : length;
  const at = cursor && cursor.at <= end ? cursor.at : end;
  const view = useMemo(() => projectFlow(run, at, delivery), [run, at, delivery, locale()]);
  const compact = useMemo(() => foldRepairs(view), [view]);
  const canvas = folded && !list ? compact : view;
  const chosen = view.nodes.find((n) => n.id === selected);
  useEffect(() => {
    if (location.pathname !== (embedded ? '/board' : '/runs/' + run.id)) return;
    const params = new URLSearchParams(embedded ? location.search : '');
    if (embedded && (params.get('tab') !== 'flow' || params.get('post') !== run.postId)) return;
    // Keep playback local to this history entry, without re-mounting the graph on every tick.
    params.delete('node');
    params.delete('at');
    if (chosen || (!delivery && selected?.startsWith('github-'))) params.set('node', selected!);
    if (cursor) params.set('at', String(cursor.at));
    history.replaceState(history.state, '', location.pathname + (params.size ? '?' + params : ''));
  }, [embedded, run.id, run.postId, chosen?.id, cursor, remote, selected]);
  useEffect(() => {
    if (!chosen) setWide(false);
  }, [chosen?.id]);
  const latest = canvas.nodes.at(-1);
  const siblings = chosen ? view.nodes.filter((n) => n.column === chosen.column).length : 0;
  const active = canvas.nodes.filter((n) => n.state === 'running');
  const target =
    view.report && !['waiting', 'approval', 'running', 'reconciling'].includes(view.status ?? '')
      ? undefined
      : (active.at(-1) ?? canvas.nodes.at(-2));
  const rows = Math.max(1, ...view.nodes.map((n) => n.row + 1));
  const open = useCallback((id: string) => {
    setFolded(false);
    setPlaying(false);
    setFollow(false);
    select(id);
    if (document.activeElement?.matches(':focus-visible')) {
      requestAnimationFrame(() =>
        workspace.current
          ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
          ?.focus({ preventScroll: true }),
      );
    }
  }, []);
  const chart = useMemo(
    () =>
      list
        ? undefined
        : plot(canvas, chosen, (id) => {
            if (folded && canvas.nodes.find((n) => n.id === id)?.folded) {
              setFolded(false);
              setFollow(true);
              return;
            }
            open(id);
          }),
    [list, canvas, chosen, open, folded],
  );
  function closeDetail() {
    const trigger = workspace.current?.querySelector<HTMLButtonElement>(
      '.flow-task[aria-pressed="true"], .flow-list button[aria-pressed="true"]',
    );
    select(undefined);
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
  }
  function seek(next: number, play = false) {
    if (!chosen || !projectFlow(run, next, delivery).nodes.some((n) => n.id === chosen.id)) {
      select(undefined);
      setFollow(true);
    }
    setCursor({ at: next, end });
    setPlaying(play && next < end);
  }
  useEffect(() => {
    if (!playing || !cursor) return;
    const timer = window.setTimeout(() => {
      const next = cursor.at + 1;
      setCursor({ ...cursor, at: next });
      if (next >= cursor.end) setPlaying(false);
    }, 1050);
    return () => window.clearTimeout(timer);
  }, [cursor, playing]);

  if (!view.last) return <button onClick={onBack}>{tr('workflow.backToTask')}</button>;
  return (
    <section
      className="flow-root"
      aria-label={tr('workflow.workflow')}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && chosen && !event.defaultPrevented) {
          // The enclosing workspace handles Escape to exit full screen.
          event.preventDefault();
          closeDetail();
        }
      }}
    >
      <div className="flow-heading">
        {!embedded && (
          <button title={tr('workflow.backToTask')} onClick={onBack}>
            <ArrowLeft />
          </button>
        )}
        <div className="flow-heading-title">
          <small>
            {cursor && (
              <span className="flow-history">
                {playing ? tr('workflow.playingHistory') : tr('workflow.viewHistory')} · {at}/{end}
              </span>
            )}
            {run.settings && workflows[run.settings.workflow] + ' · '}
            {tr('workflow.runHeading', { round: run.round })}{' '}
            {executionLabel(!!run.settings?.live, run.mode, run.settings?.external)}
          </small>
          {view.commonRoute && (
            <span className="flow-context" title={view.commonRoute}>
              {view.commonRoute}
            </span>
          )}
          {!embedded && <h1 title={run.title}>{run.title}</h1>}
        </div>
        <Status state={view.status ?? view.last.status} />
        <button className="flow-toggle" onClick={() => setList(!list)}>
          {list ? (
            <>
              <Network />
              {tr('workflow.graph')}
            </>
          ) : (
            <>
              <ListOrdered />
              {tr('workflow.timeline')}
            </>
          )}
        </button>
      </div>
      <div className="flow-workspace" ref={workspace}>
        <div className="flow-stage">
          {run.settings?.external ? (
            <div className="flow-stats">
              <span>{tr('tasks.externalNotRun')}</span>
            </div>
          ) : view.team && run.settings?.live ? (
            <TeamProgress
              view={view}
              budget={run.settings.live.turns}
              open={open}
              folded={folded}
              fold={
                !list && compact !== view
                  ? () => {
                      select(undefined);
                      setFollow(true);
                      setFolded(!folded);
                    }
                  : undefined
              }
            />
          ) : (
            <div className="flow-stats">
              <span>
                {tr('workflow.nodeCount')} <b>{Math.max(0, view.nodes.length - 2)}</b>
              </span>
              <span>
                {run.settings?.live ? tr('workflow.assigned') : tr('workflow.turnCount')}{' '}
                <b>
                  {view.turns}
                  {run.settings?.live ? ' / ' + run.settings.live.turns : ''}
                  {counter('turns')}
                </b>
              </span>
              <span>
                {tr('workflow.revise')}{' '}
                <b>
                  {view.reworks}
                  {counter('times')}
                </b>
              </span>
              {active.length > 0 && (
                <span>
                  {tr('projects.inProgress2')}{' '}
                  <b>
                    {active.length}
                    {counter('people')}
                  </b>
                </span>
              )}
              <TaskJump view={view} open={open} />
            </div>
          )}
          {list ? (
            <StepList view={view} chosen={chosen} open={open} />
          ) : (
            <div className="flow-canvas">
              <ReactFlow<CardNode>
                {...chart}
                nodeTypes={nodeTypes}
                nodesDraggable={false}
                nodesConnectable={false}
                elementsSelectable={false}
                nodesFocusable={false}
                edgesFocusable={false}
                minZoom={graphSize.minZoom}
                maxZoom={1.8}
                zoomOnScroll={false}
                preventScrolling={false}
                zoomOnDoubleClick={false}
                onMoveStart={(event) => {
                  if (event) setFollow(false);
                }}
              >
                <Background color="var(--border)" gap={20} size={1.15} />
                <Controls
                  follow={follow}
                  setFollow={setFollow}
                  target={follow ? target?.column : chosen?.column}
                  firstActive={follow ? active[0]?.column : undefined}
                  lastColumn={latest?.column ?? 0}
                  rows={rows}
                  selectedRow={!follow && chosen ? chosen.row - (siblings - 1) / 2 : undefined}
                />
              </ReactFlow>
            </div>
          )}
        </div>
        {chosen && (
          <FlowDetail
            wide={wide}
            toggleWidth={() => setWide(!wide)}
            key={chosen.id}
            run={run}
            view={view}
            task={chosen}
            onReview={!cursor ? onReview : undefined}
            open={open}
            close={closeDetail}
          />
        )}
      </div>
      <div className="flow-timeline" aria-label={tr('workflow.activityHistory')}>
        <div className="flow-play">
          <button
            title={tr('workflow.previousEvent')}
            disabled={at <= 1}
            onClick={() => seek(at - 1)}
          >
            <ChevronLeft />
          </button>
          <button
            title={playing ? tr('workflow.pausePlayback') : tr('workflow.playHistory')}
            disabled={end <= 1}
            onClick={() => {
              if (playing) setPlaying(false);
              else {
                select(undefined);
                setFollow(true);
                seek(at === end ? 1 : at, true);
              }
            }}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <button
            title={tr('workflow.nextEvent')}
            disabled={at >= end}
            onClick={() => seek(at + 1)}
          >
            <ChevronRight />
          </button>
        </div>
        <div className="flow-range">
          <label htmlFor="flow-seek">
            <b>
              {at} / {end}
            </b>
            <time>{clock(view.step?.time ?? view.last.createdAt)}</time>
            <span>{activity(view)}</span>
          </label>
          <input
            id="flow-seek"
            type="range"
            min={1}
            max={end}
            value={at}
            aria-label={tr('workflow.activityTime')}
            aria-valuetext={tr('workflow.of', {
              v1: end,
              v2: at,
              v3: clock(view.step?.time ?? view.last.createdAt),
              v4: activity(view),
            })}
            onChange={(event) => seek(event.target.valueAsNumber)}
          />
        </div>
        <button
          className="flow-current"
          aria-live="polite"
          disabled={!cursor}
          onClick={() => {
            setPlaying(false);
            setCursor(undefined);
            setFollow(true);
          }}
        >
          {length > end && (
            <span>
              {tr('workflow.newEvents')} {length - end}
              {counter('entries')}
            </span>
          )}
          {cursor
            ? tr('workflow.goLive')
            : view.report && !target
              ? tr('workflow.lastEvent')
              : tr('workflow.live')}
        </button>
      </div>
    </section>
  );
}
