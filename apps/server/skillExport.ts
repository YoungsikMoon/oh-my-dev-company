import { randomUUID } from 'node:crypto';
import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { runtime } from './runtimePaths.ts';
import { checkedPath, localRoot } from './inventory-files.ts';
import { fields, reject } from './projects.ts';
import { htmlReport, reportBlocks, sheetReport, wordReport } from './skillReport.ts';
import { slideReport } from './skillSlides.ts';

const directory = runtime.data;
const formats = ['docx', 'xlsx', 'pptx', 'html', 'md'];
const invalidText = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff\ufffe\uffff]/u;

function render(format: string, title: string, text: string) {
  if (format === 'md') {
    // Keep headings, lists and tables, but neutralize raw HTML and image/link references.
    const plain = (value: string) =>
      value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('[', '&#91;');
    return Buffer.from('# ' + plain(title) + '\n\n' + plain(text) + '\n');
  }
  const blocks = reportBlocks(text);
  switch (format) {
    case 'docx':
      return wordReport(title, blocks);
    case 'xlsx':
      return sheetReport(title, blocks);
    case 'pptx':
      return slideReport(title, blocks);
    default:
      return htmlReport(title, blocks);
  }
}

function save(directory: string, name: string, content: Buffer) {
  const root = localRoot(directory);
  if (!checkedPath(root, 'exports', true)) {
    try {
      mkdirSync(join(root, 'exports'), { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  const dir = checkedPath(root, 'exports', true);
  if (!dir) reject('결과 폴더를 확인할 수 없습니다.');
  const path = join(dir, name);
  const fd = openSync(path, 'wx', 0o600);
  try {
    const file = fstatSync(fd, { bigint: true });
    function sameFile() {
      if (checkedPath(root, 'exports/' + name) !== path) return false;
      const stat = lstatSync(path, { bigint: true });
      return stat.dev === file.dev && stat.ino === file.ino && stat.nlink === 1n;
    }
    if (!sameFile()) reject('결과 파일 경로가 바뀌었습니다.');
    try {
      writeFileSync(fd, content);
    } catch (error) {
      if (sameFile()) unlinkSync(path);
      throw error;
    }
    if (!sameFile()) reject('결과 파일 경로가 바뀌었습니다.');
  } finally {
    closeSync(fd);
  }
  return { path };
}

// The directory comes only from the server or an isolated test fixture, never a request field.
export async function saveSkillFileIn(
  dataDirectory: string,
  input: unknown,
): Promise<{ path: string }> {
  const { format, title, text } = fields(input, ['format', 'title', 'text']);
  if (typeof format !== 'string' || !formats.includes(format))
    reject('저장할 파일 형식을 확인하세요.');
  if (
    typeof title !== 'string' ||
    !title.trim() ||
    title.length > 100 ||
    /[\t\r\n]/.test(title) ||
    invalidText.test(title)
  )
    reject('제목을 한 줄로 1~100자 이내로 입력하세요.');
  if (typeof text !== 'string' || !text.trim() || text.length > 48000 || invalidText.test(text))
    reject('저장할 본문을 1~48,000자 이내로 입력하세요.');
  const content = render(format, title.trim(), text);
  const label =
    [
      ...title
        .normalize('NFKC')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim(),
    ]
      .slice(0, 32)
      .join('')
      .trim() || '업무 결과';
  const name = 'OMDC-' + label + '-' + randomUUID() + '.' + format;
  try {
    return save(dataDirectory, name, content);
  } catch {
    reject(
      '결과를 저장하지 못했습니다. 데이터 폴더가 링크인지, 저장 권한과 여유 공간이 있는지 확인하세요.',
    );
  }
}

export async function saveSkillFile(input: unknown): Promise<{ path: string }> {
  return saveSkillFileIn(directory, input);
}
