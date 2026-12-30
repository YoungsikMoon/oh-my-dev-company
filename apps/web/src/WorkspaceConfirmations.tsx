import { Dialog, DialogContent, DialogTitle } from '@mui/material';
import { ArchiveDialog, DeleteProjectDialog, projectPath } from './ManagementForms';
import { activeBoards } from './domainView';
import { DeleteTaskDialog } from './DeleteTaskDialog';
import { deletionRequest, matchesDeletion } from './taskDeletion';
import type { Workspace } from './useWorkspace';
import type { WorkspaceCommands } from './useWorkspaceCommands';

export function WorkspaceConfirmations({
  workspace,
  commands,
  online,
}: {
  workspace: Workspace;
  commands: WorkspaceCommands;
  online: boolean;
}) {
  const { choices, detail, post, postProject } = workspace;
  const {
    archiving,
    deleting,
    deletingTask,
    stop,
    setStop,
    busy,
    blocked,
    pending,
    save,
    send,
    requestArchive,
    requestDelete,
    askDeleteTask,
  } = commands;
  const archiveTarget = archiving && choices.find((p) => p.id === archiving.id);
  const deleteTarget = deleting && choices.find((p) => p.id === deleting.id);
  return (
    <>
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
    </>
  );
}
