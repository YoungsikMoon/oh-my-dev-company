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
        report('첨부 준비 중 ' + n + ' / ' + total),
      );
      if (!job.signal.aborted) {
        error(next.issues);
        if (next.added) onChange.current({ images: next.images, files: next.files });
        editor.current?.focus({ preventScroll: true });
      }
    } catch {
      if (!job.signal.aborted) error(['파일을 읽지 못했습니다. 다시 선택하세요.']);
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
        error(['붙여넣은 글까지 합치면 30,000자를 넘습니다. 필요한 부분만 붙여 넣어 주세요.']);
        return;
      }
      let name = '붙여넣은 텍스트.txt';
      for (let n = 2; files?.some((f) => f.name === name); n++)
        name = '붙여넣은 텍스트 (' + n + ').txt';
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
          aria-label="파일 첨부"
          title="파일 첨부 · 붙여넣기 또는 끌어놓기 (최대 6개)&#10;JPG·PNG·WebP, 텍스트·코드·CSV, PDF·DOCX·XLSX·PPTX&#10;문서는 텍스트만 첨부하며 합계 30,000자까지 가능합니다."
          onClick={() => input.current?.click()}
        >
          <Paperclip size={18} />
          <span className="om-attach-label">첨부</span>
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
              취소
            </button>
          </div>
        )}
        {!!characters && (
          <div className="om-image-local">
            <span role="status">
              {files?.some((f) => f.name.startsWith('붙여넣은 텍스트'))
                ? '긴 글을 자료로 첨부했습니다. 요청은 입력창에 적어 주세요.'
                : '파일을 눌러 첨부할 텍스트를 확인하세요.'}
            </span>
            <span className="om-file-total">
              {characters.toLocaleString('ko-KR')} / {chatFileCharacters.toLocaleString('ko-KR')}자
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
            <button type="button" aria-label="첨부 오류 닫기" onClick={() => error([])}>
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
          <strong>이번 요청에만 OpenAI로 전송</strong>
          <span>
            {label}
            {files?.length ? ' (파일명·추출한 텍스트)' : ''}
          </span>
        </span>
      </label>
    ),
  };
}
