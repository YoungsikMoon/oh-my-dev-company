import { t as tr } from './i18n.ts';
import { memo, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react';
import type { Run } from '../../../packages/contracts/index.ts';
import { blocks, previewText, replyPreview, reportParagraphs, spans } from './chatMarkdown';
import { linkedText, References, useSources } from './ChatFiles';
import { reportFiles, reportOutline } from './chatFileLinks';
import { readableText } from './readableText';
import { CommitId } from './CommitId';
import './chat.css';

function Code({ text, lang, preview }: { text: string; lang: string; preview: boolean }) {
  const [message, setMessage] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('ok');
    } catch {
      setMessage('failed');
    }
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMessage(''), 3000);
  }
  return (
    <div className="om-code">
      <div>
        <span>{lang || tr('projects.code')}</span>
        {!preview && (
          <button type="button" aria-live="polite" onClick={() => void copy()}>
            {message === 'ok' ? <Check size={13} /> : <Copy size={13} />}
            {tr(
              message === 'ok'
                ? 'chat.copied'
                : message
                  ? 'chat.selectAndCopyManually2'
                  : 'chat.copyCode',
            )}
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
  report,
  reply = false,
  fileLinks = true,
  prose = !!report || reply,
}: {
  text: string;
  collapsible?: boolean;
  runId?: string;
  report?: { title: string; lead?: string; run?: Run };
  reply?: boolean;
  fileLinks?: boolean;
  prose?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const parent = useSources();
  useTranslation();
  const scope = !fileLinks ? null : parent && runId ? { ...parent, runId } : parent;
  const { body: source, files } = scope ? reportFiles(text, scope.root) : { body: text, files: [] };
  const members = report?.run?.settings?.members;
  const evidence = report?.run?.evidence;
  const strip = (value?: string) => (value && scope ? reportFiles(value, scope.root).body : value);
  const {
    main: body,
    assignment,
    details,
    activity,
  } = report
    ? reportOutline(source, report.title, members?.find((m) => m.role === 'qa')?.name, {
        lead: report.lead || members?.find((m) => m.role === 'lead')?.name,
        plan: strip(evidence?.L2 || evidence?.L),
        review: strip(evidence?.Q2 || evidence?.Q),
      })
    : { main: source };
  const compact = reply ? readableText(body) : { text: body, ids: [] };
  const preview = !collapsible
    ? compact.text
    : reply
      ? replyPreview(compact.text)
      : previewText(compact.text, prose);
  const long = preview !== compact.text;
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
    <div
      className={prose ? 'om-markdown om-report-text' : 'om-markdown'}
      data-reply={reply || undefined}
    >
      {blocks(collapsed ? preview : compact.text).map((b, i) => {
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
            if (prose)
              return reportParagraphs(b.text).map((part, j) => (
                <p key={i + '-' + j}>{inline(part)}</p>
              ));
            return <p key={i}>{inline(b.text)}</p>;
        }
      })}
      {compact.ids.length > 0 && (
        <details className="report-original">
          <summary>{tr('tasks.technical')}</summary>
          <div className="report-identifiers">
            {compact.ids.map((id) => (
              <CommitId key={id} id={id} />
            ))}
          </div>
          <div className="report-raw">{body}</div>
        </details>
      )}
      {long && (
        <button
          type="button"
          className="om-expand"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          {open ? tr('chat.collapse') : reply ? tr('chat.viewFullAnswer') : tr('chat.showMore')}
        </button>
      )}
      {[
        [tr('chat.qaReview'), details],
        [tr('chat.assignment'), assignment],
        [tr('chat.teamAndRunHistory'), activity],
      ].map(
        ([label, value]) =>
          value && (
            <details className="om-review-details" key={label}>
              <summary>{label}</summary>
              <Markdown text={value} runId={runId} collapsible={false} prose />
            </details>
          ),
      )}
      {scope && <References scope={scope} files={files} />}
    </div>
  );
});
import { useTranslation } from 'react-i18next';
