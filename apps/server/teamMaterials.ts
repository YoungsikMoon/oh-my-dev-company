import { posix } from 'node:path';
import type { Source } from './analysisPolicy.ts';
import { imports, isTest, normalize } from './sourceDiscovery.ts';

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
  if (targets.some((p) => !paths.has(normalize(p)) || !request.includes(normalize(p))))
    return available;
  // A lead can demand additional reading, never manufacture a narrower
  // owner target. Preserve any module named explicitly in the assignment.
  const mentions = request + ' ' + normalize(assignment);
  const keep = new Set([...targets, ...required]);
  const links = new Map<string, Set<string>>();
  for (const file of available) {
    // Unknown languages, dynamic dependencies and ambiguous resolution
    // cannot be classified as independent with this JS/TS import index.
    if (
      !/\.[jt]sx?$/i.test(file.path) ||
      /\b(?:require|import)\s*\(|\b(?:import|from)\s*["'](?!\.)|\b(?:declare\s+global|globalThis)\b/.test(
        file.text,
      ) ||
      (file.text.match(/\b(?:from|import)\s*["']/g)?.length ?? 0) > 80
    )
      return available;
    const { path } = file;
    if (
      isTest(path) ||
      /\.d\.ts$/i.test(path) ||
      !/^\s*(?:import|export)\b/m.test(file.text) ||
      mentions.includes(normalize(posix.basename(path)))
    )
      keep.add(path);
    links.set(path, imports(file, paths));
  }
  // Preserve both imported modules and callers, including tests and every
  // file a contributor saw when constructing the final independent QA input.
  for (const [from, to] of links) for (const path of to) links.get(path)?.add(from);
  for (const path of keep) for (const related of links.get(path) ?? []) keep.add(related);
  const rest = available.filter((s) => !keep.has(s.path));
  if (rest.reduce((n, s) => n + Buffer.byteLength(s.text), 0) < 4096) return available;
  return available.filter((s) => keep.has(s.path));
}
