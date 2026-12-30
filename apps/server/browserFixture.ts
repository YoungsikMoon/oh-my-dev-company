import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:http';

export type Asset = { type: string; body: string };
const invalid = '브라우저 검사 자료를 확인하세요.';
const maxBytes = 256 * 1024;
const api = new Map([
  ['/api/items', 'GET'],
  ['/api/login', 'POST'],
]);
const types = new Map([
  ['html', 'text/html'],
  ['css', 'text/css'],
  ['js', 'text/javascript'],
]);

// Use a snapshot, not a project directory or a project-supplied server. The
// only accepted API responses are predeclared, synthetic, same-origin JSON.
function snapshot(input: Map<string, Asset>) {
  if (input.size > 40) throw Error(invalid);
  const files = new Map<string, Asset>();
  let size = 0;
  for (const [key, file] of input) {
    const ext = /^\/[a-zA-Z0-9_-]{1,120}\.(html|css|js)$/.exec(key)?.[1];
    const type = api.has(key) ? 'application/json' : ext && types.get(ext);
    if (
      !type ||
      type !== file.type ||
      typeof file.body !== 'string' ||
      file.body.includes('\0') ||
      (size += Buffer.byteLength(file.body)) > maxBytes
    )
      throw Error(invalid);
    if (api.has(key)) {
      try {
        JSON.parse(file.body);
      } catch {
        throw Error(invalid);
      }
    }
    files.set(key, { type, body: file.body });
  }
  if (![...files.values()].some((file) => file.type === 'text/html')) throw Error(invalid);
  return files;
}

const policy = [
  "default-src 'none'",
  'sandbox allow-scripts allow-same-origin allow-forms',
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "frame-src 'none'",
  "script-src 'self'",
  "worker-src 'none'",
  "object-src 'none'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
  "img-src 'self' data:",
].join('; ');

const headers = {
  'Content-Security-Policy': policy,
  'X-Content-Type-Options': 'nosniff',
  'X-DNS-Prefetch-Control': 'off',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy':
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=(), clipboard-read=(), clipboard-write=()',
};

export async function browserFixture(input: Map<string, Asset>) {
  const files = snapshot(input);
  const key = randomUUID();
  let origin = '';
  // The same loopback listener acts as a denying proxy. Only our private
  // client knows the random capability. Neither proxy nor origin forwards
  // URLs, credentials, request bodies, or even browser-supplied headers.
  const server = createServer(
    { requestTimeout: 2500, headersTimeout: 2000, maxHeaderSize: 8192 },
    (req, res) => {
      const path = req.url ?? '';
      const asset = files.get(path);
      if (
        !asset ||
        req.headers['x-omdc-fixture'] !== key ||
        'http://' + req.headers.host !== origin ||
        req.method !== (api.get(path) ?? 'GET') ||
        req.socket.remoteAddress !== '127.0.0.1'
      ) {
        res.writeHead(403, { Connection: 'close' }).end();
        return;
      }
      res.writeHead(200, {
        ...headers,
        'Content-Type': asset.type + '; charset=utf-8',
        Connection: 'close',
      });
      res.end(asset.body);
    },
  );
  server.maxConnections = 32;
  server.on('connect', (_req, socket) => socket.destroy());
  server.on('upgrade', (_req, socket) => socket.destroy());
  server.on('clientError', (_err, socket) => socket.destroy());
  async function close() {
    if (!server.listening) return;
    const closed = new Promise<void>((done) => server.close(() => done()));
    server.closeAllConnections();
    await closed;
  }
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error(invalid);
    const port = address.port;
    origin = 'http://127.0.0.1:' + port;
    function match(url: string, method: string) {
      if (typeof url !== 'string' || !url.startsWith(origin + '/')) return;
      const path = url.slice(origin.length);
      if (!files.has(path) || method !== (api.get(path) ?? 'GET')) return;
      return path;
    }
    function read(path: string) {
      const file = files.get(path);
      if (!file) throw Error(invalid);
      return new Promise<{ responseHeaders: { name: string; value: string }[]; body: string }>(
        (resolve, reject) => {
          const fail = () => reject(Error('브라우저 검사 서버 응답을 확인할 수 없습니다.'));
          const client = request(
            {
              host: '127.0.0.1',
              port,
              path,
              method: api.get(path) ?? 'GET',
              agent: false,
              headers: { 'x-omdc-fixture': key },
              timeout: 2500,
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on('error', fail);
              res.on('data', (chunk: Buffer) => chunks.push(chunk));
              res.on('end', () => {
                const bytes = Buffer.concat(chunks);
                if (res.statusCode !== 200 || bytes.toString('utf8') !== file.body) return fail();
                resolve({
                  body: bytes.toString('base64'),
                  responseHeaders: Object.entries({
                    ...headers,
                    'Content-Type': file.type + '; charset=utf-8',
                  }).map(([name, value]) => ({ name, value })),
                });
              });
            },
          );
          client.on('error', fail);
          client.on('timeout', () => client.destroy(Error('timeout')));
          client.end();
        },
      );
    }
    return { origin, match, read, close };
  } catch {
    await close();
    throw Error('격리된 검사 서버를 열 수 없습니다.');
  }
}
