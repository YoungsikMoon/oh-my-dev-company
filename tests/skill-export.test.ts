import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, posix } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { saveSkillFileIn } from '../apps/server/skillExport.ts';

const title = '출시 일정 & 검토';
const report = {
  title,
  text: '## 다음 단계\n- 준비 <완료> & 확인\n\n| 담당 | 일정 |\n| :--- | ---: |\n| 개발팀 | 월요일 |',
};

// Read the central directory separately from the writer and verify all internal links.
function unzip(path: string) {
  const zip = readFileSync(path);
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  const files = new Map<string, string>();
  let offset = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    assert.equal(zip.readUInt32LE(offset), 0x02014b50);
    assert.equal(zip.readUInt16LE(offset + 10), 8);
    const nameSize = zip.readUInt16LE(offset + 28);
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameSize);
    const local = zip.readUInt32LE(offset + 42);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    assert.equal(zip.toString('utf8', local + 30, local + 30 + nameSize), name);
    const start = local + 30 + nameSize;
    const content = inflateRawSync(zip.subarray(start, start + zip.readUInt32LE(offset + 20)));
    assert.equal(content.length, zip.readUInt32LE(offset + 24));
    assert.equal(crc32(content), zip.readUInt32LE(offset + 16));
    assert.equal(files.has(name), false);
    files.set(name, content.toString());
    offset += 46 + nameSize;
  }
  assert.equal(offset, end);
  assert.match(files.get('_rels/.rels')!, /officeDocument/);
  assert.match(files.get('docProps/core.xml')!, /출시 일정 &amp; 검토/);
  for (const [name, xml] of files) {
    if (!name.endsWith('.rels')) {
      if (name !== '[Content_Types].xml')
        assert.ok(files.get('[Content_Types].xml')!.includes('/' + name + '"'));
      continue;
    }
    assert.doesNotMatch(xml, /TargetMode="External"/);
    for (const link of xml.matchAll(/Target="([^"]+)"/g)) {
      const target = posix.join(posix.dirname(posix.dirname(name)), link[1]);
      assert.ok(files.has(target), target);
    }
  }
  return files;
}

test('Word 문서에 한글 제목과 표를 넣고 XML처럼 보이는 본문은 글자로 저장한다', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'export-'));
  const file = await saveSkillFileIn(dir.path, { ...report, format: 'docx' });
  const word = unzip(file.path).get('word/document.xml')!;
  assert.match(word, /출시 일정 &amp; 검토/);
  assert.match(word, /준비 &lt;완료&gt; &amp; 확인/);
  assert.match(word, /<w:tbl>.*<w:tc>.*개발팀.*월요일/);
  assert.doesNotMatch(word, /---|<완료>/);
});

test('Excel에서 Markdown과 TSV를 셀로 나누고 금액은 숫자로, 수식·선행 0은 문자열로 기록한다', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'export-'));
  const text =
    '| 계정 | 금액 | 메모 |\n| --- | ---: | --- |\n| 0042 | -78.50 | =SUM(A1:A2) |\n\n이름\t분류\t내용\n한글\t+10\t@확인\n코드\t_x000D_\t-A1';
  const book = unzip((await saveSkillFileIn(dir.path, { title, format: 'xlsx', text })).path);
  const sheet = book.get('xl/worksheets/sheet1.xml')!;
  assert.match(sheet, /<c r="A2"[^>]*t="inlineStr"[^>]*><is><t[^>]*>0042</);
  assert.match(sheet, /<c r="B2"[^>]*t="n"><v>-78.50</);
  assert.match(sheet, /<c r="C2"[^>]*t="inlineStr"[^>]*><is><t[^>]*>=SUM\(A1:A2\)</);
  assert.match(sheet, /<c r="B5"[^>]*t="inlineStr"[^>]*><is><t[^>]*>\+10</);
  assert.match(sheet, /_x005F_x000D_/);
  assert.doesNotMatch(sheet, /<f[ >]|<hyperlink|---/);
});

test('PowerPoint는 제목마다 새 장으로 나누며 긴 본문과 이모지를 누락하지 않는다', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'export-'));
  const text = report.text + '\n## 마감일\n' + '일정📅'.repeat(150) + '\n끝까지 확인';
  const slides = unzip((await saveSkillFileIn(dir.path, { title, format: 'pptx', text })).path);
  assert.match(slides.get('ppt/slides/slide1.xml')!, /다음 단계.*준비 &lt;완료&gt;.*개발팀/);
  assert.match(slides.get('ppt/slides/slide2.xml')!, /마감일/);
  assert.match(slides.get('ppt/slides/slide3.xml')!, /끝까지 확인/);
  assert.equal([...slides.values()].join('').match(/📅/gu)?.length, 150);
});

test('HTML과 Markdown은 스크립트와 이미지 경로를 활성화하지 않고 인쇄용 HTML에는 PDF 안내를 표시한다', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'export-'));
  const attack = '</title><script>alert(1)</script><img src="https://invalid.test">';
  const input = {
    title: attack,
    text: report.text + '\n' + attack + '\n![추적](https://invalid.test)',
  };
  const html = readFileSync(
    (await saveSkillFileIn(dir.path, { ...input, format: 'html' })).path,
    'utf8',
  );
  assert.match(html, /default-src 'none'/);
  assert.match(html, /contenteditable="plaintext-only"/);
  assert.match(html, /@media print.*Ctrl\+P.*PDF/);
  assert.match(html, /<table>.*개발팀/);
  const md = readFileSync(
    (await saveSkillFileIn(dir.path, { ...input, format: 'md' })).path,
    'utf8',
  );
  assert.doesNotMatch(md, /!\[/);
  for (const content of [html, md]) {
    assert.doesNotMatch(content, /<script|<img/);
    assert.match(content, /&lt;script/);
  }
});

test('결과 경로는 전용 폴더로 고정하고 같은 제목도 기존 파일을 덮어쓰지 않는다', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'export-'));
  const input = { format: 'md', title: '../../CON:<보고서>.exe', text: '첫 문서' };
  const first = await saveSkillFileIn(dir.path, input);
  const next = await saveSkillFileIn(dir.path, { ...input, text: '다음 문서' });
  assert.ok(isAbsolute(first.path));
  assert.equal(dirname(first.path), join(dir.path, 'exports'));
  assert.equal(extname(first.path), '.md');
  assert.notEqual(first.path, next.path);
  assert.match(readFileSync(first.path, 'utf8'), /첫 문서/);
  assert.equal(readdirSync(join(dir.path, 'exports')).length, 2);
});

test('호출자가 지정한 경로, 잘못된 문자·길이·확장자·Excel 범위는 파일 생성 전에 거부한다', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'export-'));
  for (const fields of [
    { path: 'report.txt' },
    { format: 'svg' },
    { format: '../md' },
    { title: ' ' },
    { text: '' },
    { text: '문장\0' },
    { text: '\ud800' },
    { title: '두\n줄' },
    { title: '가'.repeat(101) },
    { text: 'x'.repeat(48001) },
    { format: 'xlsx', text: 'x'.repeat(32768) },
    { format: 'xlsx', text: '항목' + '\t'.repeat(16384) },
  ])
    await assert.rejects(saveSkillFileIn(dir.path, { ...report, format: 'md', ...fields }), {
      statusCode: 422,
    });
  assert.deepEqual(readdirSync(dir.path), []);
});

test('데이터 폴더나 exports가 정션 또는 링크일 때 저장하지 않는다', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'export-'));
  const other = join(dir.path, 'other');
  mkdirSync(other);
  for (const name of ['exports', 'linked']) {
    const link = join(dir.path, name);
    symlinkSync(other, link, 'junction');
    await assert.rejects(
      saveSkillFileIn(name === 'exports' ? dir.path : link, { ...report, format: 'md' }),
      { statusCode: 422 },
    );
  }
  assert.deepEqual(readdirSync(other), []);
});
