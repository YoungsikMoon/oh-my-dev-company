import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import ts from 'typescript';
import type { Source } from './analysisPolicy.ts';
import { sensitive } from './inventory-files.ts';
import { reject } from './projects.ts';
import { provesConnection } from './integrationContract.ts';
import { orderBenchmark, orderPreset, validOrderProbe } from './orderBenchmark.ts';

export type Case = { name: string; expression: string };
const qaPrefix = '독립 QA · ';
const reservedName = /^(?:실제\s|격리 테스트|두 모듈 연결|독립 QA|브라우저 QA|검사 환경)/;

// Only unwrap presentation added by the model. Never infer an assertion,
// modify the expected value or discard a check that did not pass.
function unwrapExpression(raw: string) {
  const fence = /^```(?:js|javascript)?[ \t]*\r?\n([\s\S]+?)\r?\n```$/i.exec(raw.trim());
  const body = fence && !fence[1].includes('```') ? fence[1] : raw;
  return body.replace(/([^;\s])[ \t]*;[ \t]*$/, '$1');
}

export function parseCases(raw: unknown, model?: 'developer' | 'qa'): Case[] {
  const limit = model === 'qa' ? 4 : 6;
  if (!Array.isArray(raw) || !raw.length || raw.length > limit)
    reject(
      model === 'qa' ? '독립 검사 1~4개가 필요합니다.' : '검증할 인수 조건 1~6개가 필요합니다.',
    );
  return raw.map((c, i) => {
    const item = (model === 'qa' ? '독립 QA 검사 ' : '격리 검사 ') + (i + 1);
    if (!c || typeof c.name !== 'string' || typeof c.expression !== 'string')
      reject(item + '의 이름과 검사식은 문자열이어야 합니다.');
    if (c.expression.length > 1800) reject(item + '의 검사식이 1,800자를 초과했습니다.');
    if (sensitive(c.name + '\n' + c.expression)) reject(item + '에 민감 정보가 있어 중단했습니다.');

    let name = c.name.trim();
    if (model === 'qa' && name.startsWith(qaPrefix)) name = name.slice(qaPrefix.length).trim();
    if (reservedName.test(name))
      reject(item + '의 이름에 시스템 전용 접두어를 사용할 수 없습니다.');
    if (!name || (model ? name : c.name).length > 80 || /[\x00-\x1f\u2028\u2029]/.test(c.name)) {
      if (!model) reject(item + '의 이름은 한 줄로 1~80자여야 합니다.');
      name = '검사 항목 ' + (i + 1);
    }
    const expression = model ? unwrapExpression(c.expression) : c.expression;
    if (!/\b(?:load|text|exists)\s*\(/.test(expression))
      reject(item + '의 검사식에 load, text 또는 exists를 통한 대상 파일 확인이 없습니다.');
    if (sensitive(name + '\n' + expression)) reject(item + '에 민감 정보가 있어 중단했습니다.');
    return { name, expression };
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
    'function exists(p){return Object.hasOwn(sources,p)}',
    'function text(p){if(!exists(p))throw Error();return sources[p]}',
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
  criteria: string[] = [],
  independent = false,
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
      // Require an actual source read for an independent check. A mention in
      // a comment or an unexecuted branch is not evidence.
      const assertion = independent
        ? `(() => {
          let read = false;
          const observe = fn => p => { const value = fn(p); read = true; return value; };
          return ((load,text,exists) => (\n${expression}\n))(observe(load),observe(text),observe(exists)) === true && read;
        })()`
        : expression;
      const result = vm.evalCode(code + '\n;(' + assertion + '\n) === true;', 'case.js', {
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
  const checks = tests.map(({ name: label, expression }) => {
    // Keep system labels in the execution record, outside the next model's input cases.
    const name = independent ? qaPrefix + label : label;
    const passed = test(after, expression);
    if (!passed) {
      ok = false;
      return '실패 · ' + name;
    }
    if (before && test(before, expression)) return '유지 · ' + name;
    detectsChange = true;
    return '통과 · ' + name + (before ? ' (변경 전 실패)' : ' (변경 전 구문 오류로 비교 불가)');
  });
  // A regression case may legitimately pass on the original. The developer
  // suite still needs its own evidence of a change.
  if (independent) return { ok, checks };
  // A performance-only edit must preserve output. Only an owner-specified
  // measurement may replace the usual failing-before/passing-after witness.
  if (ok && criteria.length && criteria.every(timingTarget)) {
    if (!before || detectsChange || !timingOnly(original, current, tests, ownerFiles, criteria)) {
      checks.push(
        '실패 · 성능 목표는 지정한 기존 파일만 수정하고 측정과 다른 입력의 함수 반환값을 변경 전후에 직접 비교해야 합니다.',
      );
      return { ok: false, checks };
    }
    const timings = await measureGoalTimings(original, current, criteria);
    let passed = true;
    for (const [i, criterion] of criteria.entries()) {
      const timing = timings.get(criterion);
      if (timing?.verdict !== 'verified') passed = false;
      const status =
        timing?.verdict === 'verified'
          ? '통과'
          : timing?.verdict === 'missing'
            ? '실패 · 성능 미달'
            : '실패 · 성능 비교 불가';
      checks.push(status + ' · 기준 ' + (i + 1) + ' · ' + (timing?.reason ?? '측정 기록 없음'));
    }
    return { ok: passed, checks, timings };
  }
  if (!detectsChange)
    checks.push('실패 · 변경 전에는 실패하고 변경 후에는 통과하는 검사가 필요합니다.');
  // A passing test for one patch cannot stand in for a second, unrelated patch.
  // Keep all other changes in place so dependent proposals can be checked together.
  if (ok && detectsChange && ownerFiles.length > 1) {
    for (const files of ownerFiles) {
      const withoutOwner = [
        ...current.filter((s) => !files.includes(s.path)),
        ...original.filter((o) => files.includes(o.path)),
      ];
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
  const required = criteria.some((c) => c.includes('(@contract-v1)'));
  if (ok && detectsChange && (required || ownerFiles.length > 1)) {
    const integrationVerified = provesConnection(
      tests.map((t) => t.expression),
      original,
      current,
      ownerFiles,
      (control, expression) => {
        try {
          return test(bundle(control), expression);
        } catch {
          return true;
        }
      },
    );
    if (integrationVerified) {
      checks.push('통과 · 두 모듈 연결 · 함수 간 결과 전달 확인 · 양쪽 변경을 각각 제외하면 실패');
      return { ok: true, checks, integrationVerified };
    }
    if (required) {
      checks.push(
        '실패 · 두 모듈 연결 · 같은 두 함수를 다른 입력과 기대값 두 쌍으로 연결하고 양쪽 수정이 필요한지 검사하세요.',
      );
      ok = false;
    }
  }
  return { ok: ok && detectsChange, checks };
}

type Timing = {
  verdict: 'verified' | 'missing' | 'unknown';
  reason: string;
  medians?: { beforeMs: number; afterMs: number; improvementPercent: number };
  runsPerBatch?: number;
  sample?: { batch: number; beforeMs: number[]; afterMs: number[] };
};
const notMeasured = (reason: string): Timing => ({ verdict: 'unknown', reason });
const samples = 9;

function timingTarget(criterion: string) {
  const match =
    /^(\S+\.[cm]?[jt]s)\s+([a-zA-Z_$][\w$]*)\((.*)\)\s+실행\s*시간\s+([1-9]\d?)%\s*(?:이상\s*)?단축$/u.exec(
      criterion,
    );
  if (!match) return;
  const [, file, fn, inputs, target] = match;
  if (inputs === orderPreset) return { file, fn, args: [], target: Number(target), orders: true };
  try {
    const args: unknown[] = JSON.parse('[' + inputs + ']', (_, value) => {
      // Do not silently benchmark null or zero in place of a supplied number.
      if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0)))
        throw Error();
      return value;
    });
    return { file, fn, args, target: Number(target), orders: false };
  } catch {
    return;
  }
}

function timingOnly(
  original: Source[],
  current: Source[],
  tests: Case[],
  owners: string[][],
  criteria: string[],
) {
  if (owners.length > 1 || current.length !== original.length) return false;
  const changed = current.filter((s, i) => s.text !== original[i].text);
  if (changed.length !== 1 || current.some((s, i) => s.path !== original[i].path)) return false;
  const file = changed[0].path;
  if (owners.length && !owners[0].includes(file)) return false;
  // Only direct equality with a JSON literal counts as a separate functional
  // check. A loaded module, a source substring or "… || true" proves nothing.
  return criteria.every((criterion) => {
    const target = timingTarget(criterion);
    if (!target || target.file !== file) return false;
    return tests.some(({ expression }) => {
      const direct =
        /^load\(\s*(["'])([^"'\\]+)\1\s*\)\.([a-zA-Z_$][\w$]*)\((.*)\)\s*===\s*(.+)$/u.exec(
          expression.trim(),
        );
      if (!direct || direct[2] !== file || direct[3] !== target.fn) return false;
      try {
        const args: unknown[] = JSON.parse('[' + direct[4] + ']');
        const expected: unknown = JSON.parse(direct[5]);
        if (target.orders) return validOrderProbe(args, expected);
        return (
          ['boolean', 'number', 'string'].includes(typeof expected) &&
          args.length === target.args.length &&
          JSON.stringify(args) !== JSON.stringify(target.args)
        );
      } catch {
        return false;
      }
    });
  });
}

// Compare paired, alternating batches. A noisy target crossing is not a pass.
export function compareTiming(before: number[], after: number[], target: number): Timing {
  const sorted = (a: number[]) => [...a].sort((a, b) => a - b);
  if (
    before.length !== samples ||
    after.length !== samples ||
    [...before, ...after].some((n) => !Number.isFinite(n) || n < 0.1) ||
    target <= 0 ||
    target >= 100
  )
    return notMeasured('시간 표본이 부족하거나 측정하기에 너무 짧습니다.');
  const a = sorted(before),
    b = sorted(after);
  const changes = sorted(before.map((v, i) => 100 * (1 - after[i] / v)));
  const reason =
    'QuickJS 동일 입력 9쌍 · 묶음 중앙값 ' +
    a[4].toFixed(2) +
    ' → ' +
    b[4].toFixed(2) +
    ' ms · 단축률 중앙값 ' +
    changes[4].toFixed(1) +
    '% (중간 50% ' +
    changes[2].toFixed(1) +
    '~' +
    changes[6].toFixed(1) +
    '%)';
  if (
    [a, b].some((x) => (x[6] - x[2]) / x[4] > 0.25) ||
    (changes[2] < target && changes[6] >= target)
  )
    return notMeasured(reason + ' · 편차가 커 재확인 필요');
  return {
    verdict: changes[2] >= target ? 'verified' : 'missing',
    reason,
    // The median paired change is not the ratio of the two batch medians.
    medians: { beforeMs: a[4], afterMs: b[4], improvementPercent: changes[4] },
  };
}

// No model-chosen command or benchmark. The owner fixes the *same* source,
// function and literal JSON inputs or a versioned fixture. Execute only in QuickJS.
const orderSweep = `
  const sweep = () => {
    const data = parse(input), rows = data[0], queries = data[1];
    freeze(rows);
    for (let i=0; i<rows.length; i++) freeze(rows[i]);
    let out = '[';
    for (let i=0; i<queries.length; i++) {
      const part = fn(rows, freeze(queries[i]));
      if (typeof part !== 'string' || part.length > 2048) throw Error();
      out += (i ? ',' : '') + stringify(part);
    }
    return out + ']';
  };
`;

function workload(
  engine: QuickJSWASMModule,
  files: Source[],
  file: string,
  fn: string,
  args: unknown[],
  deadline: number,
  orders: boolean,
) {
  const vm = engine.newContext();
  try {
    vm.runtime.setMemoryLimit(12 * 1024 * 1024);
    vm.runtime.setMaxStackSize(256 * 1024);
    vm.runtime.setInterruptHandler(() => Date.now() > deadline);
    const init = vm.evalCode(
      bundle(files) +
        '\n;(() => {' +
        'const stringify=JSON.stringify, parse=JSON.parse, finite=Number.isFinite, is=Object.is, own=Object.hasOwn, freeze=Object.freeze, input=' +
        JSON.stringify(JSON.stringify(args)) +
        ';' +
        'const exports=load(' +
        JSON.stringify(file) +
        '), name=' +
        JSON.stringify(fn) +
        ';if(!own(exports,name))throw Error();const fn=exports[name];' +
        (orders ? orderSweep : '') +
        'return n=>{let first; for(let i=0;i<n;i++){const v=' +
        (orders ? 'sweep();' : 'fn(...parse(input));') +
        'const t=typeof v;if(t!=="boolean"&&t!=="string"&&!(t==="number"&&finite(v)))throw Error();' +
        (orders ? 'const out=v;' : 'const out=is(v,-0)?"-0":stringify(v);') +
        'if(i===0) first=out;else if(first!==out)throw Error();}return first;};})()',
    );
    if (init.error) {
      init.error.dispose();
      throw Error();
    }
    const call = init.value;
    return {
      batch(n: number) {
        const arg = vm.newNumber(n);
        try {
          const start = performance.now();
          const result = vm.callFunction(call, vm.undefined, arg);
          const ms = performance.now() - start;
          if (result.error) {
            result.error.dispose();
            throw Error();
          }
          const answer = result.value;
          try {
            return { value: vm.getString(answer), ms };
          } finally {
            answer.dispose();
          }
        } finally {
          arg.dispose();
        }
      },
      close() {
        call.dispose();
        vm.dispose();
      },
    };
  } catch (error) {
    vm.dispose();
    throw error;
  }
}

export async function measureGoalTimings(
  original: Source[],
  current: Source[],
  criteria: string[],
) {
  const result = new Map<string, Timing>();
  for (const criterion of criteria) {
    const parsed = timingTarget(criterion);
    if (!parsed) continue;
    const { file, fn, target, orders } = parsed;
    const fixture = orders ? orderBenchmark() : undefined;
    const args = fixture?.args ?? parsed.args;
    if (!original.some((f) => f.path === file) || !current.some((f) => f.path === file)) continue;
    const deadline = Date.now() + 1200;
    let a: ReturnType<typeof workload> | undefined, b: ReturnType<typeof workload> | undefined;
    try {
      const engine = await newQuickJSWASMModuleFromVariant(variant);
      a = workload(engine, original, file, fn, args, deadline, orders);
      b = workload(engine, current, file, fn, args, deadline, orders);
      const expected = a.batch(1).value;
      const changed = b.batch(1).value;
      if (fixture && (expected !== fixture.expected || changed !== fixture.expected)) {
        result.set(criterion, notMeasured('합성 주문 검사 결과가 기대값과 다릅니다.'));
        continue;
      }
      if (changed !== expected) {
        result.set(criterion, notMeasured('변경 전후의 함수 반환값이 다릅니다.'));
        continue;
      }
      let n = 1;
      while (n < 8192) {
        const x = a.batch(n);
        const y = b.batch(n);
        if (x.value !== expected || y.value !== expected) throw Error();
        // Short batches amplify timer and scheduler jitter. Keep the slower
        // side bounded while allowing a larger sample for similar workloads.
        if (Math.min(x.ms, y.ms) >= 12 || Math.max(x.ms, y.ms) >= 24) break;
        n *= 2;
      }
      const pre: number[] = [],
        post: number[] = [];
      for (let i = 0; i < samples; i++) {
        if (Date.now() > deadline) throw Error();
        const [left, right] = i % 2 ? [b.batch(n), a.batch(n)] : [a.batch(n), b.batch(n)];
        if (left.value !== expected || right.value !== expected) throw Error();
        pre.push(i % 2 ? right.ms : left.ms);
        post.push(i % 2 ? left.ms : right.ms);
      }
      const timing = compareTiming(pre, post, target);
      const reason = '묶음당 ' + n + '회 · ' + timing.reason;
      result.set(criterion, {
        ...timing,
        reason: fixture ? fixture.description + ' · ' + reason : reason,
        runsPerBatch: n,
        ...(fixture && { sample: { batch: n, beforeMs: pre, afterMs: post } }),
      });
    } catch {
      result.set(
        criterion,
        notMeasured('동일 입력과 출력으로 격리 시간 측정을 끝내지 못했습니다.'),
      );
    } finally {
      a?.close();
      b?.close();
    }
  }
  return result;
}
