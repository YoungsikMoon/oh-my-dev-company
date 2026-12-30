import assert from 'node:assert/strict';
import test from 'node:test';
import { readChatFile, chatFileAccept } from '../apps/web/src/readChatFile.ts';
import { officeParts } from '../apps/web/src/officeParts.ts';
import { checkedChatFiles } from '../packages/contracts/chatFiles.ts';
import { officeZip } from './office-fixture.ts';

const sample = { name: '개발 계획.md', text: '제안서\n2차 검토' };

test('첨부 파일은 미리 볼 텍스트와 파일 이름만 허용하고 이미지와 합산한다', () => {
  assert.deepEqual(checkedChatFiles([sample], 5), [sample]);
  assert.throws(() => checkedChatFiles([sample], 6), /6개/);
  assert.throws(() => checkedChatFiles([sample], -1));
  const full = { ...sample, text: '가'.repeat(30_000) };
  assert.deepEqual(checkedChatFiles([full]), [full]);
  assert.throws(() => checkedChatFiles([full, sample]), /30,000/);
  for (const raw of [
    undefined,
    null,
    false,
    sample,
    [],
    [undefined],
    new Array(1),
    [1],
    [{ ...sample, path: 'a' }],
    [{ ...sample, name: 5 }],
    [{ ...sample, text: ['x'] }],
    [{ name: 'x' }],
  ])
    assert.throws(() => checkedChatFiles(raw));
});

test('숨김·인증 자료, 의심스러운 이름과 본문, 실행 파일을 첨부할 수 없다', () => {
  for (const name of [
    '.env.txt',
    'credentials.json',
    'api-key.txt',
    'id_rsa.txt',
    'a.exe',
    'C:\\a.md',
    'logs/a.md',
    '..\\doc.md',
    'x\n.md',
    'y\u202E.md',
    'NUL.txt',
    'a.ts ',
    '',
    'x'.repeat(260) + '.txt',
  ])
    assert.throws(() => checkedChatFiles([{ ...sample, name }]), name);
  for (const text of [
    ' ',
    'x\0y',
    '\uD800',
    '로그인 비밀번호 = 예시',
    'token: x',
    '인증키="테스트"',
    'Bearer ' + 'a'.repeat(16),
    'ghp_' + 'q'.repeat(30),
  ])
    assert.throws(() => checkedChatFiles([{ ...sample, text }]));
});

test('UTF-8, BOM 포함 UTF-16 LE/BE, 한글과 줄바꿈을 보존한다', async () => {
  const raw = '\uFEFF제안서\r\n2차 검토';
  const le = Buffer.from(raw, 'utf16le');
  for (const input of [raw, le, Buffer.from(le).swap16()]) {
    assert.deepEqual(await readChatFile(new File([input], sample.name)), sample);
  }
  for (const ext of [
    '.md',
    '.txt',
    '.log',
    '.tsx',
    '.diff',
    '.py',
    '.json',
    '.csv',
    '.sql',
    '.rs',
  ]) {
    assert.ok(chatFileAccept.split(',').includes(ext));
    const name = '예시' + ext.toUpperCase();
    assert.deepEqual(await readChatFile(new File(['a\rb'], name)), { name, text: 'a\nb' });
  }
});

test('지원하지 않는 인코딩과 빈 파일, 용량 초과, 깨진 문서는 전송하지 않는다', async () => {
  await assert.rejects(readChatFile(new File([Uint8Array.of(0xff)], 'test.txt')), /UTF-8/);
  await assert.rejects(readChatFile(new File([], 'test.txt')), /빈 파일/);
  await assert.rejects(readChatFile(new File(['a'.repeat(120 * 1024 + 1)], 'test.txt')), /120 KiB/);
  await assert.rejects(readChatFile(new File(['a'.repeat(30_001)], 'test.txt')), /30,000/);
  for (const extension of ['.pdf', '.docx', '.xlsx', '.pptx']) {
    assert.ok(chatFileAccept.split(',').includes(extension));
    await assert.rejects(
      readChatFile(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'test' + extension)),
      /10 MiB/,
    );
  }
  await assert.rejects(readChatFile(new File(['not an archive'], 'test.docx')), /Office/);
});

test('Office 문서의 압축 크기 위조·과도한 압축 해제·매크로·외부 엔티티를 차단한다', async () => {
  const path = 'word/document.xml';
  const doc = (text: string) => officeZip({ [path]: text });
  const file = (data: Buffer) => new File([Uint8Array.from(data)], 'test.docx');
  const forged = doc('x'.repeat(2048));
  const central = forged.lastIndexOf(Buffer.from('PK\x01\x02'));
  forged.writeUInt32LE(5, central + 24);
  const corrupt = doc('<document/>');
  corrupt.writeUInt32LE(0, corrupt.lastIndexOf(Buffer.from('PK\x01\x02')) + 16);
  for (const data of [
    forged,
    corrupt,
    doc('x'.repeat(4 * 1024 * 1024 + 1)),
    doc('<!DOCTYPE document><document/>'),
  ]) {
    const parts = await officeParts(file(data));
    await assert.rejects(parts.xml(path, 'document'), /Office/);
  }
  await assert.rejects(
    officeParts(file(officeZip({ 'word/vbaProject.bin': 'fixture' }))),
    /Office/,
  );
});
