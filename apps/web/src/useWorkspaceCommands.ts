import { t as tr } from './i18n.ts';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Delivery, Managed, PostDetail, Project } from '../../../packages/contracts/index.ts';
import {
  api,
  client,
  execute,
  explain,
  forgetProject,
  refresh,
  restorePending,
  storedPending,
  type useConnection,
  type Pending,
} from './api';
import { attachmentBody } from './chatAttachments';
import { acceptsCommand } from './execution';
import { forgetTask, type TaskDeleted } from './taskDeletion';
import { forgetChatPosition } from './useChatScroll';
import type { Workspace } from './useWorkspace';
import type { WorkspaceDrafts } from './useWorkspaceDrafts';
import type { useMarks } from './Inbox';

export type WorkspaceCommands = ReturnType<typeof useWorkspaceCommands>;

export function useWorkspaceCommands(
  workspace: Workspace,
  drafts: WorkspaceDrafts,
  conn: ReturnType<typeof useConnection>,
  pins: ReturnType<typeof useMarks>,
  deletedPost: RefObject<(id: string) => void>,
  notify: (message: string) => void,
) {
  const { open, view, run, go, project, list } = workspace;
  const { draft } = drafts;
  const online = conn.state === 'connected';
  const [adding, setAdding] = useState(false);
  const [archiving, requestArchive] = useState<Project | null>(null);
  const [deleting, requestDelete] = useState<Project | null>(null);
  const [deletingTask, askDeleteTask] = useState<{ post: PostDetail; error?: string }>();
  const [stop, setStop] = useState('');
  const [pending, setPending] = useState(storedPending);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState('');
  const sending = useRef(false);

  useEffect(() => {
    if (!online || busy || sending.current) return;
    try {
      const restored = restorePending(conn.execution);
      if (pending?.key === restored?.key) return;
      if (pending && !restored) notify(tr('desk.checkTheEarlierSimulationInDemoModeNothing'));
      setPending(restored);
    } catch {
      notify(tr('desk.couldntSeparatePendingRequestsCheckBrowserStorage'));
    }
  }, [online, conn.execution, busy, pending]);

  useEffect(() => {
    askDeleteTask(undefined);
  }, [open, view.panel, run]);
  function onTaskDeleted(id: string) {
    const runs = forgetTask(client, id);
    forgetChatPosition(conn.execution + '/' + id);
    pins.remove(new Set([id]));
    askDeleteTask((old) => (old?.post.id === id ? undefined : old));
    drafts.forget(id);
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

  const blocked = busy || !!pending || !online;
  const pendingSupported =
    pending && acceptsCommand(conn.execution, pending.path, pending.body, pending.execution);

  async function configure(command: Pending) {
    if (sending.current) return false;
    if (!online || (pending && pending.key !== command.key)) {
      notify(
        !online
          ? tr('desk.reconnectToTheServerBeforeSaving')
          : tr('desk.closeThisWindowAndCheckThePreviousRequest'),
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
        notify(tr('desk.projectDeletedPermanentlyTheOriginalFolderIsIntact'));
        forgetProject(result.projectId);
        return true;
      }
      await client.invalidateQueries({ queryKey: ['projects'] });
      void client.invalidateQueries({ queryKey: ['list'] });
      if (command.path === '/projects') {
        setAdding(false);
        go({ project: result.projectId, panel: 'boards', edit: 'setup' });
      }
      notify(command.path === '/projects' ? tr('desk.projectAdded') : tr('desk.changesSaved'));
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
    if (!acceptsCommand(conn.execution, command.path, command.body, command.execution)) {
      notify(tr('desk.requestUnavailableInThisEnvironment'));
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
              ? tr('desk.removedTask', { count: result.removedWorkspaces })
              : tr('desk.taskHistoryDeleted'),
          );
        } else {
          refresh();
          notify(tr('desk.checkWhetherTheTaskWasDeleted'));
        }
        return;
      }
      if (!pending && (path.endsWith('/comments') || path.endsWith('/follow-ups'))) {
        // The replay queue in sessionStorage holds only an opaque, post-scoped reference.
        if (draft.images?.length || draft.files?.length) {
          const upload = await api<{ id: string }>(
            '/posts/' + encodeURIComponent(open) + '/chat-images',
            {
              body: attachmentBody(draft),
              key: crypto.randomUUID(),
              timeoutMs: 30000,
            },
          );
          command = { ...command, body: { ...command.body, chatImagesId: upload.id } };
        }
        drafts.markComment(command.key);
      }
      if (path === '/posts' && !pending) drafts.markTask(command.key);
      if (path.endsWith('/apply')) {
        setApplying(String(command.body.commit).slice(0, 12));
        const applied = await execute<Delivery>(command);
        setPending(null);
        client.setQueryData(['delivery', applied.runId, applied.projectId], applied);
        refresh(applied.postId);
        notify(
          applied.applied ? tr('desk.approvedCommitAppliedLocally') : tr('desk.reviewChangesAgain'),
        );
        return;
      }
      const result = await execute(command);
      setPending(null);
      if (path === '/posts' || path === '/external-posts') {
        if (path === '/posts') drafts.clearTask(command.key);
        else drafts.closeTask();
        go({
          project: String(command.body.projectId),
          board: typeof command.body.boardId === 'string' ? command.body.boardId : undefined,
          post: result.postId,
        });
        notify(path === '/posts' ? tr('desk.taskCreated') : tr('tasks.externalRecorded'));
      } else if (path.endsWith('/cancel')) {
        setStop('');
        notify(tr('desk.stopRequested'));
      } else if (path.endsWith('/completion')) {
        notify(command.body.completed ? tr('desk.taskCompleted') : tr('desk.returnedToReview'));
      } else {
        const follow = path.endsWith('/follow-ups');
        drafts.clearComment(command.key, result.postId);
        notify(follow ? tr('desk.followUpStarted') : tr('desk.commentPosted'));
      }
      refresh(result.postId);
      if (result.runId) void client.invalidateQueries({ queryKey: ['run', result.runId] });
    } catch (error) {
      if (path.endsWith('/apply')) void client.invalidateQueries({ queryKey: ['delivery'] });
      const unknown = storedPending();
      setPending(unknown);
      if (unknown) {
        setStop('');
        drafts.closeTask();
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
  function send(path: string, body: Record<string, unknown>, key: string = crypto.randomUUID()) {
    void submit({
      path,
      body,
      key,
      ...(path === '/external-posts' && { execution: conn.execution }),
    });
  }
  return {
    onTaskDeleted,
    pending,
    busy,
    applying,
    blocked,
    pendingSupported,
    submit,
    send,
    save,
    adding,
    setAdding,
    archiving,
    requestArchive,
    deleting,
    requestDelete,
    deletingTask,
    askDeleteTask,
    stop,
    setStop,
  };
}
