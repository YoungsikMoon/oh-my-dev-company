import { t as tr, locale } from './i18n.ts';
import {
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type DragEvent,
  type ClipboardEvent,
} from 'react';
import { Paperclip, X } from 'lucide-react';
import { chatFileCharacters } from '../../../packages/contracts/chatFiles.ts';
import { type ChatAttachments, attachmentLabel } from './chatAttachments';
import { AttachmentStrip } from './ChatImages';
import { runLimits } from './skillRunFiles';
import { chatAccept, prepareChatUpload } from './chatUpload';

export function useChatAttachments(
  { images, files }: ChatAttachments,
  change: (value: ChatAttachments) => void,
  editor: RefObject<HTMLTextAreaElement | null>,
  locked: boolean,
) {
  const input = useRef<HTMLInputElement>(null);
  const consentInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [progress, report] = useState('');
  const [dragging, drag] = useState(false);
  const [issues, error] = useState<string[]>([]);
  const [consent, allow] = useState<ChatAttachments>();
  const reading = !!progress;
  const count = (images?.length ?? 0) + (files?.length ?? 0);
  const characters = files?.reduce((n, f) => n + f.text.length, 0) ?? 0;
  const onChange = useRef(change);
  useLayoutEffect(() => {
    onChange.current = change;
  });
  useLayoutEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
  function reset() {
    allow(undefined);
    error([]);
  }
  async function add(selection: File[]) {
    if (locked || controller.current || !selection.length) return;
    reset();
    const job = new AbortController();
    controller.current = job;
    try {
      const next = await prepareChatUpload({ images, files }, selection, job.signal, (n, total) =>
        report(tr('chat.preparingAttachments2') + n + ' / ' + total),
      );
      if (!job.signal.aborted) {
        error(next.issues);
        if (next.added) onChange.current({ images: next.images, files: next.files });
        editor.current?.focus({ preventScroll: true });
      }
    } catch {
      if (!job.signal.aborted) error([tr('chat.couldntReadTheFileSelectItAgain')]);
    } finally {
      if (controller.current === job) {
        if (!job.signal.aborted) report('');
        controller.current = null;
      }
    }
  }
  function cancel() {
    controller.current?.abort();
    controller.current = null;
    report('');
    editor.current?.focus({ preventScroll: true });
  }
  const events = {
    onPaste(e: ClipboardEvent) {
      if (e.clipboardData.files.length) {
        e.preventDefault();
        void add(Array.from(e.clipboardData.files));
        return;
      }
      const input = editor.current;
      if (!input || input !== e.target || input.maxLength < 0 || locked || reading) return;
      const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
      const remaining =
        input.maxLength - input.value.length + input.selectionEnd - input.selectionStart;
      if (text.length <= remaining) return;
      // Preserve the draft and the full paste instead of silently clipping it to maxlength.
      e.preventDefault();
      if (text.length + characters > chatFileCharacters) {
        error([tr('chat.pastingThisWouldExceed30000CharactersPaste')]);
        return;
      }
      let name = tr('chat.pastedTextTxt');
      for (let n = 2; files?.some((f) => f.name === name); n++)
        name = tr('chat.pastedText') + n + ').txt';
      void add([new File([text], name, { type: 'text/plain' })]);
    },
    onDragOver(e: DragEvent) {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = locked || reading ? 'none' : 'copy';
      drag(!locked && !reading);
    },
    onDragLeave(e: DragEvent) {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
        drag(false);
    },
    onDrop(e: DragEvent) {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      drag(false);
      void add(Array.from(e.dataTransfer.files));
    },
  };
  const agreed = !!count && !!consent && consent.images === images && consent.files === files;
  const label = attachmentLabel(images?.length, files?.length);
  return {
    reading,
    dragging,
    events,
    agreed,
    focusConsent: () => consentInput.current?.focus(),
    reset,
    picker: (
      <>
        <input
          ref={input}
          type="file"
          hidden
          multiple
          accept={chatAccept}
          onChange={(e) => {
            const selection = Array.from(e.target.files ?? []);
            e.target.value = '';
            void add(selection);
          }}
        />
        <button
          type="button"
          className="om-image-add"
          disabled={locked || reading || count >= runLimits.frames}
          aria-label={tr('chat.attachFiles')}
          title={tr('chat.attachPasteOrDropUpTo6Files')}
          onClick={() => input.current?.click()}
        >
          <Paperclip size={18} />
          <span className="om-attach-label">{tr('chat.attach')}</span>
        </button>
      </>
    ),
    preview: (
      <>
        {!!count && (
          <AttachmentStrip
            images={images}
            files={files}
            remove={
              locked || reading
                ? undefined
                : (kind, i) => {
                    reset();
                    change({
                      images: kind === 'images' ? images?.filter((_, k) => k !== i) : images,
                      files: kind === 'files' ? files?.filter((_, k) => k !== i) : files,
                    });
                  }
            }
          />
        )}
        {progress && (
          <div className="om-image-local">
            <span role="status">{progress}</span>
            <button type="button" className="link" onClick={cancel}>
              {tr('tasks.cancel')}
            </button>
          </div>
        )}
        {!!characters && (
          <div className="om-image-local">
            <span role="status">
              {files?.some((f) => f.name.startsWith('붙여넣은 텍스트'))
                ? tr('chat.longTextAttachedTypeYourRequestInThe')
                : tr('chat.selectAFileToReviewTheTextTo')}
            </span>
            <span className="om-file-total">
              {characters.toLocaleString(locale())} / {chatFileCharacters.toLocaleString(locale())}
              {tr('chat.characters')}
            </span>
          </div>
        )}
        {!!issues.length && (
          <div className="om-image-error" role="alert">
            <div>
              {issues.map((item, i) => (
                <div key={i}>{item}</div>
              ))}
            </div>
            <button
              type="button"
              aria-label={tr('chat.dismissAttachmentError')}
              onClick={() => error([])}
            >
              <X size={14} />
            </button>
          </div>
        )}
      </>
    ),
    consent: (
      <label className="om-image-consent">
        <input
          ref={consentInput}
          type="checkbox"
          checked={agreed}
          disabled={locked || reading}
          onChange={(e) => allow(e.target.checked ? { images, files } : undefined)}
        />
        <span>
          <strong>{tr('chat.sendToOpenaiForThisRequestOnly')}</strong>
          <span>
            {label}
            {files?.length ? tr('chat.fileNamesAndExtractedText2') : ''}
          </span>
        </span>
      </label>
    ),
  };
}
