import { t as tr } from './i18n.ts';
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
        <button
          type="button"
          className="icon"
          onClick={close}
          aria-label={tr('chat.closeFilePreview')}
        >
          <X size={18} />
        </button>
      </DialogTitle>
      <DialogContent dividers>
        {error ? (
          <div role="alert" className="om-preview-info">
            {error}
            <p>{tr('chat.checkThatTheProjectAllowsThisFileSee')}</p>
          </div>
        ) : !rows ? (
          <p role="status" className="om-preview-info">
            {tr('chat.openingFile')}
          </p>
        ) : (
          <>
            <div className="om-preview-info" role="status">
              {tr('chat.currentProjectFileReadOnly')}
              {rows.highlights.size > 1 && tr('chat.citedLines', { count: rows.highlights.size })}
              {file.line &&
                (rows.moved ? (
                  tr('chat.movedReference', { line: file.line, current: rows.moved })
                ) : file.line > rows.lines.length ? (
                  <strong>{tr('chat.missingLine', { line: file.line })}</strong>
                ) : rows.changed ? (
                  <strong>{tr('chat.unavailableLine', { line: file.line })}</strong>
                ) : file.hash ? (
                  tr('chat.matchingLine', { line: file.line })
                ) : (
                  ' · ' + tr('chat.lineNumber', { line: file.line })
                ))}
              {result?.unresolved && (
                <strong>{tr('chat.unresolvedReferences', { count: result.unresolved })}</strong>
              )}
            </div>
            <pre tabIndex={0} aria-label={tr('chat.fileContents')}>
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
        title={tr('chat.filePreview')}
      >
        {piece.path}
        {piece.line ? ' · ' + tr('chat.lineNumber', { line: piece.line }) : ''}
      </button>
    ),
  );
}

export function References({ files, scope }: { files: Citation[][]; scope: Scope }) {
  if (!files.length) return null;
  return (
    <div className="om-references">
      <span>{tr('chat.citedFiles', { count: files.length })}</span>
      {files.map((group) => {
        const name = group[0].path;
        const show = (file: Citation) => scope.open({ ...file, runId: scope.runId });
        return (
          <div key={name}>
            <button
              type="button"
              className="om-file-link"
              onClick={() => show(group[0])}
              title={tr('chat.filePreview')}
            >
              <FileCode2 size={15} aria-hidden="true" />
              {name}
            </button>
            {group.map((file) => (
              <button
                type="button"
                key={file.line}
                onClick={() => show(file)}
                aria-label={tr('chat.openFileLine', { name, line: file.line })}
              >
                {tr('chat.lineNumber', { line: file.line })}
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}
