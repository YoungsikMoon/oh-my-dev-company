import { t as tr } from './i18n.ts';
import { sourceExtension as extension, reserved } from '../../../packages/contracts/sourceNames.ts';
export type Citation = { path: string; line?: number; hash?: string };
export type LinkPart = string | Citation;
export type SourcePreview = {
  path: string;
  text: string;
  lineHash?: string;
  locations?: Record<string, number>;
  relatedLines?: number[];
  unresolved?: number;
};

export function previewRows(file: Citation, source: SourcePreview) {
  const lines = source.text.split(/\r?\n/);
  const changed = !!file.hash && file.hash !== source.lineHash;
  const moved = changed && file.hash ? source.locations?.[file.hash] : undefined;
  const selected = moved ?? file.line;
  const highlights = new Set(source.relatedLines);
  // When the selected quote no longer matches, scroll to its old position for
  // context without presenting the replacement code as a verified citation.
  if (selected && selected <= lines.length && (!changed || moved)) highlights.add(selected);
  const focus = selected && selected <= lines.length ? selected : highlights.values().next().value;
  return { lines, changed, moved, focus, highlights };
}

function source(value: string, root?: string): Citation | undefined {
  const match = /^(.*?)(?::([1-9]\d{0,6})(?::\d+)?|#L([1-9]\d{0,6}))?$/.exec(value.trim());
  if (!match) return;
  let path = match[1].replaceAll('\\', '/');
  const base = root?.replaceAll('\\', '/').replace(/\/+$/, '');
  if (
    base &&
    (path.startsWith(base + '/') ||
      (/^[a-z]:/i.test(base) && path.toLowerCase().startsWith(base.toLowerCase() + '/')))
  )
    path = path.slice(base.length + 1);
  path = path.replace(/^\.\//, '');
  if (
    !path ||
    path.length > 512 ||
    /[:<>"|?*#%\x00-\x1f]/.test(path) ||
    path.split('/').some((p) => !p || p.startsWith('.') || reserved.test(p) || p !== p.trim()) ||
    !extension.test(path)
  )
    return;
  const line = Number(match[2] || match[3]);
  return line ? { path, line } : { path };
}

// Only extract the worker's standalone path:line · short digest records.
// The stored report, code samples and arbitrary hexadecimal text are untouched.
export function reportFiles(text: string, root?: string) {
  const files = new Map<string, Citation[]>();
  const lines: string[] = [];
  let fence = '';
  for (const row of text.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(row)?.[1];
    if (marker && !fence) fence = marker;
    else if (marker && marker.startsWith(fence) && row.trim() === marker) fence = '';
    const match = !fence && /^(.{1,520}:\d{1,7})\s+·\s+([0-9a-f]{10})\s*$/i.exec(row);
    if (match) {
      const file = source(match[1], root);
      if (file?.line) {
        const group = files.get(file.path) ?? [];
        if (!group.some((f) => f.line === file.line)) group.push({ ...file, hash: match[2] });
        files.set(file.path, group);
        continue;
      }
    }
    lines.push(row);
  }
  return {
    body: lines.join('\n'),
    files: [...files.values()].map((group) => group.sort((a, b) => a.line! - b.line!)),
  };
}

type Outline = { main: string; assignment?: string; details?: string; activity?: string };

// Only fold recognized successful reports. Use the exact saved evidence, since
// the original report has no separator between the QA reply and scope warnings.
export function reportOutline(
  body: string,
  title: string,
  reviewer?: string,
  record?: { lead?: string; plan?: string; review?: string },
): Outline {
  const english =
    body.startsWith('[Codex isolated development · Reviewed] ') ||
    body.startsWith('[Codex read-only · Reviewed] ');
  const dev = body.startsWith(
    (english ? '[Codex isolated development · Reviewed] ' : '[Codex 격리 개발 · 검토 완료] ') +
      title +
      '\n',
  );
  if (
    !dev &&
    !body.startsWith(
      (english ? '[Codex read-only · Reviewed] ' : '[Codex 읽기 전용 · 검토 완료] ') + title + '\n',
    )
  )
    return { main: body };
  let main = body.slice(body.indexOf('\n') + 1);
  const result: Outline = { main };
  const history = english ? '\n\n### Execution record\n' : '\n\n### 실행 기록\n';
  const at = main.lastIndexOf(history + (english ? 'Assignee · ' : '담당 · '));
  if (
    at > 0 &&
    /\n(?:총 작업 시간 \d+초 · AI 요금은 |Elapsed time · \d+ s · AI costs are )[^\n]+$/.test(main)
  ) {
    result.activity = main.slice(at + history.length);
    main = main.slice(0, at);
  } else if (record?.lead && record.plan) {
    const plan = record.lead + ' · ' + record.plan;
    if (main.startsWith(plan + '\n') && main.length > plan.length + 1) {
      result.assignment = plan;
      main = main.slice(plan.length + 1);
    }
  }
  if (reviewer) {
    const prefix = reviewer + ' · ';
    const review = record?.review && prefix + record.review;
    const start = main.lastIndexOf('\n' + (review || prefix));
    if (start > 0) {
      const end = review ? start + 1 + review.length : main.indexOf('\n', start + 1);
      const tail = main.slice(end);
      // With no evidence, only fold a single legacy line directly before a usage count.
      if (
        review
          ? !tail || tail.startsWith('\n')
          : /^\n(?:선택한 소스 \d+개 정적 분석 · |업무 지시 기반 분석 · )?\d+턴 · /.test(tail)
      ) {
        result.details = main.slice(start + 1, end);
        main = main.slice(0, start).trimEnd() + tail;
      }
    }
  }
  if (dev)
    main = main.replace(
      /(^|\n)(?:작업본 커밋 [\da-f]{40,64} · 대표 승인 전까지 원본 변경 없음|Workspace commit [\da-f]{40,64} · Original unchanged pending owner approval)(?=\n|$)/,
      tr('chat.value1savedInTheWorkingCopyTheSourceRemains'),
    );
  result.main = main;
  return result;
}

// Only link locally resolvable paths. Never create a browser URL from message content.
export function fileParts(text: string, root?: string, code = false): LinkPart[] {
  if (code && !/[=<>]/.test(text)) {
    const file = source(text, root);
    if (
      file &&
      !/\s/.test(file.path.split('/')[0]) &&
      (!text.includes(' ') || text.includes('/') || text.includes('\\'))
    )
      return [file];
  }
  const parts: LinkPart[] = [];
  const candidates =
    /(^|[\s('"\[{“‘·])(?:\[([^\]\n]{1,160})\]\(([^()\n]{1,540})\)|((?:[A-Za-z]:[\\/])?[\p{L}\p{N}_@.\/\\-]{1,512}\.[a-zA-Z][a-zA-Z0-9]{0,11}(?::\d{1,7}(?::\d+)?|#L\d{1,7})?))(?=$|[\s.,;!?'")\]}’”·]|에서|을|를|의|에|와|과|은|는|이|가)/gu;
  let last = 0;
  for (const hit of text.matchAll(candidates)) {
    const file = source(hit[3] ?? hit[4], root);
    if (!file) continue;
    const pos = hit.index + hit[1].length;
    if (pos > last) parts.push(text.slice(last, pos));
    parts.push(file);
    last = hit.index + hit[0].length;
  }
  if (!parts.length) return [text];
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
