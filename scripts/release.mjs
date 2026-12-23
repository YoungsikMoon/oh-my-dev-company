import { readFileSync, writeFileSync } from 'node:fs';
import { readReleases } from '../packages/contracts/releases.ts';

const file = (path) => new URL('../' + path, import.meta.url);
const read = (path) => readFileSync(file(path), 'utf8');
const [current] = readReleases(read('CHANGELOG.md'));
const version = current.version;
const write = process.argv.includes('--write');
const updates = new Map();
function align(path, pattern, count = 1) {
  const text = read(path);
  let matches = 0;
  const next = text.replace(pattern, (_, before, after) => {
    matches++;
    return before + version + after;
  });
  if (matches !== count) throw new Error(path + '에서 프로젝트 버전 위치를 확인하세요.');
  if (text !== next) updates.set(path, next);
}

// Only update the root npm package and workspace-owned crates in the lockfiles.
const rootVersion = /^(  "version": ")[^"]+(")/m;
align('package.json', rootVersion);
align(
  'package-lock.json',
  /^((?:  "version": "|    "": \{\s*"name": "oh-my-dev-company",\s*"version": "))[^"]+(")/gm,
  2,
);
align('apps/desktop/tauri.conf.json', rootVersion);
align('packages/contracts/product.ts', /^(export const productVersion = ')[^']+(')/m);
for (const app of ['native', 'desktop']) {
  align('apps/' + app + '/Cargo.toml', /^(version = ")[^"]+(")/m);
  align(
    'apps/' + app + '/Cargo.lock',
    /^(name = "oh-my-dev-company(?:-desktop)?"\r?\nversion = ")[^"]+(")/gm,
    app === 'desktop' ? 2 : 1,
  );
}
if (updates.size && !write) {
  throw new Error(
    '버전이 일치하지 않습니다. npm.cmd run version:sync로 동기화하세요. ' +
      [...updates.keys()].join(', '),
  );
}
for (const [path, text] of updates) writeFileSync(file(path), text);
console.log('Oh My Dev Company v' + version + ' · ' + current.status + ' · 버전 일치');
