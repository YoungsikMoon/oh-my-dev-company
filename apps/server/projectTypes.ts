import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import ts from 'typescript';
import type { Source } from './analysisPolicy.ts';

const task = 'office:project-types';
const root = '/selected/';
const tsFile = /\.[cm]?tsx?$/i;
const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2023,
  lib: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  allowJs: true,
  checkJs: false,
  noUncheckedSideEffectImports: true,
  resolveJsonModule: true,
  jsx: ts.JsxEmit.Preserve,
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  types: [],
  typeRoots: [],
  libReplacement: false,
};
type Result = { ok: boolean; checks: string[] };
type Issue = { key: string; at: string; code: number; missing: boolean };

// Only the app's installed compiler determines which files are read from disk.
// Even triple-slash paths, packages and absolute imports see only the virtual map.
function libraries() {
  const dir = dirname(ts.getDefaultLibFilePath(options));
  const files = new Map<string, string>();
  for (const name of readdirSync(dir)) {
    if (/^lib(?:\.[a-z0-9-]+)*\.d\.ts$/.test(name))
      files.set('/lib/' + name, readFileSync(join(dir, name), 'utf8'));
  }
  return { files, parsed: new Map<string, ts.SourceFile>() };
}

function diagnose(files: Source[], libs: ReturnType<typeof libraries>): Issue[] {
  if (!files.some((f) => tsFile.test(f.path))) return [];
  const text = new Map(libs.files);
  for (const { path, text: content } of files) text.set(root + path, content);
  const host: ts.CompilerHost = {
    getSourceFile: (name, version) => {
      const cached = libs.parsed.get(name);
      if (cached) return cached;
      const content = text.get(name);
      if (content === undefined) return;
      const source = ts.createSourceFile(name, content, version);
      // Only immutable standard library ASTs are shared between the two programs.
      if (libs.files.has(name)) libs.parsed.set(name, source);
      return source;
    },
    getDefaultLibFileName: () => '/lib/lib.es2023.d.ts',
    getDefaultLibLocation: () => '/lib',
    readFile: (name) => text.get(name),
    fileExists: (name) => text.has(name),
    getCurrentDirectory: () => root,
    getDirectories: () => [],
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    writeFile: () => {
      throw Error('no emit');
    },
    resolveModuleNameLiterals: (names, from) =>
      names.map(({ text: id }) => {
        if (!/^\.{1,2}\//.test(id)) return { resolvedModule: undefined };
        const { resolvedModule } = ts.resolveModuleName(id, from, options, host);
        return {
          resolvedModule: resolvedModule?.resolvedFileName.startsWith(root)
            ? resolvedModule
            : undefined,
        };
      }),
  };
  const program = ts.createProgram(
    files.filter((f) => tsFile.test(f.path)).map((f) => root + f.path),
    options,
    host,
  );
  const diagnostics = [
    ...program.getOptionsDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...program.getSyntacticDiagnostics(),
    ...program.getSemanticDiagnostics(),
  ];
  return diagnostics
    .filter((d) => d.category === ts.DiagnosticCategory.Error)
    .map((d) => {
      const { code, file, start = 0, length = 0 } = d;
      const path = file?.fileName.slice(root.length) ?? '';
      const line = file ? file.getLineAndCharacterOfPosition(start).line + 1 : 0;
      const token = file?.text.slice(start, start + length) ?? '';
      // Match a multiset, not line numbers. Moving a declaration is not a new failure.
      const key = JSON.stringify([
        path,
        code,
        token,
        ts.flattenDiagnosticMessageText(d.messageText, ' '),
      ]);
      const at =
        (path ? path.slice(-70).replace(/[\x00-\x1f]/g, ' ') + ':' + line + ' ' : '') + 'TS' + code;
      const missing =
        (code === 2307 && !/^['"]\.{1,2}\//.test(token)) ||
        [2688, 2580, 2591, 7016, 7026].includes(code) ||
        (code === 2503 && token === 'NodeJS');
      return { key, at, code, missing };
    });
}

function compare(original: Source[], current: Source[]): Result {
  const libs = libraries();
  const baseline = new Map<string, number>();
  for (const { key } of diagnose(original, libs)) baseline.set(key, (baseline.get(key) ?? 0) + 1);
  const added: string[] = [],
    existing: string[] = [],
    missing: string[] = [];
  for (const { key, at, code, missing: dependency } of diagnose(current, libs)) {
    const n = baseline.get(key) ?? 0;
    if (n) baseline.set(key, n - 1);
    if (dependency || (code === 2307 && n)) missing.push(at);
    else (n ? existing : added).push(at);
  }
  const checks: string[] = [];
  function report(title: string, list: string[]) {
    if (list.length)
      checks.push(
        title +
          ' ' +
          list.length +
          '건 · ' +
          list.slice(0, 3).join(', ') +
          (list.length > 3 ? ' 외' : ''),
      );
  }
  report('실패 · TypeScript 신규 오류', added);
  report('주의 · TypeScript 기존 오류', existing);
  report('미검증 · TypeScript 선택 밖 의존성·외부 타입', missing);
  if (!checks.length) checks.push('통과 · 선택한 TypeScript 파일의 격리 타입 검사');
  return { ok: !added.length, checks };
}

if (!isMainThread && workerData?.task === task) {
  parentPort!.postMessage(compare(workerData.original, workerData.current));
}

// Limit runaway type instantiation and keep the application event loop responsive.
export async function runProjectTypes(original: Source[], current: Source[]): Promise<Result> {
  if (!current.some((f) => tsFile.test(f.path) && !/\.d\.[cm]?ts$/i.test(f.path)))
    return { ok: true, checks: [] };
  const failed = {
    ok: false,
    checks: ['실패 · TypeScript 검사가 중단됐습니다. 선택 범위와 실행 한도를 확인하세요.'],
  };
  try {
    const { cleanMessage } = await import('./analysisPolicy.ts');
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { task, original, current },
      resourceLimits: { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 24 },
      execArgv: ['--experimental-strip-types', '--no-warnings'],
      env: {},
    });
    return await new Promise<Result>((resolve) => {
      const limit = setTimeout(() => {
        void worker.terminate();
        resolve(failed);
      }, 12000);
      worker.once('message', (result: Result) =>
        resolve({ ok: result.ok, checks: result.checks.map(cleanMessage) }),
      );
      worker.once('error', () => resolve(failed));
      worker.once('exit', () => {
        clearTimeout(limit);
        resolve(failed);
      });
    });
  } catch {
    return failed;
  }
}
