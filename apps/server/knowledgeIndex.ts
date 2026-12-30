import type { DatabaseSync } from 'node:sqlite';
import { extname } from 'node:path';
import { projectStructure } from './projectStructure.ts';
import type { KnowledgeFile, ProjectStructure } from '../../packages/contracts/knowledge.ts';
import type { AiSettingsData } from '../../packages/contracts/ai.ts';
import { digest } from './analysisPolicy.ts';
import { sourceCommit, trackedSources } from './developmentGit.ts';
import {
  discoveryAllowed,
  imports,
  isTest,
  normalize,
  validateDiscoveryFolders,
} from './sourceDiscovery.ts';
import { readSources, sensitive } from './inventory-files.ts';
import { reject } from './projects.ts';

export type IndexContext = { db: DatabaseSync; projectId: string };
type Policy = AiSettingsData['project'];
type FreshFiles = Map<string, ReturnType<typeof readSources>[number]>;
type Fact = KnowledgeFile & { hash: string; capped?: boolean };
export type Snapshot = {
  scope: string;
  commit: string;
  catalog: string;
  stamp: string;
  updatedAt: string;
  files: Fact[];
  structure?: ProjectStructure;
  reused: number;
  scanned: number;
  truncated: boolean;
};
export function indexState({ db, projectId }: IndexContext) {
  const row = db
    .prepare('SELECT revision,snapshot FROM project_knowledge WHERE projectId=?')
    .get(projectId);
  return {
    revision: Number(row?.revision ?? 0),
    snapshot: row?.snapshot ? (JSON.parse(String(row.snapshot)) as Snapshot) : undefined,
  };
}
export function policyKey(root: string, policy: Policy) {
  return digest([root, policy.enabled, policy.discoveryFolders ?? [], policy.sources]);
}
function language(path: string) {
  const ext = extname(path).slice(1).toLowerCase();
  if (/^[cm]?tsx?$/.test(ext)) return 'TypeScript';
  if (/^[cm]?jsx?$/.test(ext)) return 'JavaScript';
  return (
    (
      {
        rs: 'Rust',
        py: 'Python',
        java: 'Java',
        go: 'Go',
        cs: 'C#',
        kt: 'Kotlin',
        rb: 'Ruby',
        vue: 'Vue',
        swift: 'Swift',
        php: 'PHP',
      } as Record<string, string>
    )[ext] ?? ext.toUpperCase()
  );
}
function roles(path: string, text: string) {
  const matches: string[] = [];
  if (
    /(?:^|\/)(?:index|entry|main|app|bootstrap|server|lib)\.[a-z]{1,6}$/i.test(path) ||
    /\bfn\s+main\s*\(/.test(text)
  )
    matches.push('진입점');
  if (
    /(?:^|\/)(?:routes?|controllers?|endpoints?|api)(?:[./]|$)/i.test(path) ||
    /\.(?:get|put|route|delete|post|patch)\s*\(\s*['"]\//.test(text)
  )
    matches.push('API');
  if (
    /(?:^|\/)(?:models?|schema|migrations?|database|entities|repositories|db)(?:[./]|$)/i.test(
      path,
    ) ||
    /\b(?:CREATE TABLE|ALTER TABLE)\b/i.test(text)
  )
    matches.push('데이터 모델');
  if (/(?:^|\/)(?:shared|common|components|utils|contracts)(?:[./]|$)/i.test(path))
    matches.push('공통 모듈');
  if (/\.(?:tsx|jsx|vue|svelte|html|css|scss)$/i.test(path)) matches.push('화면');
  if (isTest(path)) matches.push('회귀 검사');
  return matches;
}
function symbols(text: string) {
  const found = new Set<string>();
  for (const [, s] of text.matchAll(
    /^\s*(?:(?:pub|export|default|async|public|static|declare|abstract)\s+)*(?:class|struct|enum|fn|def|interface|type|func|function|const|let|trait|mod)\s+([a-zA-Z_][a-zA-Z_0-9]{1,54})\b/gm,
  )) {
    if (!sensitive(s) && !/(secret|token|password|apikey)/i.test(s)) found.add(s);
    if (found.size >= 14) break;
  }
  return [...found];
}
// No raw file bodies, strings, comments, authors or arbitrary import requests persist.
// Always hash fresh local bytes. Timestamp reuse is unsafe even when HEAD matches.
export function collectIndex(
  root: string,
  policy: Policy,
  old?: Snapshot,
  fresh?: FreshFiles,
): Snapshot {
  if (!root || !policy.enabled || (!policy.discoveryFolders?.length && !policy.sources.length))
    reject('먼저 AI 작업 환경에서 사용할 소스 파일이나 자동 탐색 폴더를 지정해 주세요.', 409);
  const scope = policyKey(root, policy);
  const commit = sourceCommit(root);
  const folders = validateDiscoveryFolders(root, policy.discoveryFolders ?? []);
  const tracked = trackedSources(root);
  const candidates = [
    ...new Set([...policy.sources, ...tracked.filter((p) => discoveryAllowed(p, folders))]),
  ];
  const paths = candidates.slice(0, 256);
  const readable: ReturnType<typeof readSources> = [];
  let reused = 0,
    scanned = 0,
    truncated = candidates.length > paths.length,
    budget = 4 * 1024 * 1024;
  for (const path of paths) {
    if (budget <= 0) {
      truncated = true;
      break;
    }
    let src;
    try {
      [src] = readSources(root, [path]);
    } catch {
      truncated = true;
      continue;
    }
    const size = Buffer.byteLength(src.text);
    if (size > budget) {
      truncated = true;
      break;
    }
    budget -= size;
    readable.push(src);
    fresh?.set(src.path, src);
  }
  // The set of readable files can change without a rename or a new HEAD.
  const names = readable.map((src) => src.path);
  const catalog = digest(
    names.some((p) => /\.(?:pyi?|rs)$/i.test(p)) ? ['imports-v2', names] : names,
  );
  const previous = new Map(
    (old?.scope === scope && old.catalog === catalog ? old.files : []).map((f) => [f.path, f]),
  );
  const allowed = new Map(readable.map(({ path }) => [normalize(path), path]));
  const files: Fact[] = [];
  for (const src of readable) {
    const hash = digest(src.text);
    const known = previous.get(src.path);
    if (known?.hash === hash) {
      files.push(known);
      if (known.capped) truncated = true;
      reused++;
      continue;
    }
    const links = [...imports(src, allowed)];
    if (links.length > 24) truncated = true;
    files.push({
      path: src.path,
      hash,
      language: language(src.path),
      roles: roles(src.path, src.text),
      test: isTest(src.path),
      symbols: symbols(src.text),
      ...(links.length > 24 ? { capped: true } : {}),
      imports: links.slice(0, 24),
    });
    scanned++;
  }
  const environment = projectStructure(root, tracked, folders, policy.sources);
  if (sourceCommit(root) !== commit)
    reject('분석 중 Git 커밋이 바뀌었습니다. 다시 분석해 주세요.', 409);
  const stamp = digest([
    scope,
    commit,
    catalog,
    files.map((f) => [f.path, f.hash]),
    truncated,
    ...(environment ? [environment.stamp] : []),
  ]);
  return {
    ...(environment && { structure: environment.structure }),
    scope,
    commit,
    catalog,
    files,
    reused,
    scanned,
    truncated,
    stamp,
    updatedAt: new Date().toISOString(),
  };
}
export function publicFiles(snapshot: Snapshot) {
  const names = new Set(snapshot.files.map((f) => f.path));
  const incoming = new Map<string, string[]>();
  for (const file of snapshot.files) {
    for (const target of file.imports) {
      if (!names.has(target)) continue;
      const group = incoming.get(target) ?? [];
      if (group.length < 24) group.push(file.path);
      incoming.set(target, group);
    }
  }
  return snapshot.files.map(({ path, language, test, imports, symbols, roles }) => ({
    roles,
    usedBy: incoming.get(path) ?? [],
    path,
    language,
    test,
    imports: imports.filter((p) => names.has(p)),
    symbols,
  }));
}
// Owner opted in with refresh. Cache is optional and must not widen a source grant.
// Compare and swap on the previous snapshot so reset / scope changes win a race.
export function discoveryIndex(
  ctx: IndexContext | undefined,
  root: string,
  policy: Policy,
  fresh: FreshFiles,
) {
  if (!ctx) return [];
  const { snapshot, revision } = indexState(ctx);
  if (!snapshot || snapshot.scope !== policyKey(root, policy)) return [];
  const current = collectIndex(root, policy, snapshot, fresh);
  if (snapshot.stamp !== current.stamp) {
    const changed = ctx.db
      .prepare(
        'UPDATE project_knowledge SET snapshot=?,revision=revision+1 WHERE projectId=? AND revision=?',
      )
      .run(JSON.stringify(current), ctx.projectId, revision);
    if (!changed.changes) reject('지식이 변경되었습니다. 전송 대상을 다시 확인해 주세요.', 409);
  }
  return publicFiles(current);
}
