import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { groupNotices } from '../scripts/notices/web.ts';
import { dependencyDigest } from '../scripts/notices/lock.ts';

type Entry = {
  kind: 'npm' | 'Rust' | '기타';
  name: string;
  version: string;
  license: string;
  url: string;
  texts: number[];
};
const read = (path: string) =>
  readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const data = JSON.parse(read('apps/web/src/thirdParty.json')) as {
  packages: Entry[];
  texts: string[];
  lockDigest: string;
};
const md = read('THIRD_PARTY_NOTICES.md');
const notice = (p: Entry) => p.texts.map((i) => data.texts[i]).join('\n');
const entry = (name: string) => {
  const item = data.packages.find((p) => p.name === name);
  assert.ok(item, name);
  return item;
};

test('분리된 웹 고지문은 전체 원문과 참조 순서를 보존하고 긴 원문을 단독으로 제공한다', () => {
  const { groups, locations } = groupNotices(data.texts);
  assert.ok(groups.length > 1);
  assert.deepEqual(
    locations.map(([batch, slot]) => groups[batch][slot]),
    data.texts,
  );
  assert.deepEqual(groups.flat(), data.texts);
  for (const group of groups) {
    if (Buffer.byteLength(JSON.stringify(group)) > 128 * 1024 + 2) assert.equal(group.length, 1);
  }
});

test('오픈소스 고지는 잠금 파일과 일치하고 Windows x64의 npm 의존성을 모두 포함한다', () => {
  assert.equal(
    data.lockDigest,
    dependencyDigest(fileURLToPath(new URL('..', import.meta.url))),
    '의존성이 변경되었습니다. npm.cmd run notices로 고지를 갱신하세요.',
  );
  const lock = JSON.parse(read('package-lock.json')).packages as Record<
    string,
    { name?: string; version: string; os?: string[]; cpu?: string[] }
  >;
  const expected = new Set<string>();
  for (const [path, pkg] of Object.entries(lock)) {
    if (!path || (pkg.os && !pkg.os.includes('win32')) || (pkg.cpu && !pkg.cpu.includes('x64')))
      continue;
    expected.add((pkg.name ?? path.split('node_modules/').at(-1)) + '@' + pkg.version);
  }
  assert.deepEqual(
    new Set(data.packages.filter((p) => p.kind === 'npm').map((p) => p.name + '@' + p.version)),
    expected,
  );
  const locks = read('apps/native/Cargo.lock') + '\n' + read('apps/desktop/Cargo.lock');
  for (const p of data.packages.filter((p) => p.kind === 'Rust')) {
    assert.ok(locks.includes('name = "' + p.name + '"\nversion = "' + p.version + '"'), p.name);
  }
  for (const app of ['native', 'desktop']) {
    const manifest = read('apps/' + app + '/Cargo.toml');
    for (const section of manifest
      .split(/^\[/m)
      .filter((p) => /^(?:build-)?dependencies\]/.test(p))) {
      for (const [, name] of section.matchAll(/^([\w-]+)\s*=/gm)) {
        if (name !== 'oh-my-dev-company') assert.equal(entry(name).kind, 'Rust');
      }
    }
  }
});

test('고지 목차와 앱은 동일한 구성 요소와 버전, 출처 및 원문을 표시한다', () => {
  const ids = new Set<string>();
  const texts = new Set<number>();
  for (const p of data.packages) {
    const id = p.kind + '/' + p.name + '@' + p.version;
    assert.ok(!ids.has(id) && !p.name.startsWith('oh-my-dev-company'), id);
    ids.add(id);
    assert.equal(new URL(p.url).protocol, 'https:');
    assert.ok(
      md.includes('| [' + p.name + '](' + p.url + ') | ' + p.version + ' | ' + p.license + ' |'),
      id,
    );
    assert.ok(p.texts.length > 0);
    for (const i of p.texts) {
      assert.ok(Number.isInteger(i) && data.texts[i]?.trim(), id);
      texts.add(i);
    }
    if (p.license === 'MPL-2.0') {
      const source = 'https://crates.io/api/v1/crates/' + p.name + '/' + p.version + '/download';
      assert.ok(md.includes(source) && notice(p).includes(source), id);
      assert.match(notice(p), /Mozilla Public License Version 2\.0/);
    }
  }
  assert.equal(texts.size, data.texts.length);
  assert.equal(new Set(data.texts).size, data.texts.length);
});

test('아이콘, 번들 라이브러리, 외부 로더의 별도 저작권 표시를 보존한다', () => {
  assert.match(notice(entry('lucide-react')), /Lucide Contributors[\s\S]+Feather/);
  assert.match(notice(entry('QuickJS')), /Fabrice Bellard[\s\S]+Charlie Gordon/);
  assert.match(notice(entry('SQLite')), /disclaims copyright/);
  assert.match(
    notice(entry('Microsoft WebView2Loader.dll')),
    /Microsoft Corporation[\s\S]+Redistributions in binary form/,
  );
  assert.match(
    notice(entry('Rust standard library')),
    /Copyright notices for The Rust Standard Library/,
  );
  assert.ok(entry('typescript').texts.length >= 2);
  assert.match(notice(entry('tracing-core')), /Tokio Contributors[\s\S]+Mathijs van de Nes/);
});

test('Windows 격리 테스트용 도구는 별도 목록에 출처와 버전, 라이선스를 표시한다', () => {
  const [main, fixture] = md.split('## Windows 격리 테스트 전용 환경');
  assert.ok(main && fixture);
  const lock = JSON.parse(read('scripts/windows-fixture/package-lock.json')).packages as Record<
    string,
    { name?: string; version: string; license: string; os?: string[]; cpu?: string[] }
  >;
  const expected = new Set<string>();
  for (const [path, spec] of Object.entries(lock)) {
    if (!path || (spec.os && !spec.os.includes('win32')) || (spec.cpu && !spec.cpu.includes('x64')))
      continue;
    const name = spec.name ?? path.split('node_modules/').at(-1);
    const url = 'https://www.npmjs.com/package/' + name + '/v/' + spec.version;
    assert.ok(spec.license);
    expected.add('| [' + name + '](' + url + ') | ' + spec.version + ' | ' + spec.license + ' |');
  }
  assert.deepEqual(new Set(fixture.split('\n').filter((line) => line.startsWith('| ['))), expected);
});

test('번들 SQLite가 RUSTSEC-2026-0459 수정 버전 이상이다', () => {
  const [major, minor] = entry('SQLite').version.split('.').map(Number);
  assert.ok(major > 3 || (major === 3 && minor >= 54));
});
