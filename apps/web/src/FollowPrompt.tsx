import { t as tr } from './i18n.ts';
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
      note('ok');
    } catch {
      note('failed');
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
      <DialogTitle id={id}>{tr('tasks.followUpPrompt')}</DialogTitle>
      <DialogContent className="om-follow-summary">
        <p>
          {tr('tasks.draftByTheAiDirectorThroughRun')} {round}
          {tr('tasks.reviewAndEditBeforeUse')}
        </p>
        <textarea
          aria-label={tr('chat.followUpDraft')}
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
          {message
            ? tr(message === 'ok' ? 'tasks.copied' : 'tasks.selectTheTextAndCopyItManually')
            : canUse
              ? tr('tasks.reviewItInTheComposerBeforeStarting')
              : tr('tasks.startOnlyFromTheLatestChatClearOther')}
        </div>
      </DialogContent>
      <DialogActions className="om-follow-actions">
        <button type="button" onClick={close} className="plain">
          {tr('chat.close')}
        </button>
        <button type="button" disabled={!value.trim()} onClick={copy} className="plain">
          {message === 'ok' ? <Check size={15} /> : <Copy size={15} />}
          {tr('tasks.copy')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!value.trim() || !canUse}
          onClick={() => insert(value)}
        >
          {tr('tasks.insertInComposer')}
        </button>
      </DialogActions>
    </Dialog>
  );
}
