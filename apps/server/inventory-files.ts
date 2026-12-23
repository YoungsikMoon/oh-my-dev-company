import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { isAbsolute, join, parse, sep } from 'node:path';
import { sourceExtension as source, reserved } from '../../packages/contracts/sourceNames.ts';

const windows = process.platform === 'win32';
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function invalidFile(
  message = '안전하게 읽을 수 있는 로컬 UTF-8 파일을 확인해 주세요.',
): never {
  throw Object.assign(new Error(message), { statusCode: 422 });
}

function validPart(name: string) {
  return (
    !!name &&
    name === name.trim() &&
    !/[\x00-\x1f\x7f<>:"|?*\\/]|[ .]$/.test(name) &&
    !/^(con(in\$|out\$)?|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name)
  );
}

// Roots come only from a registered folder or a server-owned home setting.
export function localRoot(root: string) {
  if (!isAbsolute(root) || (windows && !/^[a-z]:[\\/]/i.test(root)) || /^[/\\]{2}/.test(root))
    invalidFile();
  let dir = parse(root).root;
  const parts = root
    .slice(dir.length)
    .split(windows ? /[\\/]/ : sep)
    .filter(Boolean);
  if (!parts.length || parts.some((part) => !validPart(part))) invalidFile();
  for (const part of parts) {
    dir = join(dir, part);
    if (!lstatSync(dir).isDirectory()) invalidFile();
  }
  // Windows can return an 8.3 path for the OS temp directory.
  return realpathSync.native(dir);
}

export function checkedPath(root: string, path: string, directory = false) {
  const parts = path.split('/');
  if (parts.length > 32 || parts.some((part) => !validPart(part))) invalidFile();
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (!info) return null;
    if (directory || index < parts.length - 1) {
      if (!info.isDirectory()) invalidFile();
    } else if (!info.isFile() || info.nlink !== 1) invalidFile();
  }
  const real = realpathSync.native(current);
  if (windows ? real.toLowerCase() !== current.toLowerCase() : real !== current) invalidFile();
  return current;
}

// A path check alone is insufficient if a file was replaced before open.
export function textFile(root: string, path: string, limit: number) {
  const target = checkedPath(root, path);
  if (!target) return null;
  const before = lstatSync(target);
  if (!before.isFile() || before.nlink !== 1 || before.size > limit) invalidFile();
  const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const file = fstatSync(fd);
    if (
      !file.isFile() ||
      file.nlink !== 1 ||
      file.dev !== before.dev ||
      file.ino !== before.ino ||
      file.size > limit ||
      checkedPath(root, path) !== target
    )
      invalidFile();
    const bytes = Buffer.alloc(file.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) invalidFile();
      offset += count;
    }
    const after = fstatSync(fd);
    if (after.size !== file.size || after.mtimeMs !== file.mtimeMs || bytes.includes(0))
      invalidFile();
    return decoder.decode(bytes);
  } finally {
    closeSync(fd);
  }
}

export function sensitive(text: string) {
  const credential =
    /-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|Bearer\s+[a-z0-9._~-]{8,})|:\/\/[^\s/:]+:[^\s/]+@/i;
  const assignment =
    /(?:api[_-]?key|access[_-]?key|secret|password|passwd|authorization|token)["']?\s*[:=]\s*["'][^"'\r\n]+/i;
  const plain =
    /^\s*[\w.-]*(?:api[_-]?key|secret|password|passwd|token)\s*[:=]\s*[\w+./-]{6,}\s*$/im;
  return credential.test(text) || assignment.test(text) || plain.test(text);
}

function usable(text: string | null) {
  if (!text?.trim() || sensitive(text)) invalidFile();
  return text.replace(/^\uFEFF/, '');
}

export function readGuides(root: string): { path: string; text: string }[] {
  try {
    const dir = localRoot(root);
    for (const path of ['AGENTS.override.md', 'AGENTS.md']) {
      const file = textFile(dir, path, 32 * 1024);
      if (file?.trim()) return [{ path, text: usable(file) }];
    }
    return [];
  } catch {
    invalidFile('프로젝트 지침의 경로, 크기(32 KiB), UTF-8 형식과 민감 정보를 확인해 주세요.');
  }
}

export { reserved };

export function normalizeSourcePath(path: string) {
  return path.replaceAll('\\', '/');
}

export function readSources(
  root: string,
  paths: string[],
  expanded = false,
): { path: string; text: string }[] {
  // The worker can add up to four reviewed modules to a 24-file selection.
  const count = expanded ? 28 : 8;
  const kib = expanded ? 96 : 48;
  if (!Array.isArray(paths) || paths.length > count)
    invalidFile('자료는 최대 ' + count + '개까지 선택해 주세요.');
  let remaining = kib * 1024;
  const seen = new Set<string>();
  try {
    const dir = localRoot(root);
    return paths.map((raw) => {
      if (typeof raw !== 'string' || raw.length > 512) invalidFile();
      const path = normalizeSourcePath(raw);
      const key = windows ? path.toLowerCase() : path;
      if (
        !source.test(path) ||
        seen.has(key) ||
        path.split('/').some((part) => !part || part.startsWith('.') || reserved.test(part))
      )
        invalidFile();
      seen.add(key);
      const file = textFile(dir, path, Math.min(remaining, 48 * 1024));
      if (file === null) invalidFile();
      const text = usable(file);
      remaining -= Buffer.byteLength(file);
      return { path, text };
    });
  } catch {
    invalidFile(
      '프로젝트 안의 UTF-8 소스·문서만 선택해 주세요(합계 ' +
        kib +
        ' KiB 이하). 숨김 파일, 링크와 민감 자료는 제외합니다.',
    );
  }
}
