import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import ts from 'typescript';
import type { Source } from './analysisPolicy.ts';
import { sensitive } from './inventory-files.ts';
import { reject } from './projects.ts';

export type Case = { name: string; expression: string };
export function parseCases(raw: unknown): Case[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 6)
    reject('검증할 인수 조건 1~6개가 필요합니다.');
  return raw.map((c) => {
    if (
      !c ||
      typeof c.name !== 'string' ||
      !c.name.trim() ||
      c.name.length > 80 ||
      /[\r\n\x00-\x1f]/.test(c.name) ||
      typeof c.expression !== 'string' ||
      c.expression.length > 1800 ||
      !/\b(?:load|text)\s*\(/.test(c.expression) ||
      sensitive(c.name + '\n' + c.expression)
    )
      reject('격리 테스트의 이름과 검사식을 확인해 주세요.');
    return { name: c.name.trim(), expression: c.expression };
  });
}

// No tsconfig lookup, disk imports, target scripts, host callbacks or native modules.
function bundle(files: Source[]) {
  const code: string[] = [];
  for (const f of files) {
    if (/\.json$/i.test(f.path)) JSON.parse(f.text);
    if (!/\.[cm]?[jt]sx?$/i.test(f.path) || /\.d\.ts$/i.test(f.path)) continue;
    const result = ts.transpileModule(f.text, {
      fileName: f.path.replace(/\.[cm]([jt]s)$/i, '.$1'),
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        allowJs: true,
      },
      reportDiagnostics: true,
    });
    if (result.diagnostics?.some((d) => d.category === ts.DiagnosticCategory.Error))
      throw Error('syntax');
    code.push(
      '[' +
        JSON.stringify(f.path) +
        ']:function(module,exports,require){\n' +
        result.outputText.replace(/^#![^\n]*/, '') +
        '\n}',
    );
  }
  return [
    '"use strict";',
    'const sources = ' +
      JSON.stringify(Object.fromEntries(files.map((f) => [f.path, f.text]))) +
      ';',
    'const modules={' + code.join(',') + '};',
    'const cache=Object.create(null);',
    'function text(p){if(!Object.hasOwn(sources,p))throw Error();return sources[p]}',
    'function load(p){',
    ' if(!Object.hasOwn(modules,p))throw Error(); if(cache[p])return cache[p].exports;',
    ' const m=cache[p]={exports:{}};',
    ' modules[p](m,m.exports,s=>{',
    ' if(typeof s!=="string"||!s.startsWith("."))throw Error();',
    ' const parts=p.split("/"); parts.pop();',
    ' for(const b of s.split("/")){if(b===".."){if(!parts.length)throw Error();parts.pop()}else if(b!==".")parts.push(b)}',
    ' const path=parts.join("/");',
    ' return load([path,path+".ts",path+".js",path.replace(/\\.js$/,".ts")].find(k=>Object.hasOwn(modules,k)))',
    ' });return m.exports;',
    '}',
  ].join('\n');
}

export async function runChecks(
  original: Source[],
  current: Source[],
  tests: Case[],
  ownerFiles: string[][] = [],
) {
  let after: string;
  try {
    after = bundle(current);
  } catch {
    return { ok: false, checks: ['실패 · JS/TS 또는 JSON 구문을 확인해 주세요.'] };
  }
  let before: string | undefined;
  try {
    before = bundle(original);
  } catch {
    /* A syntax repair has a failing baseline. */
  }
  const engine = await newQuickJSWASMModuleFromVariant(variant);
  function test(code: string, expression: string) {
    const vm = engine.newContext();
    try {
      vm.runtime.setMemoryLimit(12 * 1024 * 1024);
      vm.runtime.setMaxStackSize(256 * 1024);
      const deadline = Date.now() + 500;
      vm.runtime.setInterruptHandler(() => Date.now() > deadline);
      const result = vm.evalCode(code + '\n;(' + expression + '\n) === true;', 'case.js', {
        type: 'global',
      });
      if (result.error) {
        result.error.dispose();
        return false;
      }
      try {
        return vm.eq(result.value, vm.true);
      } finally {
        result.value.dispose();
      }
    } finally {
      vm.dispose();
    }
  }
  let ok = true,
    detectsChange = false;
  const checks = tests.map(({ name, expression }) => {
    const passed = test(after, expression);
    if (!passed) {
      ok = false;
      return '실패 · ' + name;
    }
    if (before && test(before, expression)) return '유지 · ' + name;
    detectsChange = true;
    return '통과 · ' + name + (before ? ' (변경 전 실패)' : ' (변경 전 구문 오류로 비교 불가)');
  });
  if (!detectsChange)
    checks.push('실패 · 변경 전에는 실패하고 변경 후에는 통과하는 검사가 필요합니다.');
  // A passing test for one patch cannot stand in for a second, unrelated patch.
  // Keep all other changes in place so dependent proposals can be checked together.
  if (ok && detectsChange && ownerFiles.length > 1) {
    for (const files of ownerFiles) {
      const withoutOwner = current.flatMap((s) =>
        files.includes(s.path) ? original.filter((o) => o.path === s.path) : [s],
      );
      let baseline: string;
      try {
        baseline = bundle(withoutOwner);
      } catch {
        checks.push('담당 범위 비교 불가 · 변경 전 구문 오류 · ' + files.join(', '));
        continue;
      }
      if (tests.every(({ expression }) => test(baseline, expression))) {
        checks.push('실패 · 담당 범위의 변경을 확인할 검사가 필요합니다 · ' + files.join(', '));
        ok = false;
      }
    }
  }
  return { ok: ok && detectsChange, checks };
}
