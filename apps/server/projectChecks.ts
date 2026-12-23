import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import ts from 'typescript';
import { cleanMessage, type Source } from './analysisPolicy.ts';
import { testPath } from './testPaths.ts';

type Modules = Record<string, string>;
type Counts = { passed: number; failed: number; skipped: number };

function compile(files: Source[], baseline = false): Modules {
  const modules: Modules = Object.create(null);
  for (const file of files) {
    if (/\.json$/i.test(file.path)) {
      modules[file.path] = 'module.exports = JSON.parse(' + JSON.stringify(file.text) + ');';
    } else if (/\.[cm]?[jt]sx?$/i.test(file.path) && !/\.d\.ts$/i.test(file.path)) {
      const result = ts.transpileModule(file.text, {
        fileName: file.path.replace(/\.[cm]([jt]s)$/i, '.$1'),
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
          allowJs: true,
        },
        reportDiagnostics: true,
      });
      if (result.diagnostics?.some((d) => d.category === ts.DiagnosticCategory.Error)) {
        // Keep a valid candidate test runnable after fixing syntax errors in the old tree.
        if (baseline) continue;
        throw Error('syntax');
      }
      modules[file.path] = result.outputText.replace(/^#![^\n]*/, '');
    }
  }
  return modules;
}

// Serialized into QuickJS. Keep all module resolution, assertions and test callbacks in the guest.
// Guest Function constructors cannot reach the runner's lexical scope or any host bindings.
async function suite(modules: Modules, entry: string) {
  const unsupported = Symbol();
  const cases: (() => unknown)[] = [];
  let passed = 0,
    failed = 0,
    skipped = 0;
  const ok = (value: unknown) => {
    if (!value) throw Error();
  };
  function deep(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    const proto = Object.getPrototypeOf(a);
    if (proto !== Object.getPrototypeOf(b)) return false;
    if (
      ![null, Object.prototype, Array.prototype].includes(proto) ||
      Object.getOwnPropertySymbols(a).length ||
      Object.getOwnPropertySymbols(b).length
    )
      throw unsupported;
    if (Array.isArray(a) && (!Array.isArray(b) || a.length !== b.length)) return false;
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((k) => Object.hasOwn(b, k) && deep(Reflect.get(a, k), Reflect.get(b, k)))
    );
  }
  const equal = (a: unknown, b: unknown) => ok(Object.is(a, b));
  const notEqual = (a: unknown, b: unknown) => ok(!Object.is(a, b));
  const deepEqual = (a: unknown, b: unknown) => ok(deep(a, b));
  const notDeepEqual = (a: unknown, b: unknown) => ok(!deep(a, b));
  const assert = Object.freeze(
    Object.assign(ok, {
      ok,
      strict: ok,
      fail: () => ok(false),
      equal,
      strictEqual: equal,
      notEqual,
      notStrictEqual: notEqual,
      deepEqual,
      deepStrictEqual: deepEqual,
      notDeepEqual,
      notDeepStrictEqual: notDeepEqual,
      match: (s: string, re: RegExp) =>
        ok(typeof s === 'string' && re instanceof RegExp && re.test(s)),
      throws: (fn: () => unknown, expected?: unknown) => {
        try {
          fn();
        } catch (e) {
          if (e === unsupported) throw e;
          if (expected instanceof RegExp) return ok(expected.test(String(e)));
          if (expected !== undefined && typeof expected !== 'string') throw unsupported;
          return;
        }
        ok(false);
      },
    }),
  );
  const skip = () => {
    skipped++;
  };
  function test(...args: unknown[]) {
    const fn = args.pop();
    if (typeof fn !== 'function' || fn.length || args.some((arg) => typeof arg !== 'string')) {
      skip();
      return;
    }
    cases.push(() => fn());
  }
  Object.freeze(Object.assign(test, { test, it: test, skip, todo: skip }));
  const cache: Record<string, { exports: unknown }> = Object.create(null);
  function load(path: string): unknown {
    if (cache[path]) return cache[path].exports;
    const mod = (cache[path] = { exports: {} });
    const require = (id: string) => {
      if (id === 'node:test') return test;
      if (id === 'node:assert/strict' || id === 'assert/strict') return assert;
      if (!/^\.{1,2}\//.test(id)) throw unsupported;
      const parts = path.split('/').slice(0, -1);
      for (const part of id.split('/')) {
        if (part === '..') {
          if (!parts.pop()) throw unsupported;
        } else if (part && part !== '.') parts.push(part);
      }
      const p = parts.join('/');
      for (const target of [
        p,
        p.replace(/\.js$/, '.ts'),
        p + '.ts',
        p + '.js',
        p + '/index.ts',
        p + '/index.js',
      ])
        if (Object.hasOwn(modules, target)) return load(target);
      throw unsupported;
    };
    new Function('module', 'exports', 'require', '"use strict";\n' + modules[path])(
      mod,
      mod.exports,
      require,
    );
    return mod.exports;
  }
  try {
    load(entry);
    if (!cases.length && !skipped) skip();
    for (const run of cases) {
      try {
        await run();
        passed++;
      } catch (e) {
        if (e === unsupported) skip();
        else failed++;
      }
    }
  } catch (e) {
    if (e === unsupported) skip();
    else failed++;
  }
  return passed + ',' + failed + ',' + skipped;
}

function execute(engine: QuickJSWASMModule, modules: Modules, entry: string): Counts {
  if (!/['"]node:test['"]/.test(modules[entry])) return { passed: 0, failed: 0, skipped: 1 };
  const vm = engine.newContext();
  try {
    vm.runtime.setMemoryLimit(16 * 1024 * 1024);
    vm.runtime.setMaxStackSize(256 * 1024);
    const deadline = Date.now() + 500;
    vm.runtime.setInterruptHandler(() => Date.now() > deadline);
    const script =
      '(' + suite.toString() + ')(' + JSON.stringify(modules) + ',' + JSON.stringify(entry) + ')';
    const result = vm.evalCode(script, 'project-check.js', { type: 'global' });
    if (result.error) {
      result.error.dispose();
      throw Error('evaluation');
    }
    try {
      const jobs = vm.runtime.executePendingJobs(2048);
      if (jobs.error) {
        jobs.error.dispose();
        throw Error('job');
      }
      const state = vm.getPromiseState(result.value);
      if (state.type !== 'fulfilled') {
        if (state.type === 'rejected') state.error.dispose();
        throw Error('promise');
      }
      try {
        if (vm.runtime.hasPendingJob() || vm.typeof(state.value) !== 'string')
          throw Error('incomplete');
        const value = vm.getString(state.value);
        if (!/^\d{1,6},\d{1,6},\d{1,6}$/.test(value)) throw Error('invalid');
        const [passed, failed, skipped] = value.split(',').map(Number);
        return { passed, failed, skipped };
      } finally {
        state.value.dispose();
      }
    } finally {
      result.value.dispose();
    }
  } finally {
    vm.dispose();
  }
}

export async function runProjectChecks(original: Source[], current: Source[]) {
  const entries = current.filter((f) => testPath.test(f.path));
  const checks: string[] = [];
  let ok = true;
  if (original.some((f) => testPath.test(f.path) && !entries.some((e) => e.path === f.path)))
    return { ok: false, checks: ['실패 · 기존 테스트 파일이 사라졌습니다.'] };
  if (!entries.length) return { ok, checks };
  try {
    const engine = await newQuickJSWASMModuleFromVariant(variant);
    const baseline = compile(original, true);
    const candidate = compile(current);
    const frozen = { ...candidate };
    for (const { path } of entries) if (baseline[path]) frozen[path] = baseline[path];
    const deadline = Date.now() + 3000;
    for (const { path } of entries) {
      if (Date.now() > deadline) throw Error('timeout');
      const label = cleanMessage(path).slice(-100);
      const runs = [{ code: candidate, label }];
      if (baseline[path] && baseline[path] !== candidate[path])
        runs.unshift({ code: frozen, label: label + ' (원래 검사)' });
      for (const run of runs) {
        const { passed, failed, skipped } = execute(engine, run.code, path);
        const before = skipped && baseline[path] ? execute(engine, baseline, path) : undefined;
        const lost =
          (before && before.passed + before.failed > passed + failed) ||
          (skipped && !original.some((f) => f.path === path));
        const status =
          failed || lost ? '실패' : skipped ? (passed ? '일부 미검증' : '미검증') : '통과';
        if (failed || lost) ok = false;
        checks.push(
          status +
            ' · 격리 테스트 ' +
            run.label +
            ' · 통과 ' +
            passed +
            '건 · 실패 ' +
            failed +
            '건' +
            (skipped ? ' · 미실행 ' + skipped + '건 (지원 범위·의존성·건너뛰기)' : '') +
            (lost ? (before ? ' · 기존 검사 누락' : ' · 새 검사 미실행') : ''),
        );
      }
    }
  } catch {
    ok = false;
    checks.push(
      '실패 · 프로젝트 테스트를 끝내지 못했습니다. 구문·비동기 작업·실행 한도를 확인하세요.',
    );
  }
  return { ok, checks };
}
