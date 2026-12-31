import { spawn } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { checkedPath, localRoot } from './inventory-files.ts';
import { capturePage } from './browserPlan.ts';
import { browserFixture, type Asset } from './browserFixture.ts';

export const browserIssues = [
  '허용되지 않은 요청',
  '네트워크 오류',
  '콘솔 오류',
  '스크립트 오류',
  '팝업·대화상자',
  '검사 한도 초과',
] as const;
export type BrowserSession = {
  origin: string;
  send: (method: string, params?: Record<string, unknown>) => Promise<any>;
  issues: string[];
  responses: string[];
  statuses: Map<string, number>;
  beginAction: (failPath?: string) => void;
  assets: string[];
};
type Fixture = Awaited<ReturnType<typeof browserFixture>>;
const windows = 'C:\\Windows';
const commands = new Set([
  'Page.enable',
  'Page.navigate',
  'Page.reload',
  'Page.getFrameTree',
  'Page.createIsolatedWorld',
  'Page.captureScreenshot',
  'Page.stopLoading',
  'Page.setWebLifecycleState',
  'Runtime.callFunctionOn',
  'Emulation.setDeviceMetricsOverride',
  'Emulation.setEmulatedMedia',
  'Input.dispatchMouseEvent',
  'Input.dispatchKeyEvent',
  'Input.insertText',
  'Network.enable',
]);

function installedBrowser() {
  if (process.platform === 'win32')
    for (const [root, file] of [
      ['C:\\Program Files', 'Google/Chrome/Application/chrome.exe'],
      ['C:\\Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'],
      ['C:\\Program Files', 'Microsoft/Edge/Application/msedge.exe'],
    ]) {
      try {
        const exe = checkedPath(localRoot(root), file);
        if (exe) return exe;
      } catch {
        /* Reject redirected installations. */
      }
    }
  throw Error('브라우저 검사를 위해 Windows용 Chrome 또는 Edge 설치를 확인하세요.');
}

// Policy headers and request interception are complementary. WebRTC and other
// non-HTTP transports do not all pass through Fetch.requestPaused.
const guard = `(() => {
  for(const key of [
    'RTCPeerConnection','webkitRTCPeerConnection','WebTransport','WebSocket',
    'Worker','SharedWorker','EventSource','fetchLater','open',
  ]) Object.defineProperty(window,key,{value:undefined,writable:false,configurable:false});
})();`;

function launch(exe: string, dir: string, fixture: Fixture) {
  const system = join(windows, 'System32');
  const home = join(dir, 'home');
  const local = join(home, 'AppData', 'Local'),
    roaming = join(home, 'AppData', 'Roaming');
  for (const path of [local, roaming]) mkdirSync(path, { recursive: true });
  const browser = spawn(
    exe,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-extensions',
      '--disable-component-update',
      '--disable-gpu',
      '--disable-quic',
      '--disable-default-apps',
      '--disable-breakpad',
      '--disable-crash-reporter',
      '--disable-crashpad-for-testing',
      '--disable-domain-reliability',
      '--disable-background-timer-throttling',
      '--metrics-recording-only',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--proxy-server=' + fixture.origin,
      '--proxy-bypass-list=<-loopback>',
      '--remote-debugging-pipe',
      '--user-data-dir=' + join(dir, 'profile'),
      'about:blank',
    ],
    {
      cwd: dir,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
      env: {
        SystemRoot: windows,
        WINDIR: windows,
        PATH: system,
        TEMP: dir,
        TMP: dir,
        HOME: home,
        USERPROFILE: home,
        APPDATA: roaming,
        LOCALAPPDATA: local,
      },
    },
  );
  const channel = browser.stdio[3]!,
    receive = browser.stdio[4]!;
  const jobs = new Map<number, { resolve: (value: any) => void; reject: (err: Error) => void }>();
  const problems: string[] = [],
    assets: string[] = [],
    responses: string[] = [],
    statuses = new Map<string, number>();
  // HTTP status is available before a body is consumed. A field assertion also
  // requires the matching request to finish loading within this action.
  // Keep only identifiers and allowlisted paths, never headers, payloads or arbitrary URLs.
  let action = 0;
  let failPath: string | undefined;
  const pending = new Map<
    string,
    { action: number; path: string; reject: boolean; received: boolean }
  >();
  const expectedErrors = new Set<string>();
  function beginAction(path?: string) {
    action++;
    failPath = path;
    responses.length = 0;
    statuses.clear();
  }
  let counter = 0,
    received = 0,
    bytes = 0,
    requests = 0,
    frame = '',
    sessionId = '',
    closing = false;
  const issue = (index: number) => {
    const label = browserIssues[index];
    if (!problems.includes(label)) problems.push(label);
  };
  let interrupt: (err: Error) => void;
  const failure = new Promise<never>((_, reject) => {
    interrupt = reject;
  });
  const closed = new Promise<void>((resolve) => {
    // Windows can keep the debugging pipe open in a helper process after
    // Chromium exits. Confirm the process exit, then dispose both pipe ends.
    // A failed spawn has no exit event, but still emits close.
    browser.once('exit', () => {
      resolve();
      if (!closing) fatal();
    });
    browser.once('close', () => resolve());
  });
  const unavailable = '격리된 브라우저 연결이 종료되었습니다.';
  const fatal = (message = unavailable) => {
    const err = Error(message);
    for (const job of jobs.values()) job.reject(err);
    jobs.clear();
    if (!closing) interrupt(err);
  };
  browser.once('error', () => fatal());
  channel?.on('error', () => fatal());
  receive?.on('error', () => fatal());
  function call(method: string, params: Record<string, unknown> = {}, target = sessionId) {
    if (
      !channel ||
      (closing && method !== 'Browser.close') ||
      !('write' in channel) ||
      !channel.writable
    )
      return Promise.reject(Error(unavailable));
    if (jobs.size >= 96 || ++counter > 2500) {
      fatal(browserIssues[5]);
      return Promise.reject(Error(browserIssues[5]));
    }
    const id = counter;
    return new Promise<any>((resolve, reject) => {
      jobs.set(id, { resolve, reject });
      channel.write(
        JSON.stringify({ id, method, params, ...(target && { sessionId: target }) }) + '\0',
      );
    });
  }
  const fire = (method: string, params: Record<string, unknown>) =>
    void call(method, params).catch(() => fatal());
  async function reply(params: any) {
    const { requestId, request: req } = params;
    if (++requests > 180) return fatal(browserIssues[5]);
    if (req.method === 'GET' && req.url === fixture.origin + '/favicon.ico') {
      await call('Fetch.fulfillRequest', { requestId, responseCode: 204 });
      return;
    }
    const path = fixture.match(req.url, req.method);
    if (!path) {
      issue(0);
      await call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      return;
    }
    if (params.resourceType === 'Document') beginAction();
    const mockFailure = pending.get(params.networkId)?.reject === true;
    const payload = await fixture.read(path);
    if (mockFailure) {
      expectedErrors.add(params.networkId);
      payload.body = Buffer.from('{"ok":false}').toString('base64');
    }
    await call('Fetch.fulfillRequest', {
      requestId,
      responseCode: mockFailure ? 503 : 200,
      ...payload,
    });
    if (path.startsWith('/api/')) return;
    // Fetching a source file as data cannot count as exercising its UI.
    const file = path.slice(1);
    const kind = file.endsWith('.html')
      ? 'Document'
      : file.endsWith('.js')
        ? 'Script'
        : 'Stylesheet';
    if (params.resourceType === kind && file !== capturePage && !assets.includes(file))
      assets.push(file);
  }

  function event(method: string, params: any) {
    if (method === 'Fetch.requestPaused')
      void reply(params).catch(() => {
        issue(1);
        fatal();
      });
    else if (method === 'Network.requestWillBeSent') {
      const path = fixture.match(params.request.url, params.request.method);
      if (path?.startsWith('/api/') && ['Fetch', 'XHR'].includes(params.type))
        pending.set(params.requestId, { action, path, reject: path === failPath, received: false });
    } else if (method === 'Network.responseReceived') {
      const request = pending.get(params.requestId);
      if (!request) return;
      request.received = params.response.status === (request.reject ? 503 : 200);
      if (!request.received) issue(1);
      else if (request.action === action) statuses.set(request.path, params.response.status);
    } else if (method === 'Network.loadingFinished') {
      const request = pending.get(params.requestId);
      pending.delete(params.requestId);
      if (request?.received && !request.reject && request.action === action)
        responses.push(request.path);
    } else if (method === 'Network.loadingFailed') {
      const api = pending.delete(params.requestId);
      if (api || !params.canceled) issue(params.blockedReason ? 0 : 1);
    } else if (method === 'Runtime.exceptionThrown') issue(3);
    else if (method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(params.type))
      issue(2);
    else if (method === 'Log.entryAdded' && params.entry.level === 'error') {
      // Chrome reports the deliberate 503 itself as a resource error. App errors still fail.
      if (params.entry.source !== 'network' || !expectedErrors.has(params.entry.networkRequestId))
        issue(params.entry.source === 'security' ? 0 : 2);
    } else if (method === 'Page.windowOpen') issue(4);
    else if (method === 'Page.javascriptDialogOpening') {
      issue(4);
      fire('Page.handleJavaScriptDialog', { accept: false });
    } else if (method === 'Page.fileChooserOpened' || method === 'Network.webSocketCreated')
      issue(0);
  }
  // CDP is private to this process. Its NUL-framed event stream can contain
  // arbitrary code, errors, request bodies or secrets. Never log it.
  if (receive && 'setEncoding' in receive)
    receive.setEncoding('utf8').on('data', (data: string) => {
      if (closing && jobs.size === 0) return;
      bytes += Buffer.byteLength(data);
      if (bytes > 32 * 1024 * 1024) {
        fatal(browserIssues[5]);
        return;
      }
      const chunks = (frame + data).split('\0');
      frame = chunks.pop()!;
      try {
        for (const raw of chunks) {
          if (++received > 16000 || raw.length > 2_000_000) return fatal(browserIssues[5]);
          const msg = JSON.parse(raw);
          if (msg.id) {
            const job = jobs.get(msg.id);
            jobs.delete(msg.id);
            if (msg.error) job?.reject(Error('브라우저 명령을 완료하지 못했습니다.'));
            else job?.resolve(msg.result);
          } else if (msg.sessionId === sessionId) event(msg.method, msg.params);
        }
      } catch {
        fatal();
      }
    });
  async function open(): Promise<BrowserSession> {
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    await call('Browser.setDownloadBehavior', { behavior: 'deny' });
    await call('Browser.grantPermissions', { permissions: [], origin: fixture.origin });
    sessionId = (await call('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    await Promise.all([
      call('Page.enable'),
      call('Network.enable'),
      call('Runtime.enable'),
      call('Log.enable'),
      call('Network.emulateNetworkConditions', {
        offline: true,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      }),
      call('Network.setCacheDisabled', { cacheDisabled: true }),
      call('Network.setBypassServiceWorker', { bypass: true }),
      call('Page.setInterceptFileChooserDialog', { enabled: true }),
      call('Page.addScriptToEvaluateOnNewDocument', { source: guard }),
      call('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }),
    ]);
    const worlds = new Set<number>();
    let captureLoader = '';
    const send: BrowserSession['send'] = async (method, params = {}) => {
      if (
        !commands.has(method) ||
        (method === 'Page.reload' &&
          (typeof params.loaderId !== 'string' || Object.keys(params).length !== 1)) ||
        (method === 'Page.navigate' &&
          (typeof params.url !== 'string' ||
            !fixture.match(params.url, 'GET') ||
            !params.url.endsWith('.html') ||
            Object.keys(params).some((k) => k !== 'url')))
      )
        throw Error(browserIssues[0]);
      if (
        method === 'Runtime.callFunctionOn' &&
        (typeof params.executionContextId !== 'number' ||
          !worlds.has(params.executionContextId) ||
          params.returnByValue !== true)
      )
        throw Error(browserIssues[0]);
      if (
        method === 'Page.createIsolatedWorld' &&
        (params.worldName !== 'omdc-check' ||
          Object.keys(params).some((key) => key !== 'frameId' && key !== 'worldName'))
      )
        throw Error(browserIssues[0]);
      if (method === 'Page.captureScreenshot') {
        const {
          frameTree: { frame },
        } = await call('Page.getFrameTree');
        if (
          !captureLoader ||
          frame.url !== fixture.origin + '/' + capturePage ||
          frame.loaderId !== captureLoader ||
          params.format !== 'jpeg'
        )
          throw Error(browserIssues[0]);
      }
      const result = await call(method, params);
      if (method === 'Page.navigate')
        captureLoader = params.url === fixture.origin + '/' + capturePage ? result.loaderId : '';
      if (method === 'Page.createIsolatedWorld') worlds.add(result.executionContextId);
      return result;
    };
    return {
      origin: fixture.origin,
      issues: problems,
      responses,
      statuses,
      beginAction,
      assets,
      send,
    };
  }
  async function stop() {
    closing = true;
    // Graceful CDP shutdown first. A broken pipe or renderer must not hold
    // the worker forever. Kill only the process created for this exact run.
    const force = setTimeout(() => {
      browser.kill();
      channel?.destroy();
      receive?.destroy();
    }, 12_000);
    let hardStop: NodeJS.Timeout | undefined;
    try {
      void call('Browser.close', {}, '').catch(() => {});
      await Promise.race([
        closed,
        new Promise<never>((_, reject) => {
          hardStop = setTimeout(
            () => reject(Error('검사용 브라우저 종료를 확인할 수 없습니다.')),
            45_000,
          );
        }),
      ]);
    } finally {
      clearTimeout(force);
      clearTimeout(hardStop);
      channel?.destroy();
      receive?.destroy();
      fatal();
    }
  }
  return { open, stop, failure };
}

function identity(dir: string) {
  const stat = lstatSync(dir, { bigint: true });
  if (!stat.isDirectory() || localRoot(dir) !== dir) throw Error('브라우저 임시 폴더 확인 실패');
  return [stat.dev, stat.ino, stat.birthtimeNs].join('/');
}

export async function withBrowser<T>(
  signal: AbortSignal,
  assets: Map<string, Asset>,
  task: (session: BrowserSession) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const fixture = await browserFixture(assets);
  let dir: string | undefined, owned: string | undefined;
  try {
    const exe = installedBrowser();
    dir = mkdtempSync(join(localRoot(tmpdir()), 'omdc-browser-' + process.pid + '-'));
    owned = identity(dir);
    const pipe = launch(exe, dir, fixture);
    const limit = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    let cancel: () => void;
    const stopped = new Promise<never>((_, reject) => {
      cancel = () =>
        reject(Error(signal.aborted ? '브라우저 검사 취소' : '브라우저 검사 제한 시간 초과'));
      limit.addEventListener('abort', cancel, { once: true });
      if (limit.aborted) cancel();
    });
    try {
      return await Promise.race([pipe.failure, stopped, pipe.open().then(task)]);
    } finally {
      limit.removeEventListener('abort', cancel!);
      await pipe.stop();
    }
  } finally {
    try {
      await fixture.close();
    } finally {
      if (dir && owned) {
        // A helper may release its profile after the browser process exits.
        // Only retry cleanup of this invocation's original directory.
        const deadline = Date.now() + 30_000;
        for (;;) {
          if (identity(dir) !== owned) throw Error('브라우저 임시 폴더가 바뀌었습니다.');
          try {
            await rm(dir, { recursive: true, force: true });
            break;
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (Date.now() >= deadline || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(code ?? ''))
              throw error;
            await delay(350);
          }
        }
      }
    }
  }
}
