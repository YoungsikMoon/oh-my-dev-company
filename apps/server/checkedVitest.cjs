// Loaded only by Vitest in the Windows AppContainer. libuv's default child
// pipes are outside the container namespace. Keep esbuild's native binary
// and protocol; connect its stdio through two private LOCAL endpoints.
// Resolve the final handle directly. The JS fallback probes each ancestor,
// including the drive root, which is outside the granted directories.
// The runner loads the package-root Vite config in the main thread.
if (require('node:worker_threads').isMainThread) globalThis.__dirname = process.cwd();
const fs = require('node:fs');
fs.realpathSync = Object.assign(fs.realpathSync.native, { native: fs.realpathSync.native });
const cp = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { openSync, closeSync } = require('node:fs');
const { createServer } = require('node:net');
const { PassThrough } = require('node:stream');
const { syncBuiltinESMExports } = require('node:module');

function endpoint(input) {
  const name = '\\\\.\\pipe\\LOCAL\\omdc-' + randomUUID();
  const stream = new PassThrough();
  const server = createServer((socket) => {
    server.close();
    socket.unref();
    socket.on('error', () => stream.destroy());
    stream.on('close', () => socket.destroy());
    if (input) stream.pipe(socket);
    else socket.pipe(stream);
  });
  server.listen(name).unref();
  try {
    return { stream, fd: openSync(name, 'r+'), server };
  } catch (err) {
    server.close();
    throw err;
  }
}
const spawn = cp.spawn;
cp.spawn = (command, args, options) => {
  if (!/[\\/]esbuild\.exe$/i.test(command) || !args?.some((a) => a.startsWith('--service=')))
    throw new Error('검사 환경에서 지원하지 않는 하위 프로세스입니다.');
  const pipes = [];
  try {
    pipes.push(endpoint(true));
    pipes.push(endpoint(false));
    const proc = spawn(command, args, { ...options, stdio: [pipes[0].fd, pipes[1].fd, 'inherit'] });
    proc.stdin = pipes[0].stream;
    proc.stdout = pipes[1].stream;
    return proc;
  } catch (error) {
    for (const p of pipes) p.server.close();
    throw error;
  } finally {
    for (const p of pipes) closeSync(p.fd);
  }
};
// Vite probes mapped network drives and Rollup probes MinGW. Both have
// built-in fallback paths when shell commands are unavailable.
const unsupported = () => new Error('검사 중 외부 명령은 지원하지 않습니다.');
cp.spawnSync =
  cp.execSync =
  cp.execFileSync =
  cp.fork =
    () => {
      throw unsupported();
    };
cp.exec = cp.execFile = (...args) => {
  const callback = args.at(-1);
  if (typeof callback !== 'function') throw unsupported();
  queueMicrotask(() => callback(unsupported()));
};
syncBuiltinESMExports();
