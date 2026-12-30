import { test } from 'node:test';
import assert from 'node:assert/strict';
import { presets, workflows } from '../apps/web/src/channelPresets.ts';
import { activityLabel } from '../apps/web/src/activityLabel.ts';
import { checkTone } from '../apps/web/src/reviewDiff.ts';
import { reportOutline } from '../apps/web/src/chatFileLinks.ts';
import { labels, taskPreview } from '../apps/web/src/inboxModel.ts';
import {
  readLanguage,
  startupLanguage,
  resolveLanguage,
  languageHeaders,
  setPreferences,
  language,
  locale,
  t,
  resources,
} from '../apps/web/src/i18n.ts';
test('첫 시작에서만 언어를 묻고 이전 설정과 별도 예시의 선택을 보존한다', () => {
  const ko = { display: 'ko', ai: 'display' };
  const en = { display: 'en', ai: 'display' };
  for (const value of [null, '', '{', 'null', '{"display":"fr"}']) {
    assert.equal(startupLanguage(value), undefined);
    assert.deepEqual(startupLanguage(value, true), ko);
  }
  for (const display of ['ko', 'en', 'system']) {
    const selected = { display, ai: 'auto' };
    assert.deepEqual(startupLanguage(JSON.stringify(selected), true), selected);
    assert.deepEqual(startupLanguage(JSON.stringify(selected)), selected);
  }
  assert.equal(startupLanguage(null, false, 'unknown'), undefined);
  assert.deepEqual(startupLanguage(null, false, 'ko'), ko);
  assert.deepEqual(startupLanguage(JSON.stringify(ko), true, 'en'), en);
});
test('language settings prefer explicit choices and preserve legacy users', () => {
  assert.deepEqual(readLanguage(null, true), { display: 'ko', ai: 'display' });
  assert.deepEqual(readLanguage(null), { display: 'system', ai: 'display' });
  assert.deepEqual(readLanguage('{"display":"en","ai":"auto"}', true), {
    display: 'en',
    ai: 'auto',
  });
  for (const invalid of ['', 'null', '{"display":"es","ai":"jp"}', '{'])
    assert.deepEqual(readLanguage(invalid), { display: 'system', ai: 'display' });
  assert.equal(resolveLanguage('system', 'ko-KR'), 'ko');
  assert.equal(resolveLanguage('system', 'ja-JP'), 'en');
  assert.equal(resolveLanguage('ko', 'en-US'), 'ko');
});
test('UI language and AI preference are independent and plural rules follow the UI', () => {
  try {
    setPreferences({ display: 'en', ai: 'ko' });
    assert.deepEqual(languageHeaders(), { 'X-OMDC-Language': 'en', 'X-OMDC-AI-Language': 'ko' });
    assert.equal(locale(), 'en-US');
    assert.equal(t('common.fileCount', { count: 1 }), '1 file');
    assert.equal(t('common.fileCount', { count: 2 }), '2 files');
    setPreferences({ display: 'ko', ai: 'auto' });
    assert.equal(language(), 'ko');
    assert.equal(t('common.fileCount', { count: 1 }), '파일 1개');
    assert.equal(languageHeaders()['X-OMDC-AI-Language'], 'auto');
  } finally {
    setPreferences({ display: 'ko', ai: 'display' });
  }
});
test('catalogs have identical domains, keys and variables', () => {
  const ko = resources.ko.translation,
    en = resources.en.translation;
  assert.deepEqual(Object.keys(ko).sort(), Object.keys(en).sort());
  for (const name of Object.keys(ko) as Array<keyof typeof ko>) {
    const source: Record<string, string> = ko[name],
      target: Record<string, string> = en[name];
    assert.deepEqual(Object.keys(source).sort(), Object.keys(target).sort());
    for (const [key, text] of Object.entries(source)) {
      const vars = (s: string) =>
        [...s.matchAll(/{{\s*(\w+)\s*}}/g)].map((match) => match[1]).sort();
      assert.ok(text.trim() && target[key].trim(), name + '.' + key);
      assert.deepEqual(vars(text), vars(target[key]), name + '.' + key);
    }
  }
});
test('changing UI locale keeps workflow IDs, historical evidence and verification outcomes', () => {
  const ids = Object.keys(workflows);
  const ownerText = '호출 완료 · my-branch/{{name}}';
  const englishReport =
    '[Codex read-only · Reviewed] Example\nA finding.\n\n### Execution record\nAssignee · Lee\nElapsed time · 3 s · AI costs are unknown.';
  try {
    for (const display of ['en', 'ko'] as const) {
      setPreferences({ display, ai: 'auto' });
      assert.deepEqual(Object.keys(workflows), ids);
      assert.equal(presets.general.name, display === 'en' ? 'General tasks' : '일반 업무');
      assert.equal(labels.approval, display === 'en' ? 'Awaiting approval' : '승인 대기');
      assert.equal(
        activityLabel('호출 완료'),
        display === 'en' ? 'Tool call finished' : '호출 완료',
      );
      assert.equal(activityLabel(ownerText), ownerText);
      assert.equal(checkTone('Passed · Initial check', 'failed'), 'failed');
      assert.equal(checkTone('실패 · 이전 검사', 'passed'), 'passed');
      assert.equal(reportOutline(englishReport, 'Example').main, 'A finding.');
      assert.equal(taskPreview('Example', englishReport).startsWith('A finding.'), true);
    }
  } finally {
    setPreferences({ display: 'ko', ai: 'display' });
  }
});
