// Run by the user in a new terminal. Never reached from the HTTP worker.
import { spawnSync } from 'node:child_process';
import { mkdtempDisposableSync } from 'node:fs';
import { join } from 'node:path';
import {
  CodexError,
  prepareLoginHome,
  startup,
  verifyBinary,
} from '../apps/server/codex-process.ts';

try {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new CodexError('Windows x64용 Node.js에서 실행해 주세요.');
  const { exe } = await verifyBinary(AbortSignal.timeout(15_000));
  const { data, home } = prepareLoginHome();
  const temp = mkdtempDisposableSync(join(data, 'codex-signin-'));
  try {
    const { env } = startup(home, temp.path);
    const result = spawnSync(exe, ['login'], {
      cwd: temp.path,
      env,
      shell: false,
      stdio: 'inherit',
    });
    if (result.error || result.status !== 0)
      throw new CodexError('로그인을 마치지 못했습니다. 전용 로그인 명령을 다시 실행하세요.');
    console.log('대표실로 돌아가서 연결 확인을 눌러 주세요.');
  } finally {
    temp.remove();
  }
} catch (error) {
  console.error(
    error instanceof CodexError
      ? error.message
      : '설치본과 전용 폴더를 확인하지 못했습니다. 대표실에서 PC를 다시 점검하세요.',
  );
  process.exitCode = 1;
}
