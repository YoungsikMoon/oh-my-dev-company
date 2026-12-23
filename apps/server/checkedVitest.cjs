// Loaded only by Vitest in the Windows AppContainer. libuv's default child
// pipes are outside the container namespace. Keep esbuild's native binary
// and protocol; connect its stdio through two private LOCAL endpoints.
// Resolve the final handle directly. The JS fallback probes each ancestor,
// including the drive root, which is outside the granted directories.
// The runner loads the package-root Vite config in the main thread.
if (require('node:worker_threads').isMainThread) globalThis.__dirname = process.cwd();
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const project = path.join(__dirname, 'project');
const nativePath = fs.realpathSync.native;
const promisePath = fs.promises.realpath;

// Windows Server can deny the final-handle name lookup even on readable files.
// Only reconstruct paths in the immutable copy, using exact entries at each
// level. Never infer a path through a missing entry, a link or a writable cache.
function copiedPath(error, file, options) {
  if (error.code !== 'EPERM') throw error;
  if (file instanceof URL) file = fileURLToPath(file);
  const encoding = typeof options === 'string' ? options : options?.encoding;
  if (typeof file !== 'string' || (encoding && encoding !== 'utf8')) throw error;
  const target = path.resolve(file);
  if (target !== project && !target.startsWith(project + path.sep)) throw error;
  let current = project;
  if (!fs.lstatSync(current).isDirectory()) throw error;
  if (target === project) return project;
  for (const part of target.slice(project.length + 1).split(path.sep)) {
    if (/^(?:\.vite|\.vite-temp|\.tmp)$/i.test(part) || !fs.readdirSync(current).includes(part))
      throw error;
    current = path.join(current, part);
    const entry = fs.lstatSync(current);
    if (!entry.isDirectory() && !entry.isFile()) throw error;
  }
  fs.accessSync(current, fs.constants.R_OK);
  return current;
}
function realpath(file, options) {
  try {
    return nativePath(file, options);
  } catch (error) {
    return copiedPath(error, file, options);
  }
}
fs.realpathSync = Object.assign(realpath, { native: realpath });
fs.promises.realpath = async (file, options) => {
  try {
    return await promisePath(file, options);
  } catch (error) {
    return copiedPath(error, file, options);
  }
};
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
