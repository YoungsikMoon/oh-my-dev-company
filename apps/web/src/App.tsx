import { productName } from '../../../packages/contracts/product.ts';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useMediaQuery, Dialog, DialogContent, DialogTitle, Snackbar } from '@mui/material';
import {
  ArrowLeft,
  PanelLeft,
  Box,
  Menu as MenuIcon,
  MessagesSquare,
  Sun,
  Moon,
} from 'lucide-react';
import {
  api,
  client,
  execute,
  explain,
  forgetProject,
  resetProjectQueries,
  refresh,
  restorePending,
  storedPending,
  useConnection,
  type Pending,
} from './api';
import type {
  Delivery,
  PostDetail,
  Project,
  Run,
  ListResult,
  Managed,
} from '../../../packages/contracts/index.ts';

import { acceptsCommand } from './execution';
import { type Draft, type Composer } from './Conversation';

const Flow = lazy(() => import('./Flow'));
const GlobalSettings = lazy(() => import('./GlobalSettings'));

import Management, { managementSection, type SettingsTab } from './Management';
import { ArchiveDialog, DeleteProjectDialog, projectPath } from './ManagementForms';
import { Navigation, management, useView, type View } from './Navigation';
import { activeBoards, byDomain } from './domainView';
import { LocationPath } from './LocationPath';
import { NewTask } from './NewTask';
import { taskTargets } from './newTaskForm';
import { newDiscussion } from './taskPlanning';
import {
  clearSubmitted,
  pendingTaskLabel,
  taskContext,
  writeDraft,
  type TaskDrafts,
} from './taskDrafts';
import { DeskLayout, showsInbox, useLayout } from './DeskLayout';
import { Inbox, PinnedTasks, useMarks } from './Inbox';
import { TaskRoom } from './TaskRoom';
import { DeleteTaskDialog } from './DeleteTaskDialog';
import { deletionRequest, matchesDeletion, forgetTask, type TaskDeleted } from './taskDeletion';
import { forgetChatPosition } from './useChatScroll';
import { Welcome } from './AiStart';
import { analysisExample, type AiDrafts, type AiPage } from './aiWorkspace';
import { decisionTarget, labels, reviewState, withPinned } from './inboxModel';
import { useLegacyCompletion } from './legacyCompletion';
import { OfficeSearch, WorkspaceActions, WorkspaceFooter } from './WorkspaceTools';
import { UpdateContext, useUpdates, VersionButton } from './Updates';

function Problem({ retry, error }: { retry: () => unknown; error: unknown }) {
  return (
    <div className="problem" role="alert">
      {explain(error)}{' '}
      <button className="link" onClick={() => retry()}>
        다시 시도
      </button>
    </div>
  );
}
function QueryRun({ id, back }: { id: string; back: (postId?: string) => void }) {
  const run = useQuery({
    queryKey: ['run', id],
    queryFn: ({ signal }) => api<Run>('/runs/' + encodeURIComponent(id), { signal }),
    refetchOnMount: 'always',
  });
  const postId = run.data?.postId;
  const post = useQuery({
    queryKey: ['post', postId, 'flow'],
    enabled:
      !!postId &&
      !!run.data?.settings?.live &&
      run.data.mode === 'development' &&
      run.data.status === 'succeeded',
    queryFn: ({ signal }) => api<PostDetail>('/posts/' + encodeURIComponent(postId!), { signal }),
  });
  if (run.isError && !run.data)
    return (
      <>
        <button className="plain" onClick={() => back()}>
          <ArrowLeft size={16} />
          업무 목록
        </button>
        <Problem error={run.error} retry={run.refetch} />
      </>
    );
  if (!run.data) return <p className="wait">업무 흐름을 불러오고 있습니다.</p>;
  return (
    <Suspense fallback={<p className="wait">업무 흐름을 준비하고 있습니다.</p>}>
      {run.isError && <Problem error={run.error} retry={run.refetch} />}
      <Flow run={run.data} post={post.data} onBack={() => back(run.data.postId)} />
    </Suspense>
  );
}

const limit = 30;
export default function App({ dark, toggleTheme }: { dark: boolean; toggleTheme: () => void }) {
  // Both the live notice and a slow HTTP response must use the current selection.
  const deletedPost = useRef(onTaskDeleted);
  useLayoutEffect(() => {
    deletedPost.current = onTaskDeleted;
  });
  const conn = useConnection(deletedPost);
  const online = conn.state === 'connected';
  const updates = useUpdates(conn.updates, online, conn.execution);
  const { view, go: route, run, back } = useView();
  const desk = useLayout();
  const { menu } = desk;
  const [finding, find] = useState(false);
  const [notice, notify] = useState('');
  const pins = useMarks('pins', notify);
  useLegacyCompletion(online && conn.execution === 'codex', notify);
  const project = view.project || '',
    board = view.board || '',
    domain = board ? '' : view.domain || '',
    filter = view.status || 'all',
    q = view.q || '',
    open = view.post || '';
  const offset = ((view.page || 1) - 1) * limit;
  const narrowHeader = useMediaQuery('(max-width:610px)');
  const connectionLabel = online
    ? '실시간 연결'
    : conn.state === 'starting'
      ? '연결 중'
      : '연결 끊김';
  const [search, setSearch] = useState(q);
  const editedSearch = useRef(false);
  // A list preview is useful on desktop but is not a deliberate read. Keep
  // this distinction through refresh and Back without changing shared URLs.
  const [preview, setPreview] = useState<string | undefined>(() => history.state?.officePreview);
  useEffect(() => {
    const restore = () => setPreview(history.state?.officePreview);
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  function previewTask(id?: string) {
    if (history.state?.officePreview !== id) {
      const state = { ...history.state };
      if (id) state.officePreview = id;
      else delete state.officePreview;
      history.replaceState(state, '');
    }
    setPreview(id);
  }
  function go(next: View, replace = false, automatic = false) {
    editedSearch.current = false;
    setSearch(next.q ?? '');
    menu(false);
    find(false);
    if (next.post !== view.post || next.panel) desk.focus(false);
    if (!next.post && !next.panel) desk.change({ inboxHidden: false });
    route(next, replace);
    previewTask(automatic ? next.post : undefined);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector('[role=dialog],[role=menu]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !run) {
        e.preventDefault();
        menu(false);
        find(true);
      } else if (e.key === 'Escape' && desk.full) desk.focus(false);
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [desk.full, run]);
  useEffect(() => {
    desk.focus(false);
  }, [view.post, view.panel, run]);
  const [globalOpen, setGlobalOpen] = useState<'connection' | 'about'>();
  const aiDrafts = useRef<AiDrafts>(new Map());
  const [adding, setAdding] = useState(false);
  const [archiving, requestArchive] = useState<Project | null>(null);
  const [deleting, requestDelete] = useState<Project | null>(null);
  const [deletingTask, askDeleteTask] = useState<{ post: PostDetail; error?: string }>();
  const [writing, setWriting] = useState<string>();
  const [forms, setForms] = useState<TaskDrafts>({});
  const form = writing ? forms[writing]?.form : undefined;
  const [stop, setStop] = useState('');
  const [targets, setTargets] = useState<Record<string, Composer | undefined>>({});
  const [drafts, setDrafts] = useState<Record<string, Draft & { sentAs?: string }>>({});

  const [pending, setPending] = useState(storedPending);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState('');
  const sending = useRef(false);

  useEffect(() => {
    if (!online || busy || sending.current) return;
    try {
      const restored = restorePending(conn.execution);
      if (pending?.key === restored?.key) return;
      if (pending && !restored)
        notify('이전 모의 요청은 테스트 모드에서 확인할 수 있습니다. Codex로 전송하지 않았습니다.');
      setPending(restored);
    } catch {
      notify('보류 요청을 분리하지 못했습니다. 이 창의 저장 공간을 확인해 주세요.');
    }
  }, [online, conn.execution, busy, pending]);

  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: ({ signal }) => api<Project[]>('/projects', { signal }),
    enabled: conn.ready,
  });
  // A tab that was offline during deletion can only learn about it on refetch.
  const previousProjects = useRef<Project[]>([]);
  useEffect(() => {
    if (!projects.data) return;
    const currentIds = new Set(projects.data.map((p) => p.id));
    for (const previous of previousProjects.current) {
      if (!currentIds.has(previous.id)) {
        aiDrafts.current.delete(previous.id);
        resetProjectQueries(previous.id);
      }
    }
    previousProjects.current = projects.data;
  }, [projects.data]);
  const choices = projects.data ?? [];

  const archiveTarget = archiving && choices.find((p) => p.id === archiving.id);
  const deleteTarget = deleting && choices.find((p) => p.id === deleting.id);
  const current = choices.find((p) => p.id === project);
  const category = current?.boards.find((b) => b.id === board);
  const area = byDomain(current, domain);
  const scope = new URLSearchParams();
  if (project) scope.set('projectId', project);
  if (domain) scope.set('domainId', domain);
  if (board) scope.set('boardId', board);
  const params = new URLSearchParams(scope);
  params.set('status', filter);
  params.set('limit', String(limit));
  params.set('offset', String(offset));
  if (q) params.set('q', q);
  if (view.assignee) params.set('assignee', view.assignee);
  if (view.sort) params.set('sort', view.sort);
  const list = useQuery({
    queryKey: ['list', params.toString()],
    queryFn: ({ signal }) => api<ListResult>('/posts?' + params, { signal }),
    enabled: conn.ready && !view.panel,
  });
  const scoped = !!project || !!q || !!board || !!domain || !!view.panel || !!view.assignee;
  const totals = useQuery({
    queryKey: ['list', 'totals'],
    queryFn: ({ signal }) => api<ListResult>('/posts?limit=1', { signal }),
    enabled: conn.ready && scoped,
    refetchOnMount: 'always',
  });
  const detail = useQuery({
    queryKey: ['post', open, project, board, domain],
    queryFn: ({ signal }) =>
      api<PostDetail>('/posts/' + encodeURIComponent(open) + '?' + scope, { signal }),
    enabled: conn.ready && !!open && !view.panel,
  });
  const post = detail.data;
  const postProject = choices.find((p) => p.id === post?.projectId);
  useEffect(() => {
    askDeleteTask(undefined);
  }, [open, view.panel, run]);
  const missingRestore =
    history.state?.officeRestored &&
    detail.isError &&
    'status' in detail.error &&
    detail.error.status === 404;
  // Recover the nearest surviving scope after a deletion in another window.
  // A moved channel keeps its URL, while a domain list drops the moved task.
  useEffect(() => {
    if (run || view.panel || !projects.data || projects.isError) return;
    if (project && !current) go({}, true);
    else if (current && ((domain && !area) || (board && !category))) go({ project }, true);
    else if (missingRestore) go({ ...view, post: undefined }, true);
    else if (
      area &&
      post &&
      !current?.boards.some(
        (b) =>
          b.domainId === area.id &&
          (b.id === post.boardId || post.participantBoards?.includes(b.id)),
      )
    )
      go(
        { project, domain, status: view.status, q, sort: view.sort, assignee: view.assignee },
        true,
      );
  }, [projects.data, projects.isError, view, run, post, missingRestore]);
  const target = Object.hasOwn(targets, open) ? targets[open] : undefined;
  const draftKey =
    open +
    '@' +
    (target
      ? JSON.stringify([target.type, target.target.id, target.intent, target.seed])
      : 'comment');
  const draft: Draft = drafts[draftKey] ?? {
    text: target?.seed ?? '',
    mode:
      target?.mode ??
      post?.comments.find((c) => c.kind === 'report' && c.runId === post.runId)?.mode ??
      post?.mode ??
      'analysis',
  };
  function updateDraft(change: Partial<Draft>) {
    setDrafts((old) => ({
      ...old,
      [draftKey]: { ...(old[draftKey] ?? draft), ...change, sentAs: undefined },
    }));
  }
  function choose(next?: Composer) {
    setTargets((prev) => ({ ...prev, [open]: next }));
  }
  function onTaskDeleted(id: string) {
    const runs = forgetTask(client, id);
    forgetChatPosition(conn.execution + '/' + id);
    pins.remove(new Set([id]));
    askDeleteTask((old) => (old?.post.id === id ? undefined : old));
    setDrafts((old) =>
      Object.fromEntries(Object.entries(old).filter(([key]) => !key.startsWith(id + '@'))),
    );
    const derived = 'separate@' + id + '@';
    setForms((old) =>
      Object.fromEntries(Object.entries(old).filter(([key]) => !key.startsWith(derived))),
    );
    setWriting((old) => (old?.startsWith(derived) ? undefined : old));
    setTargets((old) => {
      const next = { ...old };
      delete next[id];
      return next;
    });
    if (runs.has(stop)) setStop('');
    const editingMemory = view.edit?.startsWith('memory:') && view.edit.split(':')[2] === id;
    if (run ? runs.has(run) : view.post === id || editingMemory) {
      const page =
        view.page && view.page > 1 && list.data?.items.length === 1 && list.data.items[0].id === id
          ? view.page - 1
          : view.page;
      go(
        {
          ...view,
          ...(editingMemory && { panel: undefined, edit: undefined }),
          page,
          post: undefined,
          tab: undefined,
          roundRun: undefined,
          node: undefined,
          comment: undefined,
        },
        true,
      );
    }
  }

  useEffect(() => {
    setSearch(q);
    editedSearch.current = false;
  }, [project, domain, board, view.panel, q, filter, view.page, view.assignee, view.sort]);
  useEffect(() => {
    if (!editedSearch.current || view.panel || run || search.trim() === q) return;
    const timer = setTimeout(() => {
      if (editedSearch.current)
        go(
          {
            project,
            domain,
            board,
            status: filter,
            assignee: view.assignee,
            sort: view.sort,
            q: search.trim(),
          },
          true,
        );
    }, 260);
    return () => clearTimeout(timer);
  }, [run, view, search]);

  // Keep selection in the URL, so refresh, native reload and browser history restore the same task.
  const first = withPinned(list.data?.items ?? [], pins.ids)[0]?.id;
  // A decision in this window or another can move a task out of the current
  // queue. Wait for both snapshots before previewing the next remaining task.
  useEffect(() => {
    if (
      !post ||
      run ||
      view.panel ||
      (filter !== 'pendingReview' &&
        filter !== 'succeeded' &&
        filter !== 'attention' &&
        filter !== 'goals') ||
      !list.data ||
      list.isFetching ||
      detail.isFetching ||
      list.isError ||
      detail.isError ||
      editedSearch.current
    )
      return;
    const state = reviewState(post);
    const keep =
      filter === 'attention'
        ? !!decisionTarget(post)
        : filter === 'goals'
          ? !!post.goal
          : !state || state === filter;
    if (keep || list.data.items.some((item) => item.id === post.id)) return;
    go(
      {
        ...view,
        page: Math.min(view.page ?? 1, Math.max(1, Math.ceil(list.data.total / limit))),
        post: undefined,
        tab: undefined,
        roundRun: undefined,
        node: undefined,
        comment: undefined,
      },
      true,
    );
  }, [
    filter,
    view,
    run,
    post,
    list.data,
    list.isFetching,
    detail.isFetching,
    list.isError,
    detail.isError,
  ]);
  useEffect(() => {
    if (
      first &&
      !list.isFetching &&
      !open &&
      !view.panel &&
      !run &&
      !desk.single &&
      !writing &&
      !adding &&
      !editedSearch.current
    )
      go({ ...view, post: first }, true, true);
  }, [first, list.isFetching, open, view.panel, run, desk.single, writing, adding, view]);
  const blocked = busy || !!pending || !online;
  const pendingSupported = pending && acceptsCommand(conn.execution, pending.path, pending.body);

  async function configure(command: Pending) {
    if (sending.current) return false;
    if (!online || (pending && pending.key !== command.key)) {
      notify(
        !online
          ? '서버에 연결된 후 다시 저장해 주세요.'
          : '창을 닫고 이전 요청의 결과부터 확인해 주세요.',
      );
      return false;
    }
    sending.current = true;
    setBusy(true);
    try {
      const result = await execute<Managed>(command);
      setPending(null);
      if (command.path.endsWith('/delete')) {
        requestDelete(null);
        if (project === result.projectId) go({}, true);
        notify('프로젝트를 영구 삭제했습니다. 원본 폴더는 그대로 남아 있습니다.');
        forgetProject(result.projectId);
        return true;
      }
      await client.invalidateQueries({ queryKey: ['projects'] });
      void client.invalidateQueries({ queryKey: ['list'] });
      if (command.path === '/projects') {
        setAdding(false);
        go({ project: result.projectId, panel: 'boards', edit: 'setup' });
      }
      notify(
        command.path === '/projects' ? '프로젝트를 추가했습니다.' : '변경사항을 저장했습니다.',
      );
      return true;
    } catch (error) {
      setPending(storedPending());
      notify(explain(error));
      refresh();
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const save = (path: string, body: Record<string, unknown>) =>
    configure({ path, body, key: crypto.randomUUID() });
  async function submit(command: Pending) {
    if (command.path.startsWith('/projects')) {
      await configure(command);
      return;
    }
    if (sending.current || !online || (pending && pending.key !== command.key)) return;
    if (!acceptsCommand(conn.execution, command.path, command.body)) {
      notify('이 실행 환경에서는 요청을 보낼 수 없습니다.');
      return;
    }
    sending.current = true;
    setBusy(true);
    const { path } = command;
    const deletingPost = path.startsWith('/posts/') && path.endsWith('/delete');
    try {
      if (deletingPost) {
        const result = await execute<TaskDeleted>(command);
        setPending(null);
        if (result.deleted && path === '/posts/' + encodeURIComponent(result.postId) + '/delete') {
          deletedPost.current(result.postId);
          notify(
            result.removedWorkspaces
              ? '업무 기록과 격리 작업본 ' + result.removedWorkspaces + '개를 삭제했습니다.'
              : '업무 기록을 삭제했습니다.',
          );
        } else {
          refresh();
          notify('업무 삭제 결과를 확인해 주세요.');
        }
        return;
      }
      if (!pending && (path.endsWith('/comments') || path.endsWith('/follow-ups'))) {
        // The replay queue in sessionStorage holds only an opaque, post-scoped reference.
        if (draft.images?.length) {
          const upload = await api<{ id: string }>(
            '/posts/' + encodeURIComponent(open) + '/chat-images',
            {
              body: { images: draft.images },
              key: crypto.randomUUID(),
              timeoutMs: 30000,
            },
          );
          command = { ...command, body: { ...command.body, chatImagesId: upload.id } };
        }
        // A single draft can become a note or a new round. Clear only the submitted draft.
        setDrafts((prev) => ({ ...prev, [draftKey]: { ...draft, sentAs: command.key } }));
      }
      if (path === '/posts' && !pending && writing && form) {
        setForms((prev) => writeDraft(prev, writing, form, command.key));
      }
      if (path.endsWith('/apply')) {
        setApplying(String(command.body.commit).slice(0, 12));
        const applied = await execute<Delivery>(command);
        setPending(null);
        client.setQueryData(['delivery', applied.runId, applied.projectId], applied);
        refresh(applied.postId);
        notify(
          applied.applied ? '승인한 커밋을 원본에 반영했습니다.' : '변경사항을 다시 확인해 주세요.',
        );
        return;
      }
      const result = await execute(command);
      setPending(null);
      if (path === '/posts') {
        setWriting(undefined);
        setForms((prev) => clearSubmitted(prev, command.key));
        go({
          project: String(command.body.projectId),
          board: typeof command.body.boardId === 'string' ? command.body.boardId : undefined,
          post: result.postId,
        });
        notify('업무를 등록했습니다.');
      } else if (path.endsWith('/cancel')) {
        setStop('');
        notify('중단 요청을 접수했습니다.');
      } else if (path.endsWith('/completion')) {
        notify(command.body.completed ? '업무를 완료했습니다.' : '검토 대기로 되돌렸습니다.');
      } else {
        const follow = path.endsWith('/follow-ups');
        setDrafts((prev) => {
          const key = Object.keys(prev).find((id) => prev[id].sentAs === command.key);
          if (!key) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
        setTargets((prev) => ({ ...prev, [result.postId]: undefined }));
        notify(follow ? '추가 작업을 시작했습니다.' : '댓글을 등록했습니다.');
      }
      refresh(result.postId);
      if (result.runId) void client.invalidateQueries({ queryKey: ['run', result.runId] });
    } catch (error) {
      if (path.endsWith('/apply')) void client.invalidateQueries({ queryKey: ['delivery'] });
      const unknown = storedPending();
      setPending(unknown);
      if (unknown) {
        setStop('');
        setWriting(undefined);
        if (deletingPost) askDeleteTask(undefined);
      } else {
        if (deletingPost && !pending)
          askDeleteTask((old) => old && { ...old, error: explain(error) });
        else notify(explain(error));
        refresh();
      }
    } finally {
      sending.current = false;
      setBusy(false);
      setApplying('');
    }
  }
  function send(path: string, body: Record<string, unknown>) {
    void submit({ path, body, key: crypto.randomUUID() });
  }

  const section = view.panel && managementSection(view.panel);
  const heading = section
    ? (management.find((m) => m.id === section)?.label ?? '관리')
    : category?.name || area?.name || current?.name || labels[filter] || '업무 목록';
  const available = taskTargets(choices).some(
    (t) =>
      (!project || project === t.project.id) &&
      t.boards.some((b) => (!board || b.id === board) && (!domain || b.domainId === domain)),
  );
  function compose() {
    const selected =
      !view.panel && open ? (post ?? list.data?.items.find((item) => item.id === open)) : undefined;
    const { projectId } = taskContext(project, board, selected);
    const scope = JSON.stringify([projectId, domain, board]);
    if (!forms[scope]) {
      const initial = newDiscussion(choices, projectId, board, domain);
      setForms((prev) => writeDraft(prev, scope, initial));
    }
    menu(false);
    setWriting(scope);
  }
  const welcome =
    !!projects.data && !choices.length && !view.panel && !open && !project && !projects.isError;
  const nav = (
    <div className="rail-content">
      <WorkspaceActions
        compose={compose}
        search={() => {
          menu(false);
          find(true);
        }}
        blocked={blocked}
        available={available}
      />
      <div className="rail-scroll">
        <Navigation
          projects={choices}
          notify={notify}
          requestArchive={(p) => {
            menu(false);
            requestArchive(p);
          }}
          requestDelete={(p) => {
            menu(false);
            requestDelete(p);
          }}
          counts={scoped ? totals.data?.statusCounts : list.data?.statusCounts}
          pinnedTasks={<PinnedTasks pins={pins} projects={choices} go={go} />}
          save={save}
          blocked={blocked}
          view={view}
          go={go}
          add={() => {
            menu(false);
            setAdding(true);
          }}
          close={() => menu(false)}
        />
      </div>
      <WorkspaceFooter
        projects={choices}
        projectId={project || post?.projectId}
        go={go}
        global={() => {
          menu(false);
          setGlobalOpen('connection');
        }}
        notify={notify}
      />
    </div>
  );
  const manage = {
    aiDrafts: aiDrafts.current,
    startActions: {
      demo: conn.execution === 'demo',
      selectPage: (edit: AiPage) => go({ project, panel: 'ai', edit }, true),
      blocked,
      add: () => setAdding(true),
      compose: (p: Project, withoutFiles?: boolean) => {
        const initial = analysisExample(p, withoutFiles);
        if (!initial || blocked) return;
        // Keep the guided example independent from unfinished channel drafts.
        const scope = JSON.stringify(['first-analysis', p.id, initial.boardId]);
        if (!forms[scope]) setForms((prev) => writeDraft(prev, scope, initial));
        setWriting(scope);
      },
      report: (post: string) => go({ project, post, tab: 'report' }),
    },
    projects: choices,
    openEditor: (edit: string) => go({ project, panel: 'boards', edit }),
    openPost: (post: string, roundRun?: string) => go({ project, post, tab: 'report', roundRun }),
    save,
    busy,
    requestArchive,
    requestDelete,
    selectSettingsTab: (panel: SettingsTab) => go({ project, panel, edit: view.edit }),
  };
  const office = (
    <div className="office">
      <header className="site" hidden={desk.full && !!post && !view.panel && !run}>
        {!run && (
          <button
            className="desk-icon"
            onClick={() =>
              desk.compact ? menu(true) : desk.change({ railHidden: !desk.layout.railHidden })
            }
            aria-label={
              desk.compact
                ? '대표실 메뉴 열기'
                : desk.layout.railHidden
                  ? '왼쪽 메뉴 펼치기'
                  : '왼쪽 메뉴 접기'
            }
            aria-expanded={desk.compact ? desk.mobile : !desk.layout.railHidden}
          >
            {desk.compact ? <MenuIcon size={19} /> : <PanelLeft size={17} />}
          </button>
        )}
        <button className="brand" title={productName} onClick={() => go({})}>
          <span>
            <Box size={19} strokeWidth={2.1} />
          </span>
          {narrowHeader ? 'OMDC' : productName}
        </button>
        <VersionButton open={() => setGlobalOpen('about')} />
        {!run && !view.panel && post && preview !== post.id ? (
          <LocationPath
            project={choices.find((p) => p.id === post.projectId)}
            boardId={post.boardId}
            task={post}
            go={go}
          />
        ) : (
          <LocationPath
            project={run ? undefined : current}
            boardId={board}
            domainId={domain}
            heading={run ? '업무 흐름' : view.panel || !current ? heading : undefined}
            go={go}
          />
        )}
        {conn.execution === 'demo' && <span className="demo">테스트 전용</span>}
        <div className={'live ' + conn.state} role="status" title={connectionLabel}>
          <i />
          {connectionLabel}
        </div>
        <button
          className="desk-icon"
          title={dark ? '라이트 모드' : '다크 모드'}
          aria-label={dark ? '라이트 모드' : '다크 모드'}
          onClick={toggleTheme}
        >
          {dark ? <Sun size={17} /> : <Moon size={17} />}
        </button>
      </header>
      {conn.state === 'disconnected' && (
        <div className="problem" role="alert">
          서버와 다시 연결하고 있습니다.{' '}
          <button className="link" onClick={conn.retry}>
            지금 연결
          </button>
        </div>
      )}
      {online && list.data && !list.data.statusCounts && (
        <div className="tracking" role="status">
          이전 버전의 서버에 연결되어 있습니다. 새 상태와 담당자 필터를 사용하려면 진행 중인 업무가
          끝난 뒤 최신 버전으로 다시 열어 주세요.
        </div>
      )}
      {applying && (
        <div className="tracking" role="status">
          승인한 커밋 {applying}을 원본에 반영하고 있습니다. 잠시 기다려 주세요.
        </div>
      )}
      {pending && !applying && (
        <div className="problem" role="alert">
          {online && !pendingSupported ? (
            '이전 요청의 결과를 받지 못했습니다. 요청했던 실행 환경에서 다시 확인하세요.'
          ) : pending.path.endsWith('/apply') ? (
            '커밋 ' +
            String(pending.body.commit).slice(0, 12) +
            '의 원본 반영 결과를 받지 못했습니다. 승인한 요청을 같은 키로 다시 전송합니다.'
          ) : pending.path.endsWith('/completion') ? (
            '업무 완료 상태를 확인하지 못했습니다. 같은 요청으로 결과를 확인해 주세요.'
          ) : pending.path.startsWith('/posts/') && pending.path.endsWith('/delete') ? (
            '업무 #' +
            pending.body.confirmNumber +
            ' 삭제 결과를 받지 못했습니다. 같은 요청으로 확인해 주세요.'
          ) : pending.path === '/posts' ? (
            <span className="pending-task">
              업무 등록 결과를 받지 못했습니다. <bdi>{pendingTaskLabel(choices, pending.body)}</bdi>
            </span>
          ) : (
            '처리 결과를 받지 못했습니다. 같은 요청으로 확인해 주세요.'
          )}
          <button
            className="link"
            disabled={busy || !online || !pendingSupported}
            onClick={() => void submit(pending)}
          >
            {pending.path.endsWith('/apply')
              ? '동일 승인 요청 재전송'
              : pending.path === '/posts'
                ? '같은 요청 다시 보내기'
                : '결과 확인'}
          </button>
        </div>
      )}
      {!conn.ready && conn.state === 'starting' && (
        <p className="wait">대표실에 연결하고 있습니다.</p>
      )}
      {run && conn.ready && (
        <main className="graph-wrap">
          <QueryRun id={run} back={back} />
        </main>
      )}
      {!run && conn.ready && (
        <DeskLayout
          desk={desk}
          nav={nav}
          hidden={false}
          selected={!!open}
          manage={!!view.panel || welcome}
          list={
            !view.panel && (
              <Inbox
                view={view}
                go={go}
                choices={choices}
                heading={showsInbox(desk, !!open) ? heading : undefined}
                search={search}
                setSearch={(value) => {
                  editedSearch.current = true;
                  setSearch(value);
                }}
                available={!blocked && available}
                compose={compose}
                list={list.data}
                loading={list.isPending}
                error={list.error && <Problem error={list.error} retry={list.refetch} />}
                select={(id, tab) =>
                  go({
                    ...view,
                    post: id,
                    tab,
                    roundRun: undefined,
                    node: undefined,
                    comment: undefined,
                  })
                }
                limit={limit}
                pins={pins}
              />
            )
          }
        >
          {projects.error && <Problem error={projects.error} retry={projects.refetch} />}
          {welcome ? (
            <Welcome
              add={() => setAdding(true)}
              blocked={blocked}
              demo={conn.execution === 'demo'}
            />
          ) : view.panel ? (
            !projects.isPending && (
              <Management
                key={project + ':' + section}
                panel={{ kind: view.panel, projectId: project, boardId: view.edit }}
                closeBoardEditor={
                  view.edit
                    ? () =>
                        go(
                          {
                            ...view,
                            edit: undefined,
                            panel:
                              view.edit?.startsWith('memory:') && view.post
                                ? undefined
                                : view.panel,
                          },
                          true,
                        )
                    : undefined
                }
                {...manage}
                close={() => {
                  const setup = view.panel === 'boards' && view.edit === 'setup';
                  const general =
                    setup && current?.boards.length === 1
                      ? activeBoards(current).find((b) => b.workflow === 'general')
                      : undefined;
                  go({ project, board: general?.id }, setup);
                }}
              />
            )
          ) : open ? (
            detail.isError ? (
              <div className="desk-empty">
                <Problem error={detail.error} retry={detail.refetch} />
                <button className="link" onClick={() => go({ project, domain, board })}>
                  업무 목록으로
                </button>
              </div>
            ) : post ? (
              <TaskRoom
                key={open}
                post={post}
                openSeparate={(answer) => {
                  if (blocked || !answer.director || answer.postId !== post.id) return;
                  const initial = newDiscussion(choices, post.projectId);
                  if (initial.projectId !== post.projectId || !initial.discussion) {
                    notify('새 업무를 의논할 프로젝트와 채널을 확인해 주세요.');
                    return;
                  }
                  // Keep this draft apart from unrelated drafts and leave the
                  // project-wide planning step free to suggest a different channel.
                  const scope = 'separate@' + post.id + '@' + answer.id;
                  if (!forms[scope]) {
                    initial.discussion.input = answer.body;
                    setForms((prev) => writeDraft(prev, scope, initial));
                  }
                  setWriting(scope);
                }}
                activatePreview={preview === open ? () => previewTask() : undefined}
                obscured={
                  !!(
                    desk.mobile ||
                    finding ||
                    adding ||
                    archiving ||
                    deleting ||
                    deletingTask ||
                    (writing && form) ||
                    stop ||
                    globalOpen
                  )
                }
                project={postProject}
                execution={conn.execution}
                draft={draft}
                target={target}
                online={online}
                blocked={blocked}
                busy={busy || !!pending}
                setStop={setStop}
                requestDelete={(post) => askDeleteTask({ post })}
                onChoose={choose}
                updateDraft={updateDraft}
                send={send}
                desk={desk}
                view={view}
                go={go}
                pinned={pins.ids.includes(open)}
                togglePin={() => pins.toggle(open)}
              />
            ) : (
              <p className="wait" role="status">
                업무 대화를 불러오고 있습니다.
              </p>
            )
          ) : (
            <div className="desk-empty">
              <MessagesSquare size={30} />
              <h2>
                {list.isPending
                  ? '업무 목록을 확인하고 있습니다.'
                  : list.data?.total
                    ? '확인할 업무를 선택하세요.'
                    : '열려 있는 업무가 없습니다.'}
              </h2>
              {available ? (
                <button className="link" onClick={compose} disabled={blocked}>
                  새 업무 지시
                </button>
              ) : area &&
                !area.archived &&
                !current?.archived &&
                !current?.boards.some((b) => b.domainId === area.id && b.active && !b.archived) ? (
                <button
                  className="link"
                  onClick={() => manage.openEditor('new:' + area.id)}
                  disabled={blocked}
                >
                  채널 추가
                </button>
              ) : (
                !choices.length && (
                  <button className="link" onClick={() => setAdding(true)} disabled={blocked}>
                    프로젝트 추가
                  </button>
                )
              )}
            </div>
          )}
        </DeskLayout>
      )}
      {finding && <OfficeSearch projects={choices} go={go} close={() => find(false)} />}
      {adding && <Management panel={{ kind: 'new' }} {...manage} close={() => setAdding(false)} />}
      {archiving && (
        <ArchiveDialog
          name={archiving.name}
          restore={archiving.archived}
          busy={busy}
          close={() => requestArchive(null)}
          stale={!archiveTarget || archiveTarget.version !== archiving.version}
          blockedReason={
            !online
              ? '서버에 연결된 후 다시 시도해 주세요.'
              : pending
                ? '이전 요청의 결과부터 확인해 주세요.'
                : archiveTarget && !archiving.archived && archiveTarget.running > 0
                  ? '진행 중인 업무가 모두 종료된 후 보관할 수 있습니다.'
                  : undefined
          }
          submit={() =>
            save(projectPath(archiving) + '/settings', {
              version: archiving.version,
              name: archiving.name,
              description: archiving.description,
              color: archiving.color,
              icon: archiving.icon,
              archived: !archiving.archived,
            })
          }
        />
      )}
      {deleting && (
        <DeleteProjectDialog
          project={deleting}
          busy={busy}
          blocked={blocked}
          stale={
            !deleteTarget?.archived ||
            deleteTarget.running > 0 ||
            deleteTarget.version !== deleting.version
          }
          close={() => requestDelete(null)}
          save={save}
        />
      )}
      {deletingTask && (
        <DeleteTaskDialog
          post={deletingTask.post}
          busy={busy}
          blocked={blocked}
          stale={
            detail.isError ||
            !matchesDeletion(deletingTask.post, post) ||
            !postProject ||
            !activeBoards(postProject).some((b) => b.id === deletingTask.post.boardId)
          }
          error={deletingTask.error}
          close={() => askDeleteTask(undefined)}
          confirm={() =>
            send(
              '/posts/' + encodeURIComponent(deletingTask.post.id) + '/delete',
              deletionRequest(deletingTask.post),
            )
          }
        />
      )}
      {writing && form && (
        <NewTask
          key={writing}
          connect={() => setGlobalOpen('connection')}
          form={form}
          execution={conn.execution}
          projects={choices}
          edit={(next) => setForms((prev) => writeDraft(prev, writing, next))}
          submit={(body) => send('/posts', body)}
          blocked={blocked}
          busy={busy}
          close={() => setWriting(undefined)}
        />
      )}
      <Dialog open={!!stop} onClose={() => setStop('')} aria-labelledby="stop-title">
        <DialogTitle id="stop-title">이 회차를 중단할까요?</DialogTitle>
        <DialogContent>
          현재까지의 진행 기록과 중단 보고가 남습니다.
          <div className="actions">
            <button className="outline" onClick={() => setStop('')}>
              계속 진행
            </button>
            <button
              className="primary"
              disabled={blocked}
              onClick={() => send('/runs/' + stop + '/cancel', {})}
            >
              작업 중단
            </button>
          </div>
        </DialogContent>
      </Dialog>
      {globalOpen && (
        <Suspense
          fallback={
            <p className="wait" role="status">
              전역 설정을 불러오고 있습니다.
            </p>
          }
        >
          <GlobalSettings
            initialPage={globalOpen}
            demo={conn.execution === 'demo'}
            close={() => setGlobalOpen(undefined)}
          />
        </Suspense>
      )}
      <Snackbar
        open={!!notice}
        autoHideDuration={3200}
        key={notice}
        onClose={() => notify('')}
        message={notice}
      />
    </div>
  );
  return <UpdateContext.Provider value={updates}>{office}</UpdateContext.Provider>;
}
