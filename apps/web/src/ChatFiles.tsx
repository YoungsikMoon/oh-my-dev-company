import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Dialog, DialogContent, DialogTitle } from '@mui/material';
import { FileCode2, X } from 'lucide-react';
import { api, explain } from './api';
import { fileParts, previewRows, type Citation, type SourcePreview } from './chatFileLinks';
import './chatFiles.css';

type FileRef = Citation & { runId: string };
type Scope = { runId: string; root?: string; open: (file: FileRef) => void };
const Sources = createContext<Scope | null>(null);
export const useSources = () => useContext(Sources);

export function ChatFiles({
  runId,
  root,
  children,
}: {
  runId: string;
  root?: string;
  children: ReactNode;
}) {
  const [selected, set] = useState<FileRef>();
  const scope = useMemo(() => ({ runId, root, open: set }), [runId, root]);
  return (
    <Sources.Provider value={scope}>
      {children}
      {selected && <FilePreview file={selected} close={() => set(undefined)} />}
    </Sources.Provider>
  );
}

function FilePreview({ file, close }: { file: FileRef; close: () => void }) {
  const id = useId();
  const focus = useRef<HTMLSpanElement>(null);
  const [result, setResult] = useState<SourcePreview>();
  const [error, setError] = useState('');
  useEffect(() => {
    const ctrl = new AbortController();
    const params = new URLSearchParams({ path: file.path });
    if (file.line) params.set('line', String(file.line));
    api<SourcePreview>('/runs/' + encodeURIComponent(file.runId) + '/source?' + params, {
      signal: ctrl.signal,
    })
      .then((data) => {
        if (!ctrl.signal.aborted) setResult(data);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(explain(e));
      });
    return () => ctrl.abort();
  }, [file]);
  useEffect(() => {
    if (result) focus.current?.scrollIntoView({ block: 'center' });
  }, [result]);
  const rows = result && previewRows(file, result);
  return (
    <Dialog
      open
      fullWidth
      maxWidth="md"
      onClose={close}
      aria-labelledby={id}
      className="om-preview"
    >
      <DialogTitle id={id}>
        <FileCode2 size={18} aria-hidden="true" />
        <span>{file.path}</span>
        <button type="button" className="icon" onClick={close} aria-label="파일 미리보기 닫기">
          <X size={18} />
        </button>
      </DialogTitle>
      <DialogContent dividers>
        {error ? (
          <div role="alert" className="om-preview-info">
            {error}
            <p>
              프로젝트에서 읽을 수 있는 파일인지 확인하세요. 아직 반영하지 않은 수정은 ‘코드
              변경’에서 볼 수 있습니다.
            </p>
          </div>
        ) : !rows ? (
          <p role="status" className="om-preview-info">
            파일을 여는 중입니다.
          </p>
        ) : (
          <>
            <div className="om-preview-info" role="status">
              현재 프로젝트 파일 · 읽기 전용
              {rows.highlights.size > 1 && ' · 참고 행 ' + rows.highlights.size + '개'}
              {file.line &&
                (rows.moved ? (
                  ' · 보고 당시 ' + file.line + '행이 현재 ' + rows.moved + '행으로 이동했습니다.'
                ) : file.line > rows.lines.length ? (
                  <strong>현재 파일에는 {file.line}행이 없습니다.</strong>
                ) : rows.changed ? (
                  <strong>보고 당시의 {file.line}행을 확인할 수 없습니다.</strong>
                ) : file.hash ? (
                  ' · ' + file.line + '행은 보고 당시와 같습니다.'
                ) : (
                  ' · ' + file.line + '행'
                ))}
              {result?.unresolved && (
                <strong>다른 참고 행 {result.unresolved}개의 위치를 확인할 수 없습니다.</strong>
              )}
            </div>
            <pre tabIndex={0} aria-label="파일 내용">
              {rows.lines.map((text, index) => (
                <span
                  key={index}
                  ref={rows.focus === index + 1 ? focus : undefined}
                  data-referenced={rows.highlights.has(index + 1) || undefined}
                  aria-current={rows.focus === index + 1 ? 'location' : undefined}
                >
                  <i aria-hidden="true">{index + 1}</i>
                  {text}
                  {'\n'}
                </span>
              ))}
            </pre>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function linkedText(text: string, scope: Scope | null, code: boolean) {
  if (!scope) return text;
  return fileParts(text, scope.root, code).map((piece, i) =>
    typeof piece === 'string' ? (
      piece
    ) : (
      <button
        type="button"
        key={i}
        className="om-file-link"
        onClick={() => scope.open({ ...piece, runId: scope.runId })}
        title="파일 미리보기"
      >
        {piece.path}
        {piece.line ? ' · ' + piece.line + '행' : ''}
      </button>
    ),
  );
}

export function References({ files, scope }: { files: Citation[][]; scope: Scope }) {
  if (!files.length) return null;
  return (
    <div className="om-references">
      <span>참고한 파일 {files.length}개</span>
      {files.map((group) => {
        const name = group[0].path;
        const show = (file: Citation) => scope.open({ ...file, runId: scope.runId });
        return (
          <div key={name}>
            <button
              type="button"
              className="om-file-link"
              onClick={() => show(group[0])}
              title="파일 미리보기"
            >
              <FileCode2 size={15} aria-hidden="true" />
              {name}
            </button>
            {group.map((file) => (
              <button
                type="button"
                key={file.line}
                onClick={() => show(file)}
                aria-label={name + ' ' + file.line + '행 열기'}
              >
                {file.line}행
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}
