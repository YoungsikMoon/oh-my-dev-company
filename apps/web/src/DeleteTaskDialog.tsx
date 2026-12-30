import { t as tr } from './i18n.ts';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import type { PostDetail } from '../../../packages/contracts/index.ts';

export function DeleteTaskDialog({
  post,
  busy,
  blocked,
  stale,
  error,
  close,
  confirm,
}: {
  post: PostDetail;
  busy: boolean;
  blocked: boolean;
  stale: boolean;
  error?: string;
  close: () => void;
  confirm: () => void;
}) {
  return (
    <Dialog
      open
      fullWidth
      maxWidth="xs"
      aria-labelledby="delete-task-title"
      aria-describedby="delete-task-description"
      onClose={busy ? undefined : close}
    >
      <DialogTitle id="delete-task-title">{tr('tasks.permanentlyDeleteThisTask')}</DialogTitle>
      <DialogContent id="delete-task-description" className="task-delete">
        <strong>
          #{post.number} · <bdi>{post.title}</bdi>
        </strong>
        <p>
          {post.round > 1
            ? tr('tasks.across') + post.round + tr('tasks.runs')
            : tr('tasks.thisTasks')}
          {tr('tasks.messagesAttachmentsReportsRunHistoryIsolatedCopiesAnd')}
        </p>
        {post.approvalPending && (
          <p className="task-delete-warning">
            {tr('tasks.pendingChangesWillBeDiscardedWithoutApplyingThem')}
          </p>
        )}
        <p className="mg-text">{tr('tasks.sourceFilesAndGitHistoryWillStayIntact')}</p>
        {busy ? (
          <div role="status">{tr('tasks.removingRecordsAndWorkingCopies')}</div>
        ) : stale || error ? (
          <div role="alert" className="task-delete-warning">
            {stale ? tr('tasks.theTaskHasChangedCloseThisWindowAnd') : error}
          </div>
        ) : null}
      </DialogContent>
      <DialogActions className="mg-footer">
        <button type="button" autoFocus className="outline" disabled={busy} onClick={close}>
          {tr('tasks.cancel')}
        </button>
        <button
          type="button"
          className="primary mg-delete"
          disabled={busy || blocked || stale}
          onClick={confirm}
        >
          {busy ? tr('tasks.deleting') : tr('tasks.deleteTask')}
        </button>
      </DialogActions>
    </Dialog>
  );
}
