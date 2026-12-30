import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareChatUpload } from '../apps/web/src/chatUpload.ts';
import {
  attachmentIntent,
  attachmentBody,
  sharedAttachments,
} from '../apps/web/src/chatAttachments.ts';

const example = { name: '회의.md', text: '첫 번째 파일' };
const existing = { files: [example], images: ['frame'] };
const fresh = () => new AbortController().signal;
const file = (name: string, text = '한글') => new File([text], name);
test('이미지와 문서의 수를 합산하고 잘못된 파일만 건너뛴다', async () => {
  const progress: number[] = [];
  const mixed = await prepareChatUpload(
    existing,
    [
      file('unsupported.exe'),
      file('회의.md', example.text),
      file('설계.md'),
      file('task.log'),
      file('memo.txt'),
      file('index.ts'),
      file('excess.csv'),
    ],
    fresh(),
    (n) => progress.push(n),
  );
  assert.equal(mixed.added, 4);
  assert.equal(mixed.issues.length, 3);
  assert.match(mixed.issues[0], /unsupported\.exe/);
  assert.match(mixed.issues[1], /이미 첨부/);
  assert.match(mixed.issues[2], /6개/);
  assert.deepEqual(progress, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(mixed.images, ['frame']);
  assert.deepEqual(
    mixed.files.map((f) => f.name),
    ['회의.md', '설계.md', 'task.log', 'memo.txt', 'index.ts'],
  );
  assert.deepEqual(existing.files, [example]);
});
test('텍스트 합계 한도를 넘긴 파일을 제외하고 취소 시 결과를 내보내지 않는다', async () => {
  const selection = [file('large.txt', 'a'.repeat(30000)), file('ok.txt')];
  const mixed = await prepareChatUpload(existing, selection, fresh(), () => {});
  assert.equal(mixed.added, 1);
  assert.match(mixed.issues[0], /30,000/);
  assert.deepEqual(mixed.files, [example, { name: 'ok.txt', text: '한글' }]);
  const job = new AbortController();
  await assert.rejects(
    prepareChatUpload(existing, selection, job.signal, () => job.abort()),
    { name: 'AbortError' },
  );
});
test('첨부 전용 메시지는 본문을 복제하지 않고 전송 경로에 따라 질문 또는 자료 수를 표기한다', () => {
  const draft = { ...existing, text: '분리된 초안', outgoingKey: '다른 요청' };
  assert.deepEqual(attachmentBody(draft), existing);
  assert.deepEqual(sharedAttachments(draft), { ...existing, shareImages: true, shareFiles: true });
  assert.deepEqual(attachmentBody({ images: [], files: [example] }), { files: [example] });
  assert.deepEqual(sharedAttachments({ images: [], files: [] }), {});
  assert.equal(attachmentIntent({}, 'chat'), '');
  assert.equal(attachmentIntent(existing, 'local'), '이미지 1장 · 파일 1개');
  assert.match(attachmentIntent(existing, 'chat'), /요약/);
  assert.match(attachmentIntent(existing, 'plan'), /업무/);
  assert.doesNotMatch(attachmentIntent(existing, 'chat'), /회의|frame/);
});
