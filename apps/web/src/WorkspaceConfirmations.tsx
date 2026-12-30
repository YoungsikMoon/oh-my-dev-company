import { t as tr } from './i18n.ts';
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
              ? tr('desk.reconnectToTheServerAndTryAgain')
              : pending
                ? tr('desk.checkThePreviousRequestFirst')
                : archiveTarget && !archiving.archived && archiveTarget.running > 0
                  ? tr('projects.waitForAllTasksToFinishBeforeArchiving')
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
        <DialogTitle id="stop-title">{tr('desk.stopThisRun')}</DialogTitle>
        <DialogContent>
          {tr('desk.progressSoFarAndAStopReportWill')}
          <div className="actions">
            <button className="outline" onClick={() => setStop('')}>
              {tr('desk.continue')}
            </button>
            <button
              className="primary"
              disabled={blocked}
              onClick={() => send('/runs/' + stop + '/cancel', {})}
            >
              {tr('desk.stopWork')}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
