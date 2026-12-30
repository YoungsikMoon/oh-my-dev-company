// Deliberately small Markdown subset. URLs, images and HTML remain text even in tool output.
export type Block =
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'quote' | 'text'; text: string }
  | { kind: 'list'; items: string[]; start?: number }
  | { kind: 'table'; headings: string[]; rows: string[][] }
  | { kind: 'rule' };

const fence = /^ {0,3}(`{3,}|~{3,})\s*([^\s`~]*)/;
const heading = /^ {0,3}(#{1,6})\s+(.+)/;
const bullet = /^\s*(?:[-*+•]|\d{1,6}[.)])\s+(.+)/;
const quote = /^ {0,3}> ?/;
const rule = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());
function tableAt(lines: string[], i: number) {
  if (!lines[i].includes('|') || !lines[i + 1]?.includes('|')) return false;
  const columns = cells(lines[i + 1]);
  return (
    columns.length > 1 &&
    columns.every((c) => /^:?-{3,}:?$/.test(c)) &&
    cells(lines[i]).length === columns.length
  );
}

export function blocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const result: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const open = fence.exec(line);
    const title = heading.exec(line);
    const item = bullet.exec(line);
    if (open) {
      const code: string[] = [];
      i++;
      while (i < lines.length) {
        const next = lines[i++];
        const trimmed = next.trim();
        if (trimmed.startsWith(open[1]) && [...trimmed].every((c) => c === open[1][0])) break;
        code.push(next);
      }
      result.push({ kind: 'code', lang: open[2].slice(0, 40), text: code.join('\n') });
    } else if (title) {
      result.push({ kind: 'heading', level: title[1].length, text: title[2] });
      i++;
    } else if (rule.test(line)) {
      result.push({ kind: 'rule' });
      i++;
    } else if (tableAt(lines, i)) {
      const headings = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (lines[i]?.includes('|')) rows.push(cells(lines[i++]));
      result.push({ kind: 'table', headings, rows });
    } else if (item) {
      const number = /^\s*(\d+)/.exec(line);
      const items = [item[1]];
      i++;
      while (i < lines.length) {
        const next = bullet.exec(lines[i]);
        if (!next || !!number !== /^\s*\d/.test(lines[i])) break;
        items.push(next[1]);
        i++;
      }
      result.push({ kind: 'list', items, start: number ? Number(number[1]) : undefined });
    } else if (quote.test(line)) {
      const parts: string[] = [];
      while (i < lines.length && quote.test(lines[i])) parts.push(lines[i++].replace(quote, ''));
      result.push({ kind: 'quote', text: parts.join('\n') });
    } else {
      const parts = [lines[i++]];
      while (i < lines.length) {
        const next = lines[i];
        if (
          !next.trim() ||
          fence.test(next) ||
          heading.test(next) ||
          bullet.test(next) ||
          quote.test(next) ||
          rule.test(next) ||
          tableAt(lines, i)
        )
          break;
        parts.push(next);
        i++;
      }
      result.push({ kind: 'text', text: parts.join('\n') });
    }
  }
  return result;
}

export function spans(line: string) {
  const pieces: { kind: 'code' | 'strong' | 'italic' | 'strike' | 'text'; text: string }[] = [];
  const inline = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\*([^*\n]+)\*/g;
  let pos = 0;
  for (const hit of line.matchAll(inline)) {
    if (hit.index > pos) pieces.push({ kind: 'text', text: line.slice(pos, hit.index) });
    pieces.push({
      kind: hit[1] ? 'code' : hit[2] ? 'strong' : hit[3] ? 'strike' : 'italic',
      text: hit[1] || hit[2] || hit[3] || hit[4],
    });
    pos = hit.index + hit[0].length;
  }
  if (pos < line.length) pieces.push({ kind: 'text', text: line.slice(pos) });
  return pieces;
}

// A reply points back to the original message. Keep its first useful line short
// and readable without turning Markdown (including links) into interactive HTML.
export function quotePreview(text: string) {
  for (const raw of text.split('\n', 12)) {
    const line = raw.trim();
    if (!line || rule.test(line) || fence.test(line)) continue;
    const title = heading.exec(line)?.[2] ?? line.replace(quote, '');
    return spans(title)
      .map((part) => (part.kind === 'strike' ? '~~' + part.text + '~~' : part.text))
      .join('');
  }
  return '';
}

// Work only on plain paragraphs after Markdown parsing. Keep code, links,
// inline emphasis, filenames, versions and numeric values intact.
export function reportParagraphs(text: string) {
  if (text.length < 100) return [text];
  return text.split('\n').flatMap((line) => {
    const prose = line.replace(/^\*\*[^*]+\*\*\s*/, '');
    if (line.length < 100 || /[\x60*~]|https?:\/\/|\]\(/.test(prose)) return [line];
    const paragraphs: string[] = [];
    let start = 0;
    let sentences = 0;
    for (const match of prose.matchAll(/[가-힣][.!?] +(?=\S)/g)) {
      const end = line.length - prose.length + match.index + match[0].length;
      sentences++;
      if (start && sentences < 2 && end - start < 75 && line[end] !== '[') continue;
      paragraphs.push(line.slice(start, end).trimEnd());
      start = end;
      sentences = 0;
    }
    paragraphs.push(line.slice(start));
    return paragraphs;
  });
}

export function previewText(text: string, prose = false) {
  const firstLines = text.split('\n', 12).join('\n');
  const preview = [...firstLines.slice(0, 721)].slice(0, 720).join('');
  if (preview.length === text.length) return text;
  if (prose && preview.length < firstLines.length) {
    // Avoid cutting through a sentence at the end of a long paragraph.
    const boundary = preview.search(/[가-힣][.!?] [^.!?\n]{1,160}$/);
    if (boundary >= 0) return preview.slice(0, boundary + 2) + ' …';
  }
  return preview.trimEnd() + '…';
}

// Prefer a complete thought above the fold. Fall back to the standard preview
// for code, tables and inline markup if there is no safe paragraph break.
export function replyPreview(text: string) {
  const first = text.split('\n', 9).join('\n');
  if (first.length === text.length && text.length <= 520) return text;
  const start = first.slice(0, 460);
  const boundary = start.lastIndexOf('\n\n');
  if (
    boundary >= 60 &&
    !start
      .slice(0, boundary)
      .split('\n')
      .some((line) => fence.test(line))
  )
    return start.slice(0, boundary).trimEnd();
  if (!/[\x60*~|]|https?:\/\/|\]\(/.test(start)) {
    const end = start.search(/[가-힣][.!?](?=\s)[^.!?]*$/);
    if (end >= 60) return start.slice(0, end + 2);
  }
  return previewText(text, true);
}
