import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { readReleases } from '../packages/contracts/releases.ts';
import { productVersion } from '../packages/contracts/product.ts';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('앱에 표시하는 최신 변경 이력과 설치 버전이 일치하고 이전 한국어 이력을 유지한다', () => {
  const versions = readReleases(read('CHANGELOG.md'));
  assert.equal(versions[0].version, productVersion);
  assert.ok(versions.some(({ version }) => version === '0.2.0-alpha.1'));
  assert.ok(versions.length >= 2);
  execFileSync(process.execPath, ['scripts/release.mjs']);
});

test('한국어 설명 누락, 중복, 순서 오류와 공개일 오류를 차단한다', () => {
  const note = (v: string) =>
    '## ' + v + ' (2026-12-22 · 미공개)\r\n- **변경** 내용을 설명합니다.\r\n';
  const versions = ['1.0.0', '1.0.0-rc.1', '1.0.0-beta.1', '1.0.0-alpha.10', '1.0.0-alpha.2'];
  assert.deepEqual(
    readReleases(versions.map(note).join('')).map((item) => item.version),
    versions,
  );
  assert.throws(() => readReleases(note('0.1.0') + note('0.2.0')));
  assert.throws(() => readReleases(note('0.1.0') + note('0.1.0')));
  assert.throws(() => readReleases(note('0.1.0').replace('내용을 설명합니다.', 'English text.')));
  assert.throws(() => readReleases(note('0.1.0').replace('2026-12-22 · 미공개', '공개')));
  assert.throws(() => readReleases(note('0.1.0').replace('2026-12-22', '2026-02-30')));
  assert.throws(() => readReleases('## 1.0.0 (미공개)'));
});

test('버전 동기화는 프로젝트 메타데이터만 갱신하며 다시 적용해도 바뀌지 않는다', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'release-'));
  t.after(() => temp.remove());
  for (const path of [
    'scripts/release.mjs',
    'packages/contracts/product.ts',
    'packages/contracts/releases.ts',
    'package.json',
    'package-lock.json',
    'apps/desktop/tauri.conf.json',
    'apps/native/Cargo.toml',
    'apps/native/Cargo.lock',
    'apps/desktop/Cargo.toml',
    'apps/desktop/Cargo.lock',
  ]) {
    const target = join(temp.path, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, read(path));
  }
  writeFileSync(
    join(temp.path, 'CHANGELOG.md'),
    '## 9.9.9 (미공개)\n- **테스트** 임시 기록입니다.\n',
  );
  const run = (...args: string[]) =>
    execFileSync(process.execPath, ['scripts/release.mjs', ...args], {
      cwd: temp.path,
      stdio: 'pipe',
    });
  assert.throws(() => run());
  run('--write');
  run();
  const lock = () => readFileSync(join(temp.path, 'package-lock.json'), 'utf8');
  const before = JSON.parse(read('package-lock.json'));
  before.version = before.packages[''].version = '9.9.9';
  assert.deepEqual(JSON.parse(lock()), before);
  const saved = lock();
  run('--write');
  assert.equal(saved, lock());
});
