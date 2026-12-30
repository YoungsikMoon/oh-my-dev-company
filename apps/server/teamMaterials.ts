import { posix } from 'node:path';
import type { Source } from './analysisPolicy.ts';
import { imports, isTest, normalize } from './sourceDiscovery.ts';

export type MaterialMeter = { sourceBytes: number; savedBytes: number };

// Each call stands alone. Never reference another turn, a different source
// version, a deleted file or a different category of instructions. The input
// objects are still used verbatim for citation checking and edit validation.
export function numberedSources(sources: Source[], meter?: MaterialMeter, removed: string[] = []) {
  const seen = new Map<string, { path: string; body: string }>();
  return sources.map(({ path, text }) => {
    const deleted = removed.includes(path);
    const heading = (deleted ? '삭제 전 자료 ' : '자료 ') + path + '\n';
    const first = deleted ? undefined : seen.get(text);
    if (!first) {
      const body = text
        .split(/\r?\n/)
        .map((line, i) => i + 1 + ' | ' + line)
        .join('\n');
      if (!deleted) seen.set(text, { path, body });
      return heading + body;
    }
    const same = JSON.stringify(first.path) + '와 본문·행 동일. 인용·수정 경로는 별도.';
    const saved = Buffer.byteLength(first.body) - Buffer.byteLength(same);
    if (saved <= 0) return heading + first.body;
    if (meter) {
      meter.sourceBytes -= Buffer.byteLength(text);
      meter.savedBytes += saved;
    }
    return heading + same;
  });
}

export const omittedGuidance =
  'omittedReadOnly는 직접 연결이 확인되지 않아 본문을 제외한 읽기 전용 파일입니다. 미검증으로 표시하고 필수라면 blocked로 보고하세요.\n';

// Only discard a *scope hint* for a whole, declarative read-only file list.
// The verbatim restriction still goes to every participant. This never changes
// permissions, instructions, review history, import closure or test selection.
// Keep unknown wording and requests to consult the same file elsewhere.
export function materialHints(restrictions: string) {
  return restrictions
    .split(/(?:[.!?](?=\s|$)|[\r\n;])/u)
    .filter((part) => {
      const line = part.trim();
      if (!/(?:읽기\s*전용|read[- ]?only)/i.test(line)) return true;
      if (line.includes('#')) return true;
      const tokens = line.replace(/(?:[\p{L}\p{N}_./-]+)\.[jt]sx?\b/giu, '#');
      const list = tokens
        .replace(/^(?:(?:선택|지정|명시|허용)한 )?파일만 (?:수정|변경)하고\s+/, '')
        .replace(/^(?:read[- ]?only|읽기\s*전용)\s*:\s*/i, '')
        .replace(
          /(?:은|는|을|를)?\s*(?:읽기\s*전용(?:입니다|으로 유지)?|(?:are |is )?read[- ]?only)$/i,
          '',
        );
      return !/^#(?:\s*(?:,|와|과|및|and|·)\s*#)*$/iu.test(list);
    })
    .join(' ');
}

// Read hints may name just a module, including after a directory separator.
// Edit targets require the full path. A Korean particle may follow the extension.
function mentionsFile(text: string, path: string, basename = false) {
  if (!path) return false;
  const prefix = basename ? /[\p{L}\p{M}\p{N}_@+.-]$/u : /[\p{L}\p{M}\p{N}_@+./-]$/u;
  for (let at = text.indexOf(path); at >= 0; at = text.indexOf(path, at + 1)) {
    if (prefix.test(text.slice(0, at))) continue;
    if (!/^(?:[\w/@+-]|\.\w)/.test(text.slice(at + path.length))) return true;
  }
  return false;
}

// A filename in an owner instruction is a hint, never a grant. Only work
// within the already validated assignment. Do not shorten individual files:
// line numbers, quotes, edit anchors and verification must agree.
export function focusMaterials(
  available: Source[],
  task: string,
  targets: string[],
  required: Iterable<string>,
  assignment = '',
) {
  if (available.length < 2 || !targets.length) return available;
  const paths = new Map(available.map((s) => [normalize(s.path), s.path]));
  const request = normalize(task.replaceAll('\\', '/'));
  for (const target of targets) {
    const path = normalize(target);
    if (!paths.has(path) || !mentionsFile(request, path)) return available;
  }
  // A lead can demand additional reading, never manufacture a narrower
  // owner target. Preserve any module named explicitly in the assignment.
  const mentions = request + ' ' + normalize(assignment.replaceAll('\\', '/'));
  const keep = new Set([...targets, ...required]);
  const links = new Map<string, Set<string>>();
  let unresolved = false;
  for (const file of available) {
    // Unknown languages, dynamic dependencies and ambiguous resolution
    // cannot be classified as independent with this JS/TS import index.
    const count = file.text.match(/\b(?:from|import)\s*["']/g)?.length ?? 0;
    if (
      !/\.[jt]sx?$/i.test(file.path) ||
      /\b(?:require|import)\s*\(|\b(?:import|from)\s*["'](?!\.)|\b(?:declare\s+global|globalThis)\b/.test(
        file.text,
      ) ||
      /\b(?:import|from|require)\s*\/|\/\/\/\s*<reference\b/.test(file.text) ||
      /\b(?:import|from)\s*["'](?:[^"'\r\n]{301}|[^"'\r\n]*[?#\\%])/.test(file.text) ||
      count > 80
    )
      return available;
    const { path } = file;
    if (
      isTest(path) ||
      /\.d\.ts$/i.test(path) ||
      !/^\s*(?:import|export)\b/m.test(file.text) ||
      mentionsFile(mentions, normalize(posix.basename(path)), true)
    )
      keep.add(path);
    const importsHere = imports(file, paths, 'review');
    if (importsHere.size < count) unresolved = true;
    links.set(path, importsHere);
  }
  // Preserve both imported modules and callers, including tests and every
  // file a contributor saw when constructing the final independent QA input.
  for (const [from, to] of links) for (const path of to) links.get(path)?.add(from);
  for (const path of keep) for (const related of links.get(path) ?? []) keep.add(related);
  const rest = available.filter((s) => !keep.has(s.path));
  if (!rest.length) return available;
  // Count only distinct omitted bodies. Keep small modules when the required
  // omission notice and path list would cost as much as the content.
  const bodies = new Set(rest.map((s) => s.text));
  for (const s of available) if (keep.has(s.path)) bodies.delete(s.text);
  const overhead = omittedGuidance + JSON.stringify({ omittedReadOnly: rest.map((s) => s.path) });
  // For unresolved imports keep the original conservative 4 KiB floor.
  const bytes = [...bodies].reduce((n, text) => n + Buffer.byteLength(text), 0);
  if (bytes <= Buffer.byteLength(overhead) || (unresolved && bytes < 4096)) return available;
  return available.filter((s) => keep.has(s.path));
}
