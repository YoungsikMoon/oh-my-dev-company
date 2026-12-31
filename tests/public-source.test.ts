import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  checkScreenshots,
  personalText,
  publicPath,
  sensitiveText,
} from '../scripts/public-files.ts';

test('번역 파일은 한국어·영어 UI 목록만 허용하고 사용자 JSON과 임시 파일을 거부한다', () => {
  for (const code of ['ko', 'en']) {
    const dir = 'apps/web/src/locales/' + code + '/';
    const files = readdirSync(new URL('../' + dir, import.meta.url));
    assert.ok(files.includes('common.json'));
    for (const file of files) assert.ok(publicPath(dir + file), file);
    for (const path of [
      'auth.json',
      'local.json',
      'common.json.bak',
      'private/tasks.json',
      '../common.json',
    ])
      assert.equal(publicPath(dir + path), false, path);
  }
  assert.equal(publicPath('apps/web/src/locales/private/common.json'), false);
});

test('공개 후보에 빌드 필수 파일과 고지를 포함하고 업무 데이터, 숨김 경로와 실행 파일은 제외한다', () => {
  for (const path of [
    'LICENSE',
    'apps/native/Cargo.lock',
    'packages/contracts/post-summary.sql',
    'packages/contracts/external-report.schema.json',
    'packages/contracts/domains.sql',
    'packages/contracts/migrate-v3.sql',
    'packages/contracts/migrate-v4.sql',
    'packages/contracts/default-domain.sql',
    'packages/contracts/task-routes.sql',
    'packages/contracts/team.ts',
    'apps/web/src/thirdParty.json',
    '.github/workflows/windows.yml',
    'docs/images/domain-workspace-090.jpg',
  ])
    assert.ok(publicPath(path), path);
  for (const path of [
    'auth.json',
    'apps/.env',
    'scripts/.codex/a.ts',
    '../docs/demo.md',
    'apps/../docs/a.ts',
    'packages//src/t.ts',
    'packages/contracts/private-report.schema.json',
    'examples/office.sqlite',
    'apps/web/dist/bundle.ts',
    'apps/native/target/build.rs',
    'docs/images/tool.exe',
    'tests/local.db',
    'apps/web/node_modules/extra.ts',
    'scripts/codex-home/config.ts',
    'apps/web/src/secrets.pem',
    'docs/images/screenshot.svg',
  ])
    assert.equal(publicPath(path), false, path);
});

test('문서에서 연결한 캡처만 공개하고 상대 경로와 파일 이름의 대소문자를 대조한다', () => {
  const files = ['docs/images/team.jpg', 'docs/images/help.png'];
  const guides = new Map([
    ['README.md', '[![업무](docs/images/team.jpg)](docs/tour.md)'],
    ['docs/tour.md', '[도움말](./images/help.png)'],
  ]);
  checkScreenshots(files, guides);
  assert.throws(
    () => checkScreenshots([...files, 'docs/images/old.jpg'], guides),
    /Unreferenced screenshot/,
  );
  guides.set('docs/tour.md', '[도움말](images/Help.png)');
  assert.throws(() => checkScreenshots(files, guides), /Missing screenshot/);
  guides.set('docs/tour.md', '[이전 도움말](https://example.org/docs/images/help.png)');
  assert.throws(() => checkScreenshots(files, guides), /Unreferenced screenshot/);
});

test('README와 화면 안내의 캡처 및 원본 링크는 안내 언어와 일치한다', () => {
  function screens(path: string, locale: 'en' | 'ko', tour: boolean) {
    const guide = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const names = new Set<string>();
    for (const [, name] of guide.matchAll(/\]\((?:[^)]+\/)?images\/([\w-]+)\.(?:jpg|png)\)/g)) {
      // The first launch screen asks for a language before a locale exists.
      if (tour && /^first-run-\d+$/.test(name)) continue;
      const matched = name.match(/^(.+)-(en|ko)-(\d+)$/);
      assert.equal(matched?.[2], locale, path + ' → ' + name);
      if (matched) names.add(matched[1] + '-' + matched[3]);
    }
    assert.ok(names.size, path);
    return names;
  }
  assert.deepEqual(screens('README.md', 'en', false), screens('README.ko.md', 'ko', false));
  assert.deepEqual(screens('docs/tour-en.md', 'en', true), screens('docs/tour.md', 'ko', true));
});

test('공개 전 검사는 자격 증명 값과 개인 주소를 출력하지 않고 종류로만 구별한다', () => {
  const filler = 'A'.repeat(32);
  for (const value of [
    'sk-proj-' + filler,
    'github_pat_' + filler,
    'Bearer ' + filler,
    'password = "' + filler + '"',
    '-----BEGIN ' + 'PRIVATE KEY-----',
  ]) {
    const issue = sensitiveText(value);
    assert.ok(issue);
    assert.ok(!issue.includes(filler));
  }
  assert.ok(personalText('C:' + String.raw`\Users\fiction\project`));
  assert.ok(personalText('demo' + '@' + 'gmail.com'));
  assert.equal(personalText('person@example.org'), '');
  assert.equal(sensitiveText('const token = process.env.API_TOKEN'), '');
});
