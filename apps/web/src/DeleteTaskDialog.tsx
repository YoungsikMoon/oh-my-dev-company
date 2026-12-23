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
      <DialogTitle id="delete-task-title">업무를 영구 삭제할까요?</DialogTitle>
      <DialogContent id="delete-task-description" className="task-delete">
        <strong>
          #{post.number} · <bdi>{post.title}</bdi>
        </strong>
        <p>
          {post.round > 1 ? '전체 ' + post.round + '개 회차의 ' : '이 업무의 '}
          대화, 첨부 파일, 보고서, 실행 기록과 격리 작업본이 삭제됩니다. 이 업무에서 저장한 도메인
          지식도 함께 삭제되며 복구할 수 없습니다.
        </p>
        {post.approvalPending && (
          <p className="task-delete-warning">
            승인 대기 중인 코드 변경은 원본에 반영되지 않고 사라집니다.
          </p>
        )}
        <p className="mg-text">
          원본 파일과 Git 이력은 그대로 유지됩니다. 이미 반영한 변경도 되돌리지 않습니다.
        </p>
        {busy ? (
          <div role="status">기록과 작업본을 정리하고 있습니다.</div>
        ) : stale || error ? (
          <div role="alert" className="task-delete-warning">
            {stale ? '업무가 변경되었습니다. 창을 닫고 최신 내용을 확인해 주세요.' : error}
          </div>
        ) : null}
      </DialogContent>
      <DialogActions className="mg-footer">
        <button type="button" autoFocus className="outline" disabled={busy} onClick={close}>
          취소
        </button>
        <button
          type="button"
          className="primary mg-delete"
          disabled={busy || blocked || stale}
          onClick={confirm}
        >
          {busy ? '삭제 중…' : '업무 삭제'}
        </button>
      </DialogActions>
    </Dialog>
  );
}
