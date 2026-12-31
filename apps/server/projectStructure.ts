import { posix } from 'node:path';
import type { ProjectStructure } from '../../packages/contracts/knowledge.ts';
import { digest } from './analysisPolicy.ts';
import { checkedPath, localRoot, textFile, sensitive } from './inventory-files.ts';
import { discoveryAllowed } from './sourceDiscovery.ts';

const presence = new Map(
  Object.entries({
    'package-lock.json': 'npm',
    'yarn.lock': 'Yarn',
    'pnpm-lock.yaml': 'pnpm',
    'pnpm-workspace.yaml': 'pnpm workspace',
    'bun.lock': 'Bun',
    'tsconfig.json': 'TypeScript',
    'tsconfig.app.json': 'TypeScript',
    'Cargo.lock': 'Cargo',
    'poetry.lock': 'Poetry',
    'uv.lock': 'uv',
    'pytest.ini': 'pytest',
    'AGENTS.md': 'AGENTS.md',
    'AGENTS.override.md': 'AGENTS.override.md',
    '.editorconfig': 'EditorConfig',
  }),
);
const manifests = new Set(['package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml']);

// Recognize declarations, never return values or execute a project-defined command.
function labels(name: string, body: string): string[] {
  const found = new Set<string>();
  if (name === 'package.json') {
    const pkg = JSON.parse(body);
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw Error('invalid package');
    found.add('JS/TS');
    if (pkg.workspaces) found.add('workspace');
    for (const [dep, title] of Object.entries({
      react: 'React',
      next: 'Next.js',
      vue: 'Vue',
      vite: 'Vite',
      vitest: 'Vitest',
      typescript: 'TypeScript',
      '@playwright/test': 'Playwright',
      svelte: 'Svelte',
      express: 'Express',
      fastify: 'Fastify',
      jest: 'Jest',
      eslint: 'ESLint',
      prettier: 'Prettier',
      '@biomejs/biome': 'Biome',
    })) {
      if (
        [pkg.dependencies, pkg.devDependencies, pkg.peerDependencies].some(
          (d) => d && typeof d[dep] === 'string',
        )
      )
        found.add(title);
    }
    const manager =
      typeof pkg.packageManager === 'string' && /^(npm|pnpm|yarn|bun)@/.exec(pkg.packageManager);
    if (manager) found.add(manager[1]);
    if (
      typeof pkg.engines?.node === 'string' ||
      (typeof pkg.scripts?.test === 'string' && /^node --test(?: |$)/.test(pkg.scripts.test))
    )
      found.add('Node.js');
    for (const key of ['build', 'test', 'lint', 'typecheck', 'format', 'check'])
      if (typeof pkg.scripts?.[key] === 'string') found.add(key);
  } else {
    const rust = name === 'Cargo.toml';
    found.add(rust ? 'Rust' : 'Python');
    const text = body.replace(/#.*$/gm, '').toLowerCase();
    if (rust && /^\s*\[workspace\]/m.test(text)) found.add('Cargo workspace');
    if (rust && /^\s*\[package\]/m.test(text)) found.add('Cargo package');
    const deps = rust
      ? ['Axum', 'Tauri', 'Tokio']
      : ['pytest', 'FastAPI', 'Django', 'Flask', 'Ruff', 'Poetry'];
    for (const tool of deps)
      if (
        new RegExp(
          '(?:^|\\s|["\\x27]|\\[tool\\.)' + tool.toLowerCase() + '(?=[\\s"\\x27.,<>=~\\[\\]!;]|$)',
          'm',
        ).test(text)
      )
        found.add(tool);
  }
  return [...found];
}

export function projectStructure(
  root: string,
  tracked: string[],
  folders: string[],
  pinned: string[],
) {
  const dir = localRoot(root);
  const packages = new Map<string, Set<string>>();
  const inputs: string[][] = [];
  const exact = new Set(pinned);
  let attempts = 0,
    partial = false,
    workflows = 0,
    budget = 1024 * 1024;
  for (const path of tracked) {
    const name = posix.basename(path),
      base = posix.dirname(path);
    const workflow = folders.includes('.') && /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path);
    if (!workflow && !presence.has(name) && !manifests.has(name)) continue;
    // Check the parent folder against the same discovery filters as ordinary code.
    if (!workflow && !exact.has(path) && !discoveryAllowed(posix.join(base, 'probe.ts'), folders))
      continue;
    if (attempts++ >= 128 || budget <= 0) {
      partial = true;
      break;
    }
    if (sensitive(path)) {
      partial = true;
      continue;
    }
    try {
      if (workflow || presence.has(name)) {
        if (!checkedPath(dir, path)) continue;
        inputs.push([path, 'present']);
        if (workflow) {
          workflows++;
          continue;
        }
      }
      const tools = packages.get(base) ?? new Set<string>();
      const marker = presence.get(name);
      if (marker) tools.add(marker);
      else {
        const body = textFile(dir, path, Math.min(budget, 128 * 1024));
        if (body === null) continue;
        budget -= Buffer.byteLength(body);
        inputs.push([path, digest(body)]);
        if (sensitive(body)) {
          partial = true;
          continue;
        }
        for (const label of labels(name, body)) tools.add(label);
      }
      packages.set(base, tools);
    } catch {
      partial = true;
    }
  }
  if (!inputs.length && !partial) return;
  const structure: ProjectStructure = {
    packages: [...packages]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, tools]) => ({ path, tools: [...tools].sort() })),
    workflows,
    partial,
  };
  return { structure, stamp: digest([inputs, structure]) };
}
