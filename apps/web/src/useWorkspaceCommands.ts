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
      if (pending && !restored)
        notify('이전 모의 요청은 테스트 모드에서 확인할 수 있습니다. Codex로 전송하지 않았습니다.');
      setPending(restored);
    } catch {
      notify('보류 요청을 분리하지 못했습니다. 이 창의 저장 공간을 확인해 주세요.');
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
          applied.applied ? '승인한 커밋을 원본에 반영했습니다.' : '변경사항을 다시 확인해 주세요.',
        );
        return;
      }
      const result = await execute(command);
      setPending(null);
      if (path === '/posts') {
        drafts.clearTask(command.key);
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
        drafts.clearComment(command.key, result.postId);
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
    void submit({ path, body, key });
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
