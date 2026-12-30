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
import { workflows, type PostDetail, type Run } from '../../../packages/contracts/index.ts';
import {
  graphFrame,
  graphSize,
  deliveryHistory,
  projectFlow,
  foldRepairs,
  repairGroups,
  routeName,
  taskTitle,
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
  const messages = task.messages.length ? '대화 ' + task.messages.length + '건' : '';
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
          aria-label={'자동 보완 ' + task.folded + '회 · 세 단계 펼치기'}
          aria-expanded={false}
          onClick={() => open(task.id)}
        >
          <span className="flow-role">자동 보완 {task.folded}회</span>
          <strong>계획 · 수정 · 재검토</strong>
          <span className="flow-task-foot">
            <Status task={task} state={task.state} />
            <small>펼치기</small>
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
          label,
          route,
          taskLabel(task),
          task.waitReason,
          messages,
          '작업 상세 보기',
        ]
          .filter(Boolean)
          .join(' · ')}
        title={title + ' · 작업 상세 보기'}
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
        <strong>{title}</strong>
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
        title="축소"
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
        title="100%로 보기"
        aria-label={'현재 ' + scale + '%, 100%로 보기'}
        onClick={() => {
          setFollow(false);
          void zoomTo(1);
        }}
      >
        {scale}%
      </button>
      <button
        title="확대"
        onClick={() => {
          setFollow(false);
          void zoomIn();
        }}
      >
        <Plus />
      </button>
      <button
        title="전체 맞춤"
        onClick={() => {
          setFollow(false);
          const { x, y, zoom } = graphFrame(w, h, lastColumn, rows);
          void setCenter(x, y, { zoom });
        }}
      >
        <Maximize />
      </button>
      <button
        aria-label="진행 따라가기"
        title="진행 따라가기"
        aria-pressed={follow}
        onClick={() => setFollow(!follow)}
      >
        <Focus />
        <span>진행 따라가기</span>
      </button>
    </div>
  );
}

function activity(view: Snapshot) {
  if (view.step) return view.step.title;
  const event = view.last!;
  if (event.activity) return event.activity.state;
  if (event.goalStep) return event.goalStep.reason;
  if (event.message) return event.message.kind === 'handoff' ? '작업 인계' : '업무 대화';
  if (event.kind === 'analysis.recorded') return '분석 결과 기록';
  if (event.report) return '보고 등록';
  if (event.commit) return '커밋 기록';
  if (event.kind === 'round.created') return '업무 지시 등록';
  const task = view.nodes.find((n) => n.id in (event.changes ?? {}));
  if (task) return task.title + ' · ' + taskLabel(task);
  return event.add?.[0]?.title ?? '활동 기록';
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
      aria-label="채널별 작업으로 이동"
      value=""
      onChange={(event) => open(event.target.value)}
    >
      <option value="" disabled>
        {groups.size > 1 ? '채널별 이동 · ' + groups.size : '작업으로 이동'}
      </option>
      {[...groups].map(([key, tasks]) => (
        <optgroup key={key} label={routeName(tasks[0]) || '업무 흐름'}>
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
      <div className="flow-stats flow-team-stats" role="status" aria-label="자동 협업 현황">
        <span>
          자동 배정 <b>{team.workers.length}명</b>
        </span>
        <span title="기술이사와 QA를 포함해 현재 작업 중인 직원">
          실행 중 <b>{team.running}명</b>
        </span>
        {!!team.queued && (
          <span title="PC의 여유 자원과 확인된 Codex 한도에 맞춰 순서대로 시작합니다.">
            실행 대기 <b>{team.queued}명</b>
          </span>
        )}
        {!!team.waiting && (
          <span>
            답변 대기 <b>{team.waiting}명</b>
          </span>
        )}
        {!!view.reworks && (
          <span>
            보완 <b>{view.reworks}회</b>
          </span>
        )}
        <span title="배정·질문·답변·검토를 포함해 시작한 호출과 전체 한도">
          Codex 호출{' '}
          <b>
            {view.turns} / {budget}회
          </b>
        </span>
        {fold && (
          <button type="button" className="flow-fold" aria-expanded={!folded} onClick={fold}>
            {folded ? '보완 단계 펼치기' : '보완 단계 접기'}
          </button>
        )}
        <TaskJump view={view} open={open} />
      </div>
      {(team.workers.length > 0 || team.check) && (
        <div className="flow-roster" role="group" aria-label="담당 직원과 통합 검사">
          {team.check && (
            <button data-state={team.check.state} onClick={() => open('I')}>
              통합 검사 · {taskLabel(team.check)}
            </button>
          )}
          {team.workers.map(({ role, name, task }) => (
            <button
              key={role}
              disabled={!task}
              data-state={task?.state}
              onClick={() => task && open(task.id)}
            >
              {name} · {task ? taskLabel(task) : view.report ? '미실행' : '시작 전'}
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
    for (const task of group) labels.set(task.id, '자동 보완 ' + (Number(id.slice(1)) - 1) + '회');
  }
  const stages: { title: string; tasks: TaskView[] }[] = [];
  for (const task of view.nodes) {
    const title =
      labels.get(task.id) ??
      (task.id === 'F'
        ? '최종 보고'
        : task.delivery
          ? '승인 및 GitHub'
          : task.id === 'S' || task.role === 'lead'
            ? '지시와 배정'
            : task.id === 'I' || task.role === 'qa'
              ? '통합 검사와 검토'
              : '담당자 협업');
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
                {title} · 작업 {tasks.length}개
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
  const delivery = useMemo(() => deliveryHistory(run, post, remote), [run, post, remote]);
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
  const view = useMemo(() => projectFlow(run, at, delivery), [run, at, delivery]);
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

  if (!view.last) return <button onClick={onBack}>업무로 돌아가기</button>;
  return (
    <section
      className="flow-root"
      aria-label="업무 흐름"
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
          <button title="업무로 돌아가기" onClick={onBack}>
            <ArrowLeft />
          </button>
        )}
        <div className="flow-heading-title">
          <small>
            {cursor && (
              <span className="flow-history">
                {playing ? '기록 재생 중' : '기록 보기'} · {at}/{end}
              </span>
            )}
            {run.settings && workflows[run.settings.workflow] + ' · '}
            {run.round}차 업무 흐름 · {executionLabel(!!run.settings?.live, run.mode)}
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
              그래프
            </>
          ) : (
            <>
              <ListOrdered />
              순서 보기
            </>
          )}
        </button>
      </div>
      <div className="flow-workspace" ref={workspace}>
        <div className="flow-stage">
          {view.team && run.settings?.live ? (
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
                작업 <b>{Math.max(0, view.nodes.length - 2)}</b>
              </span>
              <span>
                {run.settings?.live ? '배정' : '실행'}{' '}
                <b>
                  {view.turns}
                  {run.settings?.live ? ' / ' + run.settings.live.turns : ''}턴
                </b>
              </span>
              <span>
                보완 <b>{view.reworks}회</b>
              </span>
              {active.length > 0 && (
                <span>
                  진행 중 <b>{active.length}명</b>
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
      <div className="flow-timeline" aria-label="활동 이력">
        <div className="flow-play">
          <button title="이전 활동" disabled={at <= 1} onClick={() => seek(at - 1)}>
            <ChevronLeft />
          </button>
          <button
            title={playing ? '재생 일시정지' : '기록 재생'}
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
          <button title="다음 활동" disabled={at >= end} onClick={() => seek(at + 1)}>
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
            aria-label="활동 시점"
            aria-valuetext={`${end}개 중 ${at}번째 · ${clock(view.step?.time ?? view.last.createdAt)} · ${activity(view)}`}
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
          {length > end && <span>새 활동 {length - end}건</span>}
          {cursor ? '현재로' : view.report && !target ? '마지막 기록' : '실시간'}
        </button>
      </div>
    </section>
  );
}
