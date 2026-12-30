import {
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  unlinkSync,
  writeSync,
  writeFileSync,
} from 'node:fs';
import { join, posix } from 'node:path';
import type { Source } from './analysisPolicy.ts';
import type { Development } from './development.ts';
import { checkedPath, localRoot, sensitive } from './inventory-files.ts';
import { reject } from './projects.ts';
import { isCheckFile, permittedAddition, permittedOperation } from './sourceDiscovery.ts';

export type Edit = { path: string; before: string; after: string; operation?: string; to?: string };
export const editPaths = (edit: Edit) => (edit.to ? [edit.path, edit.to] : [edit.path]);

function addTarget(
  dev: Development,
  next: Source[],
  additions: string[],
  path: string,
  text: string,
) {
  const key = path.normalize('NFC').toLowerCase();
  if (
    !permittedAddition(path, dev.paths, dev.folders, dev.fileOperations) ||
    additions.length >= 4 ||
    [...dev.original, ...next].some((s) => s.path.normalize('NFC').toLowerCase() === key) ||
    typeof text !== 'string' ||
    !text.trim() ||
    text.includes('\0') ||
    sensitive(text) ||
    Buffer.byteLength(text) > 48 * 1024 ||
    checkedPath(localRoot(dev.root), path) ||
    checkedPath(localRoot(dev.dir), path)
  )
    reject('새 파일의 위치, 이름과 내용을 확인해 주세요. 기존 파일은 덮어쓸 수 없습니다.', 409);
  next.push({ path, text });
  additions.push(path);
}

export function proposeEdits(dev: Development, edits: unknown) {
  if (!Array.isArray(edits) || !edits.length || edits.length > 16)
    reject('선택한 파일의 구체적인 수정이 필요합니다.');
  const next = dev.sources.map((s) => ({ ...s }));
  const additions = [...dev.added],
    removed = [...dev.removed],
    moved = [...dev.moved];
  for (const edit of edits) {
    if (
      typeof edit?.path !== 'string' ||
      typeof edit.before !== 'string' ||
      typeof edit.after !== 'string'
    )
      reject('편집할 경로와 내용을 확인해 주세요.');
    const { path, before, after, operation, to } = edit;
    if (path.toLowerCase() === 'omdc.qa.json')
      reject('브라우저 QA 설정은 업무에서 변경할 수 없습니다.', 409);
    const file = next.find((s) => s.path === path);
    if (dev.protectChecks && file && isCheckFile(path))
      reject('자동 보완에서 기존 테스트와 검사 설정을 변경할 수 없습니다.', 409);
    if (dev.fileOperations) {
      if (
        !['replace', 'delete', 'move', 'create'].includes(operation) ||
        (operation === 'move' ? typeof to !== 'string' || !to : to !== '')
      )
        reject('편집 작업과 대상 경로를 확인해 주세요.');
      if (operation === 'delete' || operation === 'move') {
        if (
          !file ||
          before !== '' ||
          after !== '' ||
          removed.length >= 4 ||
          !permittedOperation(path, dev.folders, true) ||
          (/\.rs$/i.test(path) &&
            /#\s*\[\s*(?:[a-z_]\w*::)*test\b|#\s*\[\s*cfg\s*\([^)]*\btest\b/i.test(file.text)) ||
          !dev.original.some((s) => s.path === path && s.text === file.text)
        )
          reject('허용 폴더에서 선택한 기존 일반 소스만 삭제·이동할 수 있습니다.', 409);
        if (operation === 'move') {
          if (isCheckFile(to) || posix.extname(to) !== posix.extname(path))
            reject('이동할 때는 소스 형식과 검사 범위를 유지해야 합니다.', 409);
          addTarget(dev, next, additions, to, file.text);
          moved.push({ from: path, to });
        }
        removed.push(path);
        next.splice(next.indexOf(file), 1);
        continue;
      }
      if ((operation === 'create') === !!file)
        reject('새 경로와 기존 수정 경로를 구분해 주세요.', 409);
    } else if (operation !== undefined || to !== undefined)
      reject('파일 작업 권한이 필요합니다.', 409);
    if (!file && before === '' && dev.folders.length) {
      addTarget(dev, next, additions, path, lf(after));
      continue;
    }
    if (!file || !before.trim() || before === after || after.includes('\0'))
      reject('선택한 범위에서만 원문을 교체할 수 있습니다.');
    const text = lf(file.text),
      anchor = lf(before);
    if (text.split(anchor).length !== 2) reject('수정할 원문을 한 곳으로 특정할 수 없습니다.', 409);
    const updated = text.replace(anchor, () => lf(after));
    if (!updated.trim() || sensitive(updated) || Buffer.byteLength(updated) > 48 * 1024)
      reject('수정된 파일의 내용 또는 크기를 확인해 주세요.');
    file.text = file.text.includes('\r\n') ? updated.replaceAll('\n', '\r\n') : updated;
  }
  const kib = dev.expanded ? 96 : 48;
  if (next.reduce((n, s) => n + Buffer.byteLength(s.text), 0) > kib * 1024)
    reject('수정된 소스가 ' + kib + ' KiB를 초과했습니다.');
  return { next, additions, removed, moved };
}

const lf = (s: string) => s.replaceAll('\r\n', '\n');

function writeSelected(dir: string, path: string, text: string) {
  const target = checkedPath(localRoot(dir), path);
  if (!target) reject('선택한 파일을 찾을 수 없습니다.', 409);
  const stat = lstatSync(target);
  const fd = openSync(target, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0));
  try {
    const actual = fstatSync(fd);
    if (
      !actual.isFile() ||
      actual.nlink !== 1 ||
      stat.ino !== actual.ino ||
      stat.dev !== actual.dev ||
      checkedPath(localRoot(dir), path) !== target
    )
      reject('선택한 파일이 바뀌었습니다.', 409);
    const mark = Buffer.alloc(3);
    readSync(fd, mark, 0, 3, 0);
    const bytes = Buffer.from((mark.toString() === '\uFEFF' ? '\uFEFF' : '') + text);
    if (writeSync(fd, bytes, 0, bytes.length, 0) !== bytes.length)
      reject('작업본을 기록하지 못했습니다.');
    ftruncateSync(fd, bytes.length);
  } finally {
    closeSync(fd);
  }
}

// New directories exist only in the private copy. Check every parent again
// after creation so links, junctions and pre-existing files are never followed.
function createFile(dir: string, path: string, text: string) {
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) {
    const parent = parts.slice(0, i).join('/');
    if (!checkedPath(dir, parent, true)) {
      mkdirSync(join(dir, parent), { mode: 0o700 });
      if (!checkedPath(dir, parent, true)) reject('새 폴더를 확인할 수 없습니다.', 409);
    }
  }
  if (checkedPath(dir, path)) reject('같은 경로에 이미 파일이 있습니다.', 409);
  writeFileSync(join(dir, path), text, { flag: 'wx', mode: 0o600 });
}

export function writeProposal(dev: Development, proposal: ReturnType<typeof proposeEdits>) {
  const dir = localRoot(dev.dir);
  const { next, removed, moved } = proposal;
  for (const s of next) {
    const old = dev.sources.find((o) => o.path === s.path);
    if (!old) {
      const original = moved.find((m) => m.to === s.path)?.from;
      createFile(dir, s.path, (original && hasBom(dir, original) ? '\uFEFF' : '') + s.text);
    } else if (old.text !== s.text) writeSelected(dir, s.path, s.text);
  }
  for (const path of removed) {
    if (dev.removed.includes(path)) continue;
    const file = checkedPath(dir, path);
    if (!file) reject('작업본 파일이 바뀌었습니다.', 409);
    unlinkSync(file);
  }
}

function hasBom(dir: string, path: string) {
  const file = checkedPath(dir, path);
  if (!file) reject('이동할 파일을 확인할 수 없습니다.', 409);
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const mark = Buffer.alloc(3);
    readSync(fd, mark, 0, 3, 0);
    return mark.toString() === '\uFEFF';
  } finally {
    closeSync(fd);
  }
}
