import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withSandbox } from '../apps/server/localSandbox.ts';
import { inspectRuntimes, cargoPasses, pytestPasses } from '../apps/server/languageRuntimes.ts';
import { runtime } from '../apps/server/runtimePaths.ts';

const permission = { signal: new AbortController().signal, check() {}, languageChecks: true };
const helper = process.platform === 'win32' && existsSync(runtime.helper);
const tools = inspectRuntimes();

test('실행 결과가 비어 있거나 선택한 Python 검사 중 하나라도 통과하지 못하면 거부한다', () => {
  const result = JSON.stringify(['test_a.py', 'test_b.py', 'test_a.py']);
  assert.equal(pytestPasses(result, ['test_a.py', 'test_b.py']), 3);
  assert.throws(() => pytestPasses(result, ['test_c.py']));
  assert.throws(() => pytestPasses('[]', []));
  assert.throws(() => pytestPasses('["../test.py"]', []));
});

test('Cargo 빌드 성공과 실제 성공한 Rust 테스트가 모두 필요하다', () => {
  const built = JSON.stringify({ reason: 'build-finished', success: true });
  const ok =
    'test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s';
  assert.equal(cargoPasses(built + '\r\n' + ok + '\n' + ok), 4);
  const cwd = process.cwd();
  const artifact = JSON.stringify({
    reason: 'compiler-artifact',
    executable: 'integration.exe',
    profile: { test: true },
    target: { kind: ['test'], src_path: join(cwd, 'tests', 'api.rs') },
  });
  const output = [artifact, built, ok].join('\n');
  assert.equal(cargoPasses(output, cwd, ['tests/api.rs', 'tests/common/mod.rs']), 2);
  assert.throws(() => cargoPasses(output, cwd, ['tests/missing.rs']), /통합 테스트/);
  assert.throws(() => cargoPasses(output, cwd, ['tests/cli/main.rs']), /통합 테스트/);
  const names = [built, 'test module::same ... ok', 'test same ... ok', ok].join('\n');
  assert.equal(cargoPasses(names, cwd, [], ['same', 'same']), 2);
  assert.throws(() => cargoPasses(names, cwd, [], ['same', 'same', 'same']), /기존 Rust 테스트/);
  assert.throws(
    () => cargoPasses(names.replace('same ... ok', 'same ... ignored'), cwd, [], ['same', 'same']),
    /기존 Rust 테스트/,
  );
  assert.throws(() => cargoPasses(ok));
  assert.throws(() => cargoPasses(built + '\n' + ok.replace('2 passed', '0 passed')));
  assert.throws(() => cargoPasses(built + '\n' + ok.replace('0 failed', '1 failed')));
});

test(
  '언어별 별도 검증이 꺼져 있으면 기존 검사 권한만으로 실행할 수 없다',
  { skip: !helper },
  async () => {
    await withSandbox({ ...permission, languageChecks: false }, async (box) => {
      await assert.rejects(box.pytest(box.project), /허용/);
      await assert.rejects(box.cargoTest(box.project), /허용/);
    });
    await withSandbox({ ...permission, localChecks: false }, async (box) => {
      await assert.rejects(box.run(box.project, ['--version']), /허용/);
    });
  },
);

test(
  '격리된 Python에서 실제 pytest를 실행하고 잘못된 기대값은 거부한다',
  { skip: !helper || !tools.python },
  async () => {
    await withSandbox(permission, async (box) => {
      const test = join(box.project, 'test_total.py');
      writeFileSync(join(box.project, 'total.py'), 'def total(): return 3\n');
      writeFileSync(
        test,
        'import os, total\ndef test_total():\n    assert total.total()==3\n    assert "OMDC_QA_DIR" not in os.environ\n',
      );
      assert.equal(await box.pytest(box.project, ['test_total.py'], ['total.py']), 1);
      writeFileSync(join(box.project, 'unused.py'), 'def invalid(\n');
      await assert.rejects(box.pytest(box.project, [], ['unused.py']), /구문 검사/);
      await assert.rejects(box.pytest(box.project, [], ['../unused.py']));
      writeFileSync(test, 'import total\ndef test_total(): assert total.total()==4\n');
      await assert.rejects(box.pytest(box.project, ['test_total.py']), /pytest/);
    });
  },
);

test(
  '네트워크 없는 격리된 Rust에서 실제 Cargo 검사를 실행하고 잘못된 기대값은 거부한다',
  { skip: !helper || !tools.rust },
  async () => {
    await withSandbox(permission, async (box) => {
      mkdirSync(join(box.project, 'src'));
      writeFileSync(
        join(box.project, 'Cargo.toml'),
        '[package]\nname="sample"\nversion="0.1.0"\nedition="2021"\n',
      );
      writeFileSync(
        join(box.project, 'Cargo.lock'),
        'version = 3\n\n[[package]]\nname = "sample"\nversion = "0.1.0"\n',
      );
      const test = join(box.project, 'src', 'lib.rs');
      writeFileSync(
        test,
        '#[test] fn total(){assert_eq!(1+2,3);assert!(std::env::var_os("OMDC_QA_DIR").is_none())}',
      );
      mkdirSync(join(box.project, 'tests'));
      writeFileSync(join(box.project, 'tests', 'api.rs'), '#[test] fn smoke(){assert_eq!(1+1,2)}');
      assert.equal(await box.cargoTest(box.project, ['tests/api.rs'], ['total', 'smoke']), 2);
      writeFileSync(test, '#[test] fn total(){assert_eq!(1+2,4)}');
      await assert.rejects(box.cargoTest(box.project), /Cargo/);
      mkdirSync(join(box.project, '.cargo'));
      writeFileSync(
        join(box.project, '.cargo', 'config.toml'),
        '[build]\nrustc-wrapper = "untrusted"\n',
      );
      await assert.rejects(box.cargoTest(box.project), /Cargo 실행 설정/);
    });
  },
);
