// Own the temporary directory in the parent so even process.exit() in a test
// or a failed Cargo build cannot skip cleanup.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = realpathSync.native(fileURLToPath(new URL('../', import.meta.url)));
const runtime = join(root, '.runtime');
const marker = '.omdc-qa.json';
const args = process.argv.slice(2);
if (!args.length) args.push('--test', 'tests/*.test.ts');
const tests = args[0] === '--test';
if (!tests && args[0] !== '-') args[0] = resolve(args[0]);

function checkRuntime() {
  if (!lstatSync(runtime).isDirectory() || realpathSync.native(runtime) !== runtime) {
    throw new Error('테스트 폴더의 상위 경로가 바뀌었거나 링크입니다.');
  }
}

function directoryId(dir) {
  const stat = lstatSync(dir, { bigint: true, throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isDirectory()) throw new Error('테스트 폴더를 확인할 수 없습니다. ' + dir);
  return [dir, stat.dev, stat.ino, stat.birthtimeNs].join('|');
}

async function clean(dir, id) {
  // Chromium subprocesses may keep the profile locked after their parent
  // exits. Retry only transient Windows errors, checking ownership each time.
  const windows = process.platform === 'win32';
  const deadline = Date.now() + 30_000;
  for (;;) {
    checkRuntime();
    const current = directoryId(dir);
    if (!current) return;
    if (current !== id) throw new Error('테스트 폴더가 교체되어 삭제를 중단했습니다. ' + dir);
    try {
      return rmSync(dir, {
        recursive: true,
        force: true,
        maxRetries: windows ? 0 : 6,
        retryDelay: 150,
      });
    } catch (error) {
      if (
        !windows ||
        !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code) ||
        Date.now() >= deadline
      )
        throw error;
      await delay(500);
    }
  }
}

function exited(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0); // Existence probe only. Permission errors are inconclusive.
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
}

// A terminated Windows console can take down the launcher before finally runs.
// Never infer ownership from a directory name, its age or a path in a file.
async function recoverInterrupted() {
  for (const entry of readdirSync(runtime, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^qa-[a-zA-Z0-9]{6}$/.test(entry.name)) continue;
    const dir = join(runtime, entry.name);
    const file = join(dir, marker);
    let record;
    try {
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4096) continue;
      record = JSON.parse(readFileSync(file, 'utf8'));
      if (!record?.id || record.id !== directoryId(dir)) continue;
    } catch {
      continue;
    }
    if (!exited(record.parent) || !exited(record.child)) continue;
    try {
      await clean(dir, record.id);
    } catch (error) {
      console.warn('이전 테스트 폴더를 정리하지 못했습니다.', dir, error.message);
    }
  }
}

async function run(dir, id) {
  const project = join(dir, 'project');
  mkdirSync(project);
  if (!tests) console.log('테스트용 프로젝트 폴더 (종료 시 삭제)', project);
  const env = {
    ...process.env,
    OMDC_QA_DIR: dir,
    TMPDIR: dir,
    TMP: dir,
    TEMP: dir,
    GIT_CEILING_DIRECTORIES: [dir, process.env.GIT_CEILING_DIRECTORIES]
      .filter(Boolean)
      .join(delimiter),
  };
  const child = spawn(process.execPath, ['--experimental-strip-types', ...args], {
    cwd: tests ? root : project,
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    if (child.pid) {
      const record = { id, parent: process.pid, child: child.pid };
      try {
        writeFileSync(join(dir, marker), JSON.stringify(record), { flag: 'wx' });
      } catch (error) {
        // Keep waiting for this child. Removing its working directory now is unsafe.
        console.warn('강제 종료 시 복구에 필요한 기록을 남기지 못했습니다.', error.message);
      }
    }
    const [code, signal] = await once(child, 'close');
    process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 143);
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

mkdirSync(runtime, { recursive: true });
checkRuntime();
await recoverInterrupted();
const dir = mkdtempSync(join(runtime, 'qa-'));
const original = directoryId(dir);
try {
  await run(dir, original);
} finally {
  await clean(dir, original);
}
