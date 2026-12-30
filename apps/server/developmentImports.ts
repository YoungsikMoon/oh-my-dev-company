import { posix } from 'node:path';
import ts from 'typescript';
import type { Source } from './analysisPolicy.ts';
import { normalize } from './sourceDiscovery.ts';

const js = /\.[cm]?[jt]sx?$/i;
const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs'];

// Resolve only names in the shared snapshot. This pass does not load a
// project's config, inspect the host filesystem or infer aliases/packages.
function resolveLocal(path: string, request: string, files: Map<string, string>) {
  const target = posix.join(posix.dirname(path), request);
  const guesses = [target];
  if (/\.jsx?$/i.test(target)) {
    guesses.push(target.replace(/\.jsx?$/i, '.ts'), target.replace(/\.jsx?$/i, '.tsx'));
  } else if (/\.[cm]js$/i.test(target)) guesses.push(target.slice(0, -2) + 'ts');
  else if (!js.test(target)) {
    for (const ext of extensions) guesses.push(target + ext, posix.join(target, 'index' + ext));
  }
  for (const guess of guesses) {
    const known = files.get(normalize(guess));
    if (known) return known;
  }
}

export function brokenImports(
  original: Source[],
  current: Source[],
  moved: { from: string; to: string }[],
) {
  const before = new Map(original.map(({ path }) => [normalize(path), path]));
  const after = new Map(current.map(({ path }) => [normalize(path), path]));
  const errors = new Set<string>();
  for (const file of current) {
    if (!js.test(file.path)) continue;
    const origin = moved.find((m) => m.to === file.path)?.from;
    const previous = origin && original.find((s) => s.path === origin);
    const previousImports = previous
      ? new Set(ts.preProcessFile(previous.text, true, true).importedFiles.map((x) => x.fileName))
      : undefined;
    for (const { fileName } of ts.preProcessFile(file.text, true, true).importedFiles) {
      if (!/^\.\.?\//.test(fileName)) continue;
      const request = fileName.split(/[?#]/, 1)[0];
      if (resolveLocal(file.path, request, after)) continue;
      const stale =
        resolveLocal(file.path, request, before) ??
        (origin && previousImports?.has(fileName)
          ? resolveLocal(origin, request, before)
          : undefined);
      if (stale) errors.add('실패 · 이동·삭제 후 상대 경로 확인 · ' + file.path + ' → ' + stale);
      if (errors.size >= 6) return [...errors];
    }
  }
  return [...errors];
}
