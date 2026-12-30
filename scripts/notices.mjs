// Generate the offline About page and a human-readable source distribution index.
// Read only installed packages. A missing license or changed fallback must be reviewed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { format } from 'prettier';
import { dependencyDigest } from './notices/lock.ts';
import { cargo, env, root } from './native-tools.mjs';

const check = process.argv.includes('--check');
const read = (...parts) =>
  readFileSync(join(...parts), 'utf8')
    .replace(/\r\n?/g, '\n')
    .trim();
const parse = (...parts) => JSON.parse(read(...parts));
const run = (cmd, args) =>
  execFileSync(cmd, args, {
    cwd: root,
    env,
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  }).trim();
const rustc = run('rustc', ['-vV']);
const target = rustc.match(/^host: (.+)$/m)[1].trim();
assert.match(target, /^x86_64-pc-windows-(gnu|msvc)$/);
const lockDigest = dependencyDigest(root);
const entries = new Map();
const normalized = (s) =>
  s
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();

function add(kind, name, version, license, url, notices) {
  const id = kind + '/' + name + '@' + version;
  assert(
    license && notices.length && notices.every((t) => t && normalized(t) && !/[\0\uFFFD]/.test(t)),
    id + ' 고지문을 확인하세요.',
  );
  const item = {
    kind,
    name,
    version,
    license,
    url,
    notices: [...new Set(notices.map(normalized))],
  };
  if (entries.has(id))
    assert.deepEqual(entries.get(id), item, '동일 패키지의 고지가 다릅니다. ' + id);
  entries.set(id, item);
}

function notices(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (f) =>
        f.isFile() &&
        /^(?:licen[cs]e|copying|unlicense|copyright|notice|third[-_. ]?party|attribution|patents)/i.test(
          f.name,
        ),
    )
    .map((f) => f.name)
    .sort()
    .map((file) => read(dir, file));
}

// MIT template for two packages publishing only the license identifier.
// Keep the attribution from the upstream authors, never this project's copyright.
function mit(owner) {
  const text = read(root, 'LICENSE');
  assert.match(text, /^MIT License\n\nCopyright \(c\) \d+ Oh My Dev Company contributors\n/);
  return text.replace(/^Copyright .+$/m, owner);
}
const npmDir = (name) => join(root, 'node_modules', name);
const npmLock = parse(root, 'package-lock.json').packages;
for (const [path, spec] of Object.entries(npmLock)) {
  if (!path || (spec.os && !spec.os.includes('win32')) || (spec.cpu && !spec.cpu.includes('x64')))
    continue;
  const dir = join(root, path);
  const { name, version, license, author } = parse(dir, 'package.json');
  assert.equal(version, spec.version, path);
  assert.equal(name, spec.name ?? path.split('node_modules/').at(-1), path);
  assert.equal(license, spec.license, path);
  const texts = notices(dir);
  if (name === '@napi-rs/canvas-win32-x64-msvc' && !texts.length) {
    // PDF.js optional Node companion. Only browser code enters the web build.
    const base = npmDir('@napi-rs/canvas');
    const parent = parse(base, 'package.json');
    assert.equal(parent.version, version);
    assert.equal(parent.license, license);
    assert.equal(parent.repository.url, parse(dir, 'package.json').repository.url);
    texts.push(...notices(base));
  }
  if (name === '@esbuild/win32-x64' && !texts.length) {
    assert.equal(parse(npmDir('esbuild'), 'package.json').version, version);
    texts.push(...notices(npmDir('esbuild')));
  }
  if (name === 'abstract-logging' && !texts.length) {
    assert.equal(version, '2.0.1');
    assert.equal(license, 'MIT');
    assert.match(read(dir, 'Readme.md'), /jsumners\.mit-license\.org/);
    texts.push(
      '패키지 저자와 README의 MIT 표기를 사용했습니다.\nhttps://jsumners.mit-license.org/\n\n' +
        mit('Copyright (c) ' + author.split(' <')[0]),
    );
  }
  if (name === 'caniuse-lite')
    texts.unshift(
      'caniuse-lite · ' +
        author.name +
        '\nhttps://github.com/browserslist/caniuse-lite\nCan I use · Alexis Deveria and contributors\nhttps://caniuse.com/\nhttps://creativecommons.org/licenses/by/4.0/',
    );
  if (name === 'lucide-react') assert.match(texts.join('\n'), /Feather \(MIT\)/);
  add(
    'npm',
    name,
    version,
    name === 'lucide-react' ? 'ISC AND MIT' : license,
    'https://www.npmjs.com/package/' + name + '/v/' + version,
    texts,
  );
}
const quickjs = npmDir('@jitl/quickjs-wasmfile-release-sync');
const quickSource = read(quickjs, 'README.md').match(
  /Version \[([^\]]+)\]\((https:\/\/github.com\/bellard\/quickjs\/commit\/[a-f0-9]+)\)/,
);
const quickCopyright = read(quickjs, 'LICENSE').split('quickjs:\n')[1];
add('기타', 'QuickJS', quickSource[1], 'MIT', quickSource[2], [quickCopyright]);

const crates = new Map();
for (const app of ['native', 'desktop']) {
  const result = JSON.parse(
    run(cargo, [
      'metadata',
      '--format-version',
      '1',
      '--locked',
      '--offline',
      '--filter-platform',
      target,
      '--manifest-path',
      'apps/' + app + '/Cargo.toml',
    ]),
  );
  const sqliteBinding = result.packages.find((p) => p.name === 'libsqlite3-sys');
  const sqliteBuild = result.resolve.nodes.find((p) => p.id === sqliteBinding?.id);
  assert(
    sqliteBuild?.features.includes('bundled') &&
      !sqliteBuild.features.some((f) => f.includes('sqlcipher')),
    'SQLite 배포 방식이 바뀌었습니다. 실제 사용되는 데이터베이스의 고지를 확인하세요.',
  );
  for (const pkg of result.packages) {
    if (!pkg.source) {
      assert(
        ['oh-my-dev-company', 'oh-my-dev-company-desktop'].includes(pkg.name),
        '로컬 패키지의 고지를 확인하세요.',
      );
      continue;
    }
    assert.match(pkg.source, /^registry\+https:\/\/github\.com\/rust-lang\/crates.io-index$/);
    crates.set(pkg.id, pkg);
  }
}
const crateDir = (name) => dirname([...crates.values()].find((p) => p.name === name).manifest_path);
const nested = {
  'keyboard-types': 'docs/ATTRIBUTION.md',
  'regex-syntax': 'src/unicode_tables/LICENSE-UNICODE',
  'tracing-core': 'src/spin/LICENSE',
};
for (const { name, version, license, manifest_path, license_file } of crates.values()) {
  const dir = dirname(manifest_path);
  const texts = notices(dir);
  if (license_file) texts.push(read(dir, license_file));
  if (Object.hasOwn(nested, name)) texts.push(read(dir, nested[name]));
  if (name === 'selectors' && !texts.length) {
    assert.equal(license, 'MPL-2.0');
    assert.match(read(dir, 'lib.rs'), /mozilla.org\/MPL\/2\.0/);
    texts.push(read(crateDir('cssparser'), 'LICENSE'));
  }
  if (name.startsWith('webview2-com') && !texts.length) {
    const commit = parse(dir, '.cargo_vcs_info.json').git.sha1;
    assert(
      [
        'edc2caf886175ccaebe86078c9cfe1ae2a187328',
        'dffa41a8a46d3f5565eefbff2de57d38d399f158',
      ].includes(commit),
      'WebView2 바인딩의 MIT 고지를 다시 확인하세요.',
    );
    texts.push(
      'https://github.com/wravery/webview2-rs/blob/' +
        commit +
        '/LICENSE\n\n' +
        mit('Copyright (c) 2021 Bill Avery'),
    );
  }
  const url = 'https://crates.io/crates/' + name + '/' + version;
  if (license === 'MPL-2.0')
    texts.unshift(
      '이 버전의 소스 코드를 MPL 2.0 조건으로 받을 수 있습니다.\nhttps://crates.io/api/v1/crates/' +
        name +
        '/' +
        version +
        '/download',
    );
  add('Rust', name, version, license.replace(/\s*\/\s*/g, ' OR '), url, texts);
}
const sqlite = read(crateDir('libsqlite3-sys'), 'sqlite3/sqlite3.h');
add(
  '기타',
  'SQLite',
  sqlite.match(/#define SQLITE_VERSION\s+"([\d.]+)"/)[1],
  'Public domain',
  'https://www.sqlite.org/copyright.html',
  [
    sqlite
      .slice(0, sqlite.indexOf('*****'))
      .replace(/^\/?\*+\s?/gm, '')
      .trim(),
  ],
);
const loader = readFileSync(join(crateDir('webview2-com-sys'), 'x64/WebView2Loader.dll'));
assert.equal(
  createHash('sha256').update(loader).digest('hex'),
  '86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5',
  'WebView2 로더의 버전과 고지를 다시 확인하세요.',
);
add(
  '기타',
  'Microsoft WebView2Loader.dll',
  '1.0.3800.47',
  'BSD-3-Clause',
  'https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47/License',
  [read(root, 'scripts/notices/webview2.txt')],
);

// The toolchain ships a generated HTML report with full texts repeated per dependency.
// Keep the license mapping and appendix as plain text. No HTML goes into the app.
const rustDocs = join(run('rustc', ['--print', 'sysroot']), 'share/doc/rust');
const standard = read(rustDocs, 'COPYRIGHT-library.html');
const appendix = new Map();
const decode = (s) =>
  s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replaceAll('&amp;', '&');
const index = decode(
  standard
    .replace(/<pre>([\s\S]*?)<\/pre>/g, (_, raw) => {
      const block = decode(normalized(raw));
      if (!appendix.has(block)) appendix.set(block, appendix.size + 1);
      return '[별첨 ' + appendix.get(block) + ']';
    })
    .replace(/<[^>]+>/g, '')
    .replace(/^[ \t]+/gm, '')
    .replace(/\n{3,}/g, '\n\n'),
);
assert(appendix.size > 0 && index.includes('The Rust Standard Library'));
const rustVersion = rustc.match(/^release: (.+)$/m)[1].trim();
add(
  '기타',
  'Rust standard library',
  rustVersion,
  'Apache-2.0 OR MIT',
  'https://github.com/rust-lang/rust/tree/' + rustVersion + '/library',
  [
    read(rustDocs, 'licenses/MIT.txt').replace(
      '<year> <copyright holders>',
      'The Rust Project Developers',
    ),
    read(rustDocs, 'licenses/Apache-2.0.txt'),
    [index, ...Array.from(appendix, ([text, i]) => '[별첨 ' + i + ']\n' + text)].join('\n\n'),
  ],
);

const ids = new Map();
const packages = [...entries.keys()].sort().map((key) => {
  const { notices, ...item } = entries.get(key);
  return {
    ...item,
    texts: notices.map((text) => {
      if (!ids.has(text)) ids.set(text, ids.size);
      return ids.get(text);
    }),
  };
});
const scope = [
  'Windows x64 앱의 직접·간접 의존성과 빌드·개발 도구를 포함합니다. 별도 검증 환경에만 설치하는 패키지는 저장소의 외부 구성 요소 문서에서 확인할 수 있습니다.',
  'MPL 2.0 구성 요소는 각 항목의 고지문에서 해당 버전의 소스 다운로드 주소를 확인하세요.',
  'Windows 실행용 ZIP에 포함된 Node.js의 고지 원문은 runtime/LICENSE에 있습니다. 별도 설치하는 Git, Codex, WebView2 런타임과 사용자 플러그인은 각 공급자의 고지를 따릅니다.',
];
const data = { scope, packages, texts: [...ids.keys()], lockDigest };
const json = await format(JSON.stringify(data), { parser: 'json', printWidth: 100 });

// This separate npm project is installed in a disposable QA folder. Only its
// manifests ship with the source, no fixture modules or assets go into the app.
const fixture = new Map();
const fixtureLock = parse(root, 'scripts/windows-fixture/package-lock.json').packages;
for (const [path, spec] of Object.entries(fixtureLock)) {
  if (!path || (spec.os && !spec.os.includes('win32')) || (spec.cpu && !spec.cpu.includes('x64')))
    continue;
  const name = spec.name ?? path.split('node_modules/').at(-1);
  assert(
    spec.license &&
      spec.integrity?.startsWith('sha512-') &&
      spec.resolved?.startsWith('https://registry.npmjs.org/' + name + '/-/'),
    '테스트 전용 의존성의 출처와 라이선스를 확인하세요. ' + name,
  );
  fixture.set(name + '@' + spec.version, {
    name,
    version: spec.version,
    license: spec.license,
    url: 'https://www.npmjs.com/package/' + name + '/v/' + spec.version,
  });
}
const groups = ['npm', 'Rust', '기타', 'test'];
const sections = groups.map((kind, i) => {
  const rows =
    kind === 'test'
      ? [...fixture.keys()].sort().map((key) => fixture.get(key))
      : packages.filter((p) => p.kind === kind);
  const heading = [
    'JavaScript와 TypeScript',
    'Rust 크레이트',
    '번들 구성 요소와 표준 라이브러리',
    'Windows 격리 테스트 전용 환경',
  ][i];
  return [
    '## ' + heading + ' · ' + rows.length + '개',
    '',
    ...(kind === 'test'
      ? [
          '[별도 잠금 파일](scripts/windows-fixture/package-lock.json)에 따른 Windows x64 검사 환경의 목록입니다. 이 설치본은 테스트가 끝나면 삭제됩니다. 앱 목록과 겹치는 항목이 있으며 위 총계에는 더하지 않습니다.',
          '',
        ]
      : []),
    '| 구성 요소 및 출처 | 버전 | 라이선스 |',
    '| --- | --- | --- |',
    ...rows.map(
      (p) => '| [' + p.name + '](' + p.url + ') | ' + p.version + ' | ' + p.license + ' |',
    ),
  ].join('\n');
});
const markdown = [
  '# 외부 구성 요소와 라이선스',
  '',
  'Oh My Dev Company의 자체 소스 코드에는 [MIT 라이선스](LICENSE)가 적용됩니다. 데스크톱 아이콘은 [자체 제작한 도안](scripts/icon.mjs)입니다. 외부 구성 요소에는 각 저작권자의 라이선스가 적용됩니다.',
  '',
  '총 ' +
    packages.length +
    '개 항목의 [저작권 표시와 라이선스 원문](apps/web/src/thirdParty.json)은 **전역 설정 → 앱 정보 → 오픈소스 고지**에서 검색할 수 있습니다. 같은 생태계에서 이름과 버전이 같은 항목은 한 번만 표시합니다. JSON의 각 항목에 있는 `texts` 번호는 최상위 `texts` 배열의 0부터 시작하는 위치입니다.',
  '',
  ...scope.map((line) => '- ' + line),
  '',
  '## 주요 구성 요소의 용도',
  '',
  '| 사용처 | 구성 요소 |',
  '| --- | --- |',
  '| 업무 화면과 아이콘 | React, React DOM, Material UI, Emotion, Lucide, Feather |',
  '| 업무 흐름과 데이터 갱신 | React Flow, TanStack Query |',
  '| Windows 데스크톱 창 | Tauri, WebView2 로더 |',
  '| 로컬 서버와 데이터 저장 | Axum, Tokio, rusqlite, SQLite, Fastify |',
  '| 코드 검사와 화면 빌드 | QuickJS, TypeScript, Vite, Rollup, esbuild |',
  '',
  '## 고지 범위와 출처',
  '',
  '- [라이선스별 배포 조건, 검사 도구 및 바이너리 검토 절차](docs/dependency-review.md)를 확인하세요.',
  '- 기준은 [npm 잠금 파일](package-lock.json), [네이티브 서버](apps/native/Cargo.lock)와 [데스크톱](apps/desktop/Cargo.lock)의 Cargo 의존성 및 Rust ' +
    rustVersion +
    '의 표준 라이브러리입니다. 대상은 `' +
    target +
    '`입니다.',
  '- `lucide-react`에는 Lucide의 ISC 고지와 Feather의 MIT 고지가 모두 포함됩니다. QuickJS는 `@jitl/quickjs-wasmfile-release-sync`에 들어 있습니다. TypeScript와 Vite 등은 배포 패키지에 포함된 추가 고지를 함께 수록했습니다.',
  '- 개별 라이선스 파일이 없는 항목의 고지는 동일 버전의 @napi-rs/canvas와 esbuild, [abstract-logging의 작성자 및 MIT 선언](https://www.npmjs.com/package/abstract-logging/v/2.0.1), [WebView2 Rust 바인딩](https://github.com/wravery/webview2-rs/blob/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE)과 [매크로](https://github.com/wravery/webview2-rs/blob/dffa41a8a46d3f5565eefbff2de57d38d399f158/LICENSE), selectors에 명시된 MPL 2.0을 기준으로 보완했습니다.',
  '- [SQLite](https://www.sqlite.org/copyright.html)는 libsqlite3-sys가 포함하는 퍼블릭 도메인 라이브러리입니다. [Microsoft의 로더 고지](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47/License)는 함께 제공되는 WebView2Loader.dll에 해당합니다.',
  '',
  '### MPL 2.0 소스 받기',
  '',
  '다음 구성 요소의 소스는 [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/)에 따라 제공됩니다. 아래에서 각 버전의 원본 소스 압축 파일을 받을 수 있습니다. 재배포 전 [Mozilla의 배포 안내](https://www.mozilla.org/en-US/MPL/2.0/FAQ/#q8)와 수정한 파일의 소스 제공 여부를 확인하세요.',
  '',
  ...packages
    .filter((p) => p.license === 'MPL-2.0')
    .map(
      (p) =>
        '- [' +
        p.name +
        ' ' +
        p.version +
        '](https://crates.io/api/v1/crates/' +
        p.name +
        '/' +
        p.version +
        '/download)',
    ),
  '',
  '## 고지 갱신',
  '',
  'Windows x64에서 `npm.cmd ci`와 두 Rust 앱 빌드를 마친 후 `npm.cmd run notices`로 이 문서와 앱 고지를 다시 만듭니다. 동일한 빌드 환경에서 `npm.cmd run notices:check`로 결과를 대조합니다. 릴리스에 사용하는 Rust 버전이나 대상 플랫폼이 달라졌다면 그 환경에서 다시 생성하세요. 빌드 산출물에 별도로 추가한 자산과 런타임은 실제 배포 전에 확인하세요.',
  '',
  sections.join('\n\n'),
  '',
].join('\n');

function publish(path, content) {
  const file = join(root, path);
  if (check) {
    if (read(file) !== content.trim())
      throw new Error(path + ' 고지가 오래되었습니다. npm.cmd run notices를 실행하세요.');
  } else writeFileSync(file, content);
}
publish('apps/web/src/thirdParty.json', json);
publish('THIRD_PARTY_NOTICES.md', markdown);
console.log(
  '오픈소스 고지 ' +
    (check ? '검증' : '갱신') +
    ' 완료 · ' +
    packages.length +
    '개 항목 · 고지문 ' +
    ids.size +
    '건',
);
