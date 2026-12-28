import { useId, useState } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogActions } from '@mui/material';
import { Copy, Check } from 'lucide-react';
export function FollowPrompt({
  initial,
  round,
  canUse,
  close,
  insert,
}: {
  initial: string;
  round: number;
  canUse: boolean;
  close: () => void;
  insert: (text: string) => void;
}) {
  const id = useId();
  const [message, note] = useState('');
  const [value, set] = useState(initial);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      note('복사했습니다.');
    } catch {
      note('복사할 내용을 선택해 직접 복사해 주세요.');
    }
  }
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      onClose={close}
      aria-labelledby={id}
      className="om-follow-dialog"
    >
      <DialogTitle id={id}>후속 작업 프롬프트</DialogTitle>
      <DialogContent className="om-follow-summary">
        <p>
          AI 기술이사가 {round}차까지의 대화를 바탕으로 만든 초안입니다. 내용을 확인하고 편집하세요.
        </p>
        <textarea
          aria-label="후속 작업 초안"
          className="om-prompt-text"
          rows={11}
          value={value}
          maxLength={3000}
          onChange={(e) => {
            set(e.target.value);
            note('');
          }}
        />
        <div role="status">
          {message ||
            (canUse
              ? '입력창에서 확인한 다음 작업을 시작할 수 있습니다.'
              : '최신 대화에서만 작업을 시작할 수 있습니다. 다른 답글이나 첨부를 정리하거나 초안을 복사하세요.')}
        </div>
      </DialogContent>
      <DialogActions className="om-follow-actions">
        <button type="button" onClick={close} className="plain">
          닫기
        </button>
        <button type="button" disabled={!value.trim()} onClick={copy} className="plain">
          {message === '복사했습니다.' ? <Check size={15} /> : <Copy size={15} />}복사
        </button>
        <button
          type="button"
          className="primary"
          disabled={!value.trim() || !canUse}
          onClick={() => insert(value)}
        >
          입력창에 넣기
        </button>
      </DialogActions>
    </Dialog>
  );
}
