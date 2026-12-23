import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { providerAvailability } from '../apps/server/providerAvailability.ts';

test('공급자 명령 파일의 위치나 내용을 반환하지 않고 PATH에서 발견한 여부만 구분한다', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'office-provider-'));
  t.after(() => temp.remove());
  const first = join(temp.path, '경로 1');
  const second = join(temp.path, '경로 2');
  mkdirSync(first);
  mkdirSync(second);
  const windows = process.platform === 'win32';
  const claude = windows ? 'claude.cmd' : 'claude';
  const gemini = windows ? 'gemini.exe' : 'gemini';
  mkdirSync(join(first, gemini));
  writeFileSync(join(first, claude), 'fixture', { mode: 0o700 });
  writeFileSync(join(second, gemini), 'fixture', { mode: 0o700 });
  writeFileSync(join(second, claude), 'fixture', { mode: 0o600, flag: 'wx' });
  const path = windows ? '"' + first + '"' : first;
  assert.deepEqual(providerAvailability(''), { claude: false, gemini: false });
  assert.deepEqual(providerAvailability(path), { claude: true, gemini: false });
  assert.deepEqual(providerAvailability(second), { claude: windows, gemini: true });
  assert.deepEqual(providerAvailability([path, second].join(delimiter)), {
    claude: true,
    gemini: true,
  });
});
