import { memo, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react';
import { blocks, previewText, spans } from './chatMarkdown';
import { linkedText, References, useSources } from './ChatFiles';
import { reportFiles, reportOutline } from './chatFileLinks';
import './chat.css';

function Code({ text, lang, preview }: { text: string; lang: string; preview: boolean }) {
  const [message, setMessage] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('복사됨');
    } catch {
      setMessage('직접 선택해 복사해 주세요');
    }
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMessage(''), 3000);
  }
  return (
    <div className="om-code">
      <div>
        <span>{lang || '코드'}</span>
        {!preview && (
          <button type="button" aria-live="polite" onClick={() => void copy()}>
            {message === '복사됨' ? <Check size={13} /> : <Copy size={13} />}
            {message || '코드 복사'}
          </button>
        )}
      </div>
      <pre tabIndex={0}>
        <code>{text}</code>
      </pre>
    </div>
  );
}

export const Markdown = memo(function Markdown({
  text,
  collapsible = true,
  runId,
  reportTitle,
  reviewer,
}: {
  text: string;
  collapsible?: boolean;
  runId?: string;
  reportTitle?: string;
  reviewer?: string;
}) {
  const [open, setOpen] = useState(false);
  const parent = useSources();
  const scope = parent && runId ? { ...parent, runId } : parent;
  const { body: source, files } = scope ? reportFiles(text, scope.root) : { body: text, files: [] };
  const { main: body, details } = reportTitle
    ? reportOutline(source, reportTitle, reviewer)
    : { main: source, details: undefined };
  const preview = collapsible ? previewText(body) : body;
  const long = preview !== body;
  const collapsed = long && !open;
  function inline(content: string) {
    return spans(content).map(({ kind, text }, index) => {
      const value = linkedText(text, scope, kind === 'code');
      if (kind === 'code') return <code key={index}>{value}</code>;
      if (kind === 'strong') return <strong key={index}>{value}</strong>;
      if (kind === 'italic') return <em key={index}>{value}</em>;
      if (kind === 'strike') return <del key={index}>{value}</del>;
      return value;
    });
  }
  return (
    <div className="om-markdown">
      {blocks(collapsed ? preview : body).map((b, i) => {
        switch (b.kind) {
          case 'code':
            return <Code key={i} text={b.text} lang={b.lang} preview={collapsed} />;
          case 'heading':
            return (
              <div role="heading" key={i} aria-level={Math.min(6, b.level + 2)}>
                {inline(b.text)}
              </div>
            );
          case 'quote':
            return <blockquote key={i}>{inline(b.text)}</blockquote>;
          case 'rule':
            return <hr key={i} />;
          case 'list': {
            const List = b.start === undefined ? 'ul' : 'ol';
            return (
              <List key={i} start={b.start}>
                {b.items.map((entry, j) => (
                  <li key={j}>{inline(entry)}</li>
                ))}
              </List>
            );
          }
          case 'table':
            return (
              <div className="om-table" tabIndex={0} key={i}>
                <table>
                  <thead>
                    <tr>
                      {b.headings.map((col, j) => (
                        <th key={j}>{inline(col)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, j) => (
                      <tr key={j}>
                        {row.map((cell, k) => (
                          <td key={k}>{inline(cell)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          default:
            return <p key={i}>{inline(b.text)}</p>;
        }
      })}
      {long && (
        <button
          type="button"
          className="om-expand"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />} {open ? '접기' : '전체 보기'}
        </button>
      )}
      {details && (
        <details className="om-review-details">
          <summary>품질 검토 내용</summary>
          <Markdown text={details} runId={runId} collapsible={false} />
        </details>
      )}
      {scope && <References scope={scope} files={files} />}
    </div>
  );
});
