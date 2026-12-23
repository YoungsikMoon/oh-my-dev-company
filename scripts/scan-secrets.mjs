import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { root } from './native-tools.mjs';
import { verifiedTool } from './qa-tool.mjs';

// Scan the index, even on an unborn branch. The optional path is an independent
// staged release repository. Never copy untracked files or scan live app data.
const input = process.argv[2] ?? root;
if (!isAbsolute(input)) throw new Error('공개용 저장소의 절대 경로를 지정하세요.');
const cwd = realpathSync.native(input);
const git = (...args) =>
  execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim();
if (realpathSync.native(git('rev-parse', '--show-toplevel')) !== cwd) {
  throw new Error('Git 저장소의 최상위 폴더를 지정하세요.');
}
const files = git('ls-files', '--stage', '-z').split('\0').filter(Boolean);
if (!files.length || files.some((line) => !/^100(?:644|755) [a-f0-9]+ 0\t/.test(line))) {
  throw new Error('공개할 일반 파일만 스테이징한 뒤에 검사하세요.');
}
const count = Number(git('rev-list', '--all', '--count'));
const gitleaks = await verifiedTool(
  'https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_windows_x64.zip',
  'd29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e',
  'gitleaks.exe',
);
const scan = (...args) =>
  execFileSync(gitleaks, [...args, '--redact=100', '--no-banner'], {
    windowsHide: true,
    stdio: 'inherit',
  });
git('checkout-index', '--all', '--prefix=' + resolve('tree').replaceAll('\\', '/') + '/');
console.log('Gitleaks · 스테이징 파일 ' + files.length + '개 · 커밋 ' + count + '개');
scan('dir', 'tree');
if (count > 0) scan('git', '--log-opts=--all', cwd);
