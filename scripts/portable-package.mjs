// Run via npm run portable:package. Never zip a checkout or an existing data directory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { productVersion } from '../packages/contracts/product.ts';
import { env, root } from './native-tools.mjs';

const qa = process.env.OMDC_QA_DIR;
const base = realpathSync.native(process.cwd());
assert.ok(qa && qa.startsWith(join(root, '.runtime/qa-')) && base === join(qa, 'project'));
assert.ok(process.platform === 'win32' && process.arch === 'x64');
const tar = join(process.env.SystemRoot, 'System32/tar.exe');
const name = 'OMDC-' + productVersion + '-windows-x64';
const output = join(root, '.runtime/releases');
mkdirSync(output, { recursive: true });
assert.equal(realpathSync.native(output), output);
const out = join(output, name + '.zip');
assert.ok(!existsSync(out) && !existsSync(out + '.sha256'), 'Release already exists');
const dest = join(base, name);
mkdirSync(dest);
const hash = (data) => createHash('sha256').update(data).digest('hex');
function copy(path, from = join(root, path)) {
  const to = join(dest, path);
  assert.ok(lstatSync(from).isFile() && !relative(from, realpathSync.native(from)));
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to, constants.COPYFILE_EXCL);
}
function write(path, text) {
  writeFileSync(join(dest, path), text, { flag: 'wx' });
}
const release = join(root, '.runtime/portable-target/release');
for (const file of ['omdc.exe', 'omdc-check.exe', 'omdc-cli.exe', 'WebView2Loader.dll']) {
  const source = join(release, file);
  const binary = readFileSync(source);
  for (const prefix of [
    resolve(root),
    homedir(),
    dirname(resolve(root)),
    process.env.USERPROFILE,
    env.CARGO_HOME,
    env.RUSTUP_HOME,
  ]) {
    if (!prefix) continue;
    const path = resolve(root, prefix);
    for (const p of [path, path.replaceAll('\\', '/')]) {
      for (const encoding of ['utf8', 'utf16le'])
        assert.ok(
          !binary.includes(Buffer.from(p, encoding)),
          file + ' contains a local build path',
        );
    }
  }
  if (file === 'omdc.exe' || file === 'omdc-cli.exe')
    assert.ok(
      binary.includes(Buffer.from(productVersion)),
      'Build the current version before packaging',
    );
  copy(file, source);
}
write('omdc-portable.json', JSON.stringify({ format: 1, version: productVersion }));
write(
  'package.json',
  JSON.stringify({
    name: 'oh-my-dev-company',
    private: true,
    type: 'module',
    version: productVersion,
  }),
);
for (const file of [
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'CHANGELOG.md',
  'SECURITY.md',
  'examples/order-flow.json',
  'packages/contracts/external-report.schema.json',
  'apps/web/src/thirdParty.json',
  'scripts/notices/webview2.txt',
  'scripts/icon.mjs',
  'skills/omdc/SKILL.md',
  'skills/omdc/agents/openai.yaml',
  'skills/omdc/references/commands.md',
  'dist/index.html',
])
  copy(file);
for (const file of readdirSync(join(root, 'dist/assets'))) {
  assert.match(file, /^[a-zA-Z0-9_-]+\.(css|js)$/);
  copy('dist/assets/' + file);
}
for (const dir of ['apps/server', 'packages/contracts']) {
  for (const file of readdirSync(join(root, dir))) {
    if (!/^[\w-]+\.(ts|sql|cjs)$/.test(file) || file === 'main.ts' || file === 'server.ts')
      continue;
    copy(dir + '/' + file);
  }
}
// Install pristine, locked npm files in the disposable build workspace. Ship
// only the four packages used by the native worker, including their licenses.
const deps = join(base, 'deps');
mkdirSync(deps);
for (const file of ['package.json', 'package-lock.json'])
  copyFileSync(join(root, file), join(deps, file));
execFileSync(
  process.execPath,
  [
    process.env.npm_execpath,
    'ci',
    '--prefix',
    deps,
    '--omit=dev',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--logs-dir',
    qa,
  ],
  { cwd: deps, windowsHide: true, stdio: 'inherit' },
);
const modules = [
  'typescript',
  'quickjs-emscripten-core',
  '@jitl/quickjs-wasmfile-release-sync',
  '@jitl/quickjs-ffi-types',
];
for (const module of modules) {
  const src = join(deps, 'node_modules', module);
  const meta = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8'));
  assert.ok(Object.keys(meta.dependencies ?? {}).every((x) => modules.includes(x)));
  cpSync(src, join(dest, 'node_modules', module), {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: (file) => {
      assert.ok(!lstatSync(file).isSymbolicLink());
      return !file.endsWith('.map');
    },
  });
}
// Extract the unmodified official Windows binary and its copyright appendix.
const node = 'node-v24.24.0-win-x64';
const response = await fetch('https://nodejs.org/dist/v24.24.0/' + node + '.zip', {
  signal: AbortSignal.timeout(150000),
});
assert.ok(response.ok);
const archive = Buffer.from(await response.arrayBuffer());
assert.equal(hash(archive), '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc');
writeFileSync('node.zip', archive, { flag: 'wx' });
execFileSync(tar, ['-xf', 'node.zip', node + '/node.exe', node + '/LICENSE'], {
  windowsHide: true,
});
assert.equal(
  hash(readFileSync(node + '/node.exe')),
  '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e',
);
for (const file of ['node.exe', 'LICENSE']) copy('runtime/' + file, resolve(node, file));
const unpublished = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
  .split(/\r?\n/)
  .find((line) => line.startsWith('## '))
  ?.includes('미공개');
write(
  'START-HERE.txt',
  '\uFEFF' +
    [
      'Oh My Dev Company ' + productVersion + ' · Windows x64',
      'Extract the entire ZIP into a new folder and run omdc.exe. Choose English or 한국어 on first launch.',
      'Change your choice later in Settings → Language (전역 설정 → 언어).',
      'Choose Open sample project (예시 프로젝트 열기) to explore without signing in. You can also run omdc.exe --demo.',
      'Choose the AI response language independently. Changing the display language keeps existing conversations and reports intact.',
      unpublished
        ? 'Local build. See CHANGELOG.md and SECURITY.md in this folder.'
        : 'Help  https://github.com/YoungsikMoon/oh-my-dev-company/blob/v' +
          productVersion +
          '/README.md',
      '',
      'ZIP 전체를 새 폴더에 풀고 omdc.exe를 실행하세요. 첫 화면에서 한국어 또는 English를 선택하세요.',
      '전역 설정 → 언어에서 화면과 AI 응답 언어를 따로 설정합니다. 영어 메뉴에서는 Settings → Language를 여세요.',
      '처음 시작할 때 예시 프로젝트 열기를 누르면 로그인 없이 둘러볼 수 있습니다. 별도 실행은 omdc.exe --demo를 사용하세요.',
      '업데이트 시 기존 앱을 종료하고 업무 데이터를 백업한 뒤 새 버전 폴더에서 실행하세요. 인증 폴더 codex-home은 백업에서 제외하세요.',
      '데이터 위치  %LOCALAPPDATA%\\Oh My Dev Company\\ai-office-os-data',
      '필요한 프로그램  Microsoft Edge WebView2, 개발 업무용 Git, 실제 AI 연동용 Microsoft Store Codex',
      unpublished
        ? '미공개 로컬 빌드입니다. 새 업무 지시에서 초안을 만든 뒤 첫 회차부터 목표 추적을 선택하세요.'
        : '사용 방법  https://github.com/YoungsikMoon/oh-my-dev-company/blob/v' +
          productVersion +
          '/README.ko.md',
      '자동 보완은 대표가 실제 업무를 시작할 때 해당 실행에 한해 허용합니다. 원본 반영과 최종 업무 완료는 별도로 결정하세요.',
      'CLI와 Codex 스킬, MCP는 전역 설정 → 외부 AI 연동에서 연결하세요. 프로젝트별로 권한을 부여해야 합니다.',
      '앱 정보에서 버전 확인과 외부 구성 요소 고지 열람이 가능합니다. Node.js 고지는 runtime/LICENSE에 있습니다.',
    ].join('\r\n'),
);
const exe = join(dest, 'runtime/node.exe');
const cmd = [
  '--no-global-search-paths',
  '--no-warnings',
  '--experimental-strip-types',
  'apps/server/native-worker.ts',
];
const check = execFileSync(exe, cmd, {
  input: JSON.stringify({ op: 'inspect', body: { path: deps } }),
  cwd: dest,
  encoding: 'utf8',
  windowsHide: true,
  timeout: 30000,
});
assert.equal(JSON.parse(check).ok, true, 'Packaged worker inspection failed');
execFileSync(tar, ['-a', '-cf', name + '.zip', name], { windowsHide: true });
const sum = hash(readFileSync(name + '.zip'));
copyFileSync(name + '.zip', out, constants.COPYFILE_EXCL);
writeFileSync(out + '.sha256', sum + '  ' + name + '.zip\n', { flag: 'wx' });
console.log(name + '.zip', sum);
