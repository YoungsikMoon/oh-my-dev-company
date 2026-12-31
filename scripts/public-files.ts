import { execFileSync, spawn } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { posix, resolve, relative, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

const rootFiles = new Set([
  '.gitattributes',
  '.gitignore',
  '.prettierrc',
  'AGENTS.md',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'LICENSE',
  'README.ko.md',
  'README.md',
  'SECURITY.md',
  'THIRD_PARTY_NOTICES.md',
  'package-lock.json',
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
]);

// Reject unknown file types instead of silently dropping new source files.
export function publicPath(path: string) {
  if (rootFiles.has(path)) return true;
  if (path === 'packages/contracts/external-report.schema.json') return true;
  // Only bundled UI catalogs. No arbitrary JSON imports or user dictionaries.
  if (
    /^apps\/web\/src\/locales\/(?:ko|en)\/(?:common|desk|projects|tasks|chat|workflow|delivery|tools|ade)\.json$/.test(
      path,
    )
  )
    return true;
  if (
    [
      'skills/omdc/SKILL.md',
      'skills/omdc/agents/openai.yaml',
      'skills/omdc/references/commands.md',
    ].includes(path)
  )
    return true;
  if (
    !/^[a-zA-Z0-9_./-]+$/.test(path) ||
    path
      .split('/')
      .some(
        (p) =>
          !p ||
          (p.startsWith('.') && p !== '.github') ||
          /^(?:node_modules|dist|target|gen|coverage|codex-home|ai-office-os-data|auth\.json|credentials\.json)$/i.test(
            p,
          ),
      )
  )
    return false;
  return /^(?:\.github\/[\w/-]+\.(?:md|yml)|docs\/[\w/-]+\.md|docs\/images\/[\w-]+\.(?:png|jpg)|examples\/order-flow\.json|apps\/desktop\/icons\/icon\.ico|apps\/desktop\/tauri\.conf\.json|apps\/web\/src\/thirdParty\.json|apps\/(?:desktop|native)\/Cargo\.(?:lock|toml)|scripts\/windows-fixture\/package(?:-lock)?\.json|scripts\/notices\/webview2\.txt|(?:apps|packages|scripts|tests)\/[\w/.-]+\.(?:ts|tsx|css|sql|rs|html|mjs|cjs))$/.test(
    path,
  );
}

// Only report categories and line numbers. Keep credential values out of CI logs.
export function sensitiveText(text: string) {
  if (
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\b(?:sk-(?:proj-|svcacct-)?[\w-]{20,}|gh[pousr]_[\w-]{22,}|github_pat_[\w-]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[\w-]{30,}|xox[baprs]-[\w-]{14,}|npm_[\w]{24,}|glpat-[\w-]{18,}|[rs]k_live_\w{10,}|eyJ[\w-]{9,}\.[\w-]{10,}\.[\w-]{8,})/.test(
      text,
    )
  )
    return 'credential';
  if (
    /\b(?:Bearer|Basic)\s+[0-9A-Za-z_.=-]{28,}|(?:https?|postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?):\/\/[^/@\s'":]+:[^/@\s"']{10,}@|https:\/\/(?:discord(?:app)?\.com\/api\/webhooks|hooks\.slack\.com\/services|api\.telegram\.org\/bot[0-9])/i.test(
      text,
    )
  )
    return 'authorization';
  if (
    /(?:["']?(?:password|passwd|api_?key|access_?key|auth_?token|access_?token|refresh_?token|client_?secret|secret|token)["']?\s*[:=]\s*["'\x60][\w+/.=-]{24,}["'\x60])/i.test(
      text,
    )
  )
    return 'embedded value';
  return '';
}

export function personalText(text: string) {
  if (
    /\b[a-z]:[\\/]+(?:users|documents and settings)[\\/]+|[a-z]:[\\/]+[^\\/ \r\n]+[\\/]+myapp[\\/]+|\/(?:Users|home)\/[\w.-]+\/|[a-z0-9._%+-]+@(?:gmail|outlook|hotmail|naver|daum|kakao|hanmail|nate|yahoo)\.(?:net|com)\b|\b01[016789][ -]?\d{3,4}[ -]?\d{4}\b/i.test(
      text,
    )
  )
    return 'personal details';
  return '';
}

export function git(root: string, args: string[]) {
  return execFileSync('git', args, {
    cwd: root,
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
}

function checkText(path: string, text: string) {
  const personal = !path.startsWith('tests/') && path !== 'apps/web/src/thirdParty.json';
  if (!sensitiveText(text) && (!personal || !personalText(text))) return;
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const category = sensitiveText(line) || (personal && personalText(line));
    if (category) throw new Error(path + ' line ' + (i + 1) + ' · ' + category);
  }
}

// Only local Markdown links can account for screenshots in this source tree.
// Compare Git paths case-sensitively, even on Windows. Never open a link target.
export function checkScreenshots(files: string[], guides: ReadonlyMap<string, string>) {
  const images = new Set(files.filter((file) => file.startsWith('docs/images/')));
  const used = new Set<string>();
  for (const [guide, text] of guides) {
    for (const match of text.matchAll(
      /\]\(<?([\w./-]+\.(?:jpg|png))>?(?:#[^\s)]*)?(?:\s+"[^"\n]*")?\)/gi,
    )) {
      const target = posix.join(posix.dirname(guide), match[1]);
      if (!target.startsWith('docs/images/')) continue;
      if (!images.has(target)) throw new Error('Missing screenshot · ' + guide + ' → ' + target);
      used.add(target);
    }
  }
  for (const image of images) {
    if (!used.has(image)) throw new Error('Unreferenced screenshot · ' + image);
  }
}

export function publicFiles(root: string) {
  if (
    realpathSync.native(git(root, ['rev-parse', '--show-toplevel']).trim()) !==
    realpathSync.native(root)
  )
    throw new Error('Expected the repository root');
  if (git(root, ['ls-files', '-ci', '--exclude-standard', '-z']))
    throw new Error('Tracked files match ignore rules');
  const files = git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
    .split('\0')
    .filter(Boolean)
    .sort();
  const unique = new Set(files.map((p) => p.toLowerCase()));
  if (unique.size !== files.length) throw new Error('Ambiguous or unmerged paths');
  for (const f of rootFiles) if (!files.includes(f)) throw new Error('Missing ' + f);
  const guides = new Map<string, string>();
  for (const [i, f] of files.entries()) {
    if (!publicPath(f))
      throw new Error('Review unexpected file at position ' + (i + 1) + ' in sorted file list');
    const full = resolve(root, f);
    const stat = lstatSync(full);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.size > 8 * 1024 * 1024 ||
      relative(realpathSync.native(root), realpathSync.native(full)) !== f.split('/').join(sep)
    )
      throw new Error('Unexpected file size or link · ' + f);
    const data = readFileSync(full);
    if (/\.(png|jpg|ico)$/.test(f)) {
      const prefix = f.endsWith('.png')
        ? '89504e470d0a1a0a'
        : f.endsWith('.jpg')
          ? 'ffd8ff'
          : '00000100';
      if (
        !data.subarray(0, 8).toString('hex').startsWith(prefix) ||
        /Exif\x00|xmpmeta|Photoshop 3\.0|(?:iTXt|zTXt|tEXt|eXIf)/.test(data.toString('latin1'))
      )
        throw new Error('Check image format or metadata · ' + f);
    } else {
      if (data.includes(0)) throw new Error('Unexpected binary · ' + f);
      const text = new TextDecoder('utf8', { fatal: true }).decode(data);
      checkText(f, text);
      if (f.endsWith('.md') && (f.startsWith('README') || f.startsWith('docs/')))
        guides.set(f, text);
    }
  }
  checkScreenshots(files, guides);
  return files;
}

// Include commit messages and additions on every local ref, even deleted files.
// A public clone should use fetch-depth: 0. Never print author addresses.
export async function checkHistory(root: string) {
  const proc = spawn(
    'git',
    [
      'log',
      '--all',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      '--diff-merges=first-parent',
      '-p',
      '--unified=0',
      '--format=%x00%H%x00%ae%x00%ce%n%B',
    ],
    { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const done = once(proc, 'close');
  let commits = 0,
    addresses = 0,
    found = false;
  for await (const line of createInterface({ input: proc.stdout, crlfDelay: Infinity })) {
    if (line.startsWith('\0')) {
      commits++;
      if (
        line
          .split('\0')
          .slice(2)
          .some(
            (s) => !/@(?:users\.noreply\.github\.com|.+\.invalid)$|^noreply@github.com$/i.test(s),
          )
      )
        addresses++;
    } else if (!line.startsWith('-') && sensitiveText(line)) found = true;
  }
  if ((await done)[0] !== 0 || found)
    throw new Error('History scan failed or a possible credential was found. Review locally.');
  return { commits, addresses };
}
