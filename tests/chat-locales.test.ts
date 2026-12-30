import assert from 'node:assert/strict';
import test from 'node:test';
import { i18n, language, t } from '../apps/web/src/i18n.ts';
import { attachmentLabel } from '../apps/web/src/chatAttachments.ts';
import { localSaveChoice } from '../apps/web/src/chatIntent.ts';
import { dailyStatus } from '../apps/web/src/dailyStatus.ts';
import { commentPreview, revisionPrefix } from '../apps/web/src/chatTimeline.ts';

test('채팅 첨부, 회차, 파일 참조, 완료 동작은 언어별 어순과 개수를 따른다', async (context) => {
  const before = language();
  context.after(() => {
    void i18n.changeLanguage(before);
  });
  await i18n.changeLanguage('ko');
  assert.equal(attachmentLabel(1, 2), '이미지 1장 · 파일 2개');
  assert.equal(t('chat.runNumber', { round: 4 }), '4차');
  assert.equal(t('chat.openFileLine', { name: '자료.md', line: 53 }), '자료.md 53행 열기');
  await i18n.changeLanguage('en');
  assert.equal(attachmentLabel(), '');
  assert.equal(attachmentLabel(1, 2), '1 image · 2 files');
  assert.equal(attachmentLabel(3, 1), '3 images · 1 file');
  assert.equal(
    t('chat.openFileLine', { name: '자료 {{line}}.md', line: 53 }),
    'Open 자료 {{line}}.md at line 53',
  );
  assert.equal(t('chat.runNumber', { round: 4 }), 'Run 4');
  assert.equal(t('chat.newMessageCount', { count: 1 }), '1 new message');
  assert.equal(t('chat.newMessageCount', { count: 2 }), '2 new messages');
  assert.equal(t('chat.completed'), 'Completed');
  assert.equal(t('chat.markComplete'), 'Mark complete');
  const body = revisionPrefix + '원문을 유지해 주세요.';
  assert.equal(
    commentPreview({ kind: 'instruction', body }),
    '[Revision request]\n원문을 유지해 주세요.',
  );
  assert.equal(commentPreview({ kind: 'note', body }), body);
  assert.equal(localSaveChoice(true, false).label, 'Save as a reply only');
  assert.match(localSaveChoice(false, true).hint, /already sent to OpenAI/);
});

test('일일 호출 한도 표시는 횟수와 토큰을 구분하며 경고·차단 조건은 그대로다', async (context) => {
  const before = language();
  context.after(() => {
    void i18n.changeLanguage(before);
  });
  const usage = { calls: 8, held: 1, day: '2026-01-01', replies: 7, known: 6, tokens: 1001 };
  await i18n.changeLanguage('ko');
  const ko = dailyStatus(usage, 10)!;
  assert.match(ko.text, /잔여 1회 · 새 업무 시작 불가/);
  await i18n.changeLanguage('en');
  const en = dailyStatus(usage, 10)!;
  assert.equal(en.blocked, ko.blocked);
  assert.equal(en.warning, ko.warning);
  assert.match(en.text, /1 call reserved for active tasks/);
  assert.match(en.text, /1 call left · No new tasks/);
  assert.match(en.detail, /1 response unconfirmed/);
  assert.match(en.detail, /unknown for 2 calls/);
  assert.match(en.detail, /Confirmed tokens · 1,001$/);
});
