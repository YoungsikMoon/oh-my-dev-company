import { t as tr } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ListResult, Project, PostDetail } from '../../../packages/contracts/index.ts';
import { api, resetProjectQueries } from './api';
import { type AiDrafts } from './aiWorkspace';
import { useLayout } from './DeskLayout';
import { byDomain } from './domainView';
import { type useMarks } from './Inbox';
import { decisionTarget, labels, reviewState, withPinned } from './inboxModel';
import { management, managementSection, useView, type View } from './Navigation';
import { taskTargets } from './newTaskForm';

const limit = 30;
export type Workspace = ReturnType<typeof useWorkspace>;

export function useWorkspace(ready: boolean, pins: ReturnType<typeof useMarks>) {
  const { view, go: route, run, back } = useView();
  const desk = useLayout();
  const { menu } = desk;
  const [finding, find] = useState(false);
  const project = view.project || '',
    board = view.board || '',
    domain = board ? '' : view.domain || '',
    filter = view.status || 'all',
    q = view.q || '',
    open = view.post || '';
  const offset = ((view.page || 1) - 1) * limit;
  const [search, setSearch] = useState(q);
  const [composing, setComposing] = useState(false);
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
    setComposing(false);
    menu(false);
    find(false);
    if (next.post !== view.post || next.panel) desk.focus(false);
    if (!next.post && !next.panel && !next.owner) desk.change({ inboxHidden: false });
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
  const aiDrafts = useRef<AiDrafts>(new Map());
  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: ({ signal }) => api<Project[]>('/projects', { signal }),
    enabled: ready,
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
    enabled: ready && !view.panel && !view.owner,
  });
  const scoped =
    !!view.owner || !!project || !!q || !!board || !!domain || !!view.panel || !!view.assignee;
  const totals = useQuery({
    queryKey: ['list', 'totals'],
    queryFn: ({ signal }) => api<ListResult>('/posts?limit=1', { signal }),
    enabled: ready && scoped,
    refetchOnMount: 'always',
  });
  const detail = useQuery({
    queryKey: ['post', open, project, board, domain],
    queryFn: ({ signal }) =>
      api<PostDetail>('/posts/' + encodeURIComponent(open) + '?' + scope, { signal }),
    enabled: ready && !!open && !view.panel,
  });
  const post = detail.data;
  const postProject = choices.find((p) => p.id === post?.projectId);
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
  useEffect(() => {
    setSearch(q);
    setComposing(false);
    editedSearch.current = false;
  }, [project, domain, board, view.panel, q, filter, view.page, view.assignee, view.sort]);
  useEffect(() => {
    if (composing || !editedSearch.current || view.panel || run || search.trim() === q) return;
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
  }, [run, view, search, composing]);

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
  const section = view.panel && managementSection(view.panel);
  const heading = view.owner
    ? tr('desk.dashboard')
    : section
      ? (management.find((m) => m.id === section)?.label ?? tr('desk.manage'))
      : category?.name || area?.name || current?.name || labels[filter] || tr('desk.taskList');
  const available = taskTargets(choices).some(
    (t) =>
      (!project || project === t.project.id) &&
      t.boards.some((b) => (!board || b.id === board) && (!domain || b.domainId === domain)),
  );
  const welcome =
    !!projects.data &&
    !choices.length &&
    !view.owner &&
    !view.panel &&
    !open &&
    !project &&
    !projects.isError;
  function editSearch(value: string, inComposition = false) {
    editedSearch.current = inComposition || value.trim() !== q;
    setComposing(inComposition);
    setSearch(value);
  }
  return {
    view,
    go,
    run,
    back,
    desk,
    finding,
    find,
    project,
    board,
    domain,
    open,
    limit,
    search,
    editSearch,
    preview,
    previewTask,
    aiDrafts: aiDrafts.current,
    projects,
    choices,
    current,
    area,
    list,
    detail,
    post,
    postProject,
    counts: scoped ? totals.data?.statusCounts : list.data?.statusCounts,
    section,
    heading,
    available,
    welcome,
    first,
    editedSearch,
  };
}

// Wait until the composition dialogs close before changing the selected task.
export function useAutoPreview(workspace: Workspace, writing: string | undefined, adding: boolean) {
  const { first, list, open, view, run, desk, editedSearch, go } = workspace;
  useEffect(() => {
    if (
      first &&
      !list.isFetching &&
      !open &&
      !view.panel &&
      !view.owner &&
      !run &&
      !desk.single &&
      !writing &&
      !adding &&
      !editedSearch.current
    )
      go({ ...view, post: first }, true, true);
  }, [first, list.isFetching, open, view.panel, run, desk.single, writing, adding, view]);
}
