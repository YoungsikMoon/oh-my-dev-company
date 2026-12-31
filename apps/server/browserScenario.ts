import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { browserModes, type BrowserMode } from '../../packages/contracts/browser.ts';
import type { BrowserInput, BrowserFrame } from './browserTypes.ts';
import { withBrowser, type BrowserSession } from './browserHarness.ts';
import {
  browserAssets,
  capturePage,
  expected,
  interaction,
  validateBrowserScenario,
  type BrowserPlan,
  type Step,
} from './browserPlan.ts';
import { isBrowserIssue } from './browserIssues.ts';
import { loaded, locate, audit, keyboard, geometry, draw } from './browserProbe.ts';

export { defaultBrowserScenario, validateBrowserScenario } from './browserPlan.ts';

class Issue extends Error {}
function issue(message: string): never {
  throw new Issue(message);
}

async function waitFor<T>(read: () => Promise<T>, message: string) {
  const until = Date.now() + 1600;
  do {
    try {
      const result = await read();
      if (result) return result;
    } catch (error) {
      if (error instanceof Issue) throw error;
      // A page navigation can remove the previous execution context.
    }
    await delay(65);
  } while (Date.now() < until);
  return issue(message);
}

function controller(session: BrowserSession, mode: BrowserMode) {
  const { origin, send } = session;
  const mobile = mode.startsWith('mobile'),
    dark = mode.endsWith('dark');
  const width = mobile ? 390 : 1280,
    height = mobile ? 844 : 800;
  let world = 0,
    loader = '';
  async function configure() {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
    await send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ],
    });
  }

  // CDP receives only bundled functions, separate value arguments and a fresh
  // isolated execution context per document. No string interpolation or eval.
  async function call<A extends unknown[], R>(fn: (...args: A) => R, ...args: A): Promise<R> {
    const {
      frameTree: { frame },
    } = await send('Page.getFrameTree');
    if (!frame.url.startsWith(origin + '/') || !frame.loaderId) throw Error();
    if (!world || loader !== frame.loaderId) {
      const target = await send('Page.createIsolatedWorld', {
        frameId: frame.id,
        worldName: 'omdc-check',
      });
      world = target.executionContextId;
      loader = frame.loaderId;
    }
    const response = await send('Runtime.callFunctionOn', {
      executionContextId: world,
      functionDeclaration: fn.toString(),
      arguments: args.map((value) => ({ value })),
      returnByValue: true,
      silent: true,
    });
    if (response.exceptionDetails) throw Error();
    return response.result.value;
  }
  async function page(file: string, visit: boolean, reload = false) {
    const url = origin + '/' + file;
    let prior = '';
    if (reload) {
      const frame = (await send('Page.getFrameTree')).frameTree.frame;
      if (frame.url !== url || !frame.loaderId) issue('페이지 이동 실패');
      prior = frame.loaderId;
      await send('Page.reload', { loaderId: prior });
    }
    const target = visit ? await send('Page.navigate', { url }) : undefined;
    if (target?.errorText || (visit && !target?.loaderId)) issue('페이지 이동 실패');
    await waitFor(async () => {
      const frame = (await send('Page.getFrameTree')).frameTree.frame;
      return (
        frame.url === url &&
        frame.loaderId !== prior &&
        (!target || frame.loaderId === target.loaderId) &&
        (await call(loaded, dark))
      );
    }, '페이지 이동 실패');
    await delay(75);
  }

  const probe = (id: string, op: 'focused' | 'focus' | 'point') => call(locate, { op, id });
  async function click(id: string, prepare: () => Promise<void>) {
    const point = await waitFor(() => probe(id, 'point'), '조작 대상 확인 불가');
    if (typeof point !== 'object' || !Number.isFinite(point.x) || !Number.isFinite(point.y))
      issue('조작 대상 확인 불가');
    await prepare();
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', {
        type,
        x: point.x,
        y: point.y,
        button: 'left',
        clickCount: 1,
      });
  }
  async function key(name: 'Tab' | 'Enter' | 'a') {
    const code = name === 'a' ? 'KeyA' : name;
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', {
        type,
        key: name,
        code,
        windowsVirtualKeyCode: name === 'Tab' ? 9 : name === 'Enter' ? 13 : 65,
        ...(name === 'a'
          ? { modifiers: 2 }
          : name === 'Enter' && type === 'keyDown'
            ? { text: '\r' }
            : {}),
      });
    }
  }
  type Result = Extract<Step, { op: 'text' | 'api' }>;
  const matches = (step: Result) =>
    call(locate, {
      id: step.id,
      op: 'text',
      value: step.op === 'api' ? expected(step.path, step.field) : step.value,
    });
  // Only booleans leave the page. A newly inserted or newly revealed result also
  // counts as a transition. Plain page checks have no interaction prerequisite.
  const prior = new Map<Result, boolean>();
  async function act(step: Step, remaining: Step[]) {
    const prepare = async () => {
      prior.clear();
      for (const next of remaining) {
        if (interaction(next) || next.op === 'visit' || next.op === 'reload') break;
        if (next.op === 'api' || (next.op === 'text' && next.mode !== 'static'))
          prior.set(next, (await matches(next)) === true);
      }
      const request = remaining[0];
      session.beginAction(
        request?.op === 'request' && request.status === 503 ? request.path : undefined,
      );
    };
    switch (step.op) {
      case 'page':
      case 'visit':
      case 'reload':
        return page(step.file, step.op === 'visit', step.op === 'reload');
      case 'click':
        return click(step.id, prepare);
      case 'focus':
        await waitFor(() => probe(step.id, 'focus'), '키보드 접근 불가');
        break;
      case 'tab':
        await key('Tab');
        await waitFor(() => probe(step.id, 'focused'), '키보드 초점 이동 실패');
        break;
      case 'enter':
        if (!(await probe(step.id, 'focused'))) issue('키보드 초점 이동 실패');
        await prepare();
        return key('Enter');
      case 'select':
        await prepare();
        if (!(await call(locate, { op: 'select', id: step.id, index: step.index })))
          issue('선택 실패');
        break;
      case 'fill':
        await click(step.id, prepare);
        if (!(await probe(step.id, 'focused'))) issue('입력 실패');
        await key('a');
        await send('Input.insertText', { text: step.value });
        await waitFor(
          () => call(locate, { id: step.id, op: 'filled', value: step.value }),
          '입력 실패',
        );
        break;
      case 'request': {
        await waitFor(
          async () => session.statuses.get(step.path) === step.status,
          'API 요청·응답 확인 실패',
        );
        break;
      }
      case 'api':
      case 'text': {
        if (step.op === 'text' && step.mode === 'unchanged') {
          if (!prior.get(step) || !(await matches(step))) issue('동작 전후 상태 불일치');
          break;
        }
        if (prior.get(step)) issue('동작 전부터 결과 표시');
        await waitFor(
          async () =>
            (step.op !== 'api' || session.responses.includes(step.path)) && (await matches(step)),
          step.op === 'api' ? 'API 응답과 표시 불일치' : '표시 내용 불일치',
        );
        break;
      }
    }
  }
  async function inspect() {
    const status = await call(audit, width);
    if (status === 'tab') {
      for (let i = 0; i < 2; i++) {
        await key('Tab');
        if (await call(keyboard)) return;
      }
      issue('키보드 접근 불가');
    } else if (status !== 'ok') issue(status);
  }

  async function screenshot() {
    const shapes = await call(geometry);
    if (
      !Array.isArray(shapes) ||
      shapes.length > 500 ||
      shapes.some(
        (row) => !Array.isArray(row) || row.length > 9 || row.some((n) => !Number.isFinite(n)),
      )
    )
      issue('보호된 캡처 실패');
    // Never capture the untrusted document. Leave it first, draw the measured
    // layout on a dedicated script-free local page, then capture that page only.
    await page(capturePage, true);
    if (!(await call(draw, { shapes, width, height, dark }))) issue('보호된 캡처 실패');
    await delay(45);
    for (const [quality, scale] of [
      [76, 1],
      [44, 1],
      [40, 0.7],
    ]) {
      const frame = (await send('Page.getFrameTree')).frameTree.frame;
      if (frame.url !== origin + '/' + capturePage || frame.loaderId !== loader)
        issue('보호된 캡처 실패');
      const { data } = await send('Page.captureScreenshot', {
        format: 'jpeg',
        quality,
        clip: { x: 0, y: 0, width, height, scale },
      });
      if (
        typeof data === 'string' &&
        data.startsWith('/9j/') &&
        Buffer.byteLength(data, 'base64') <= 90 * 1024
      )
        return data as string;
    }
    return issue('보호된 캡처 실패');
  }
  return { configure, page, act, inspect, screenshot };
}

async function measure(
  session: BrowserSession,
  mode: BrowserMode,
  plan: BrowserPlan,
  guard: () => void,
): Promise<BrowserFrame> {
  const ui = controller(session, mode);
  let steps = 0,
    problem = '',
    image = '';
  const check = () => {
    guard();
    if (session.issues.length) issue(session.issues[0]);
  };
  try {
    await ui.configure();
    await ui.page(plan.start, true);
    check();
    for (const step of plan.steps) {
      steps++;
      await ui.act(step, plan.steps.slice(steps));
      await delay(45);
      check();
    }
    await ui.inspect();
    await delay(80);
    check();
  } catch (error) {
    problem =
      error instanceof Issue && isBrowserIssue(error.message)
        ? error.message
        : '검사 화면 확인 불가';
  }
  guard();
  try {
    image = await ui.screenshot();
  } catch {
    problem ||= '보호된 캡처 실패';
  }
  guard();
  if (isBrowserIssue(session.issues[0])) problem = session.issues[0];
  return {
    mode,
    image,
    steps,
    ok: !problem && !!image,
    ...(image && {
      visual: createHash('sha256').update(Buffer.from(image, 'base64')).digest('hex'),
    }),
    ...(problem && { issue: (steps ? steps + '단계 · ' : '') + problem }),
  };
}

export async function runBrowserScenario(
  input: BrowserInput & { observe?: (mode: BrowserMode, paths: string[]) => void },
): Promise<BrowserFrame[]> {
  const guard = () => {
    input.signal.throwIfAborted();
    input.check();
  };
  guard();
  const plan = validateBrowserScenario(input.scenario);
  const assets = browserAssets(input.sources, plan);
  const frames: BrowserFrame[] = [];
  const limit = AbortSignal.any([input.signal, AbortSignal.timeout(30000)]);
  for (const mode of browserModes) {
    guard();
    try {
      frames.push(
        await withBrowser(limit, assets, async (session) => {
          const frame = await measure(session, mode, plan, guard);
          input.observe?.(mode, session.assets);
          return frame;
        }),
      );
    } catch {
      guard();
      for (const skipped of browserModes.slice(frames.length))
        frames.push({
          mode: skipped,
          ok: false,
          steps: 0,
          image: '',
          issue: limit.aborted ? '검사 한도 초과' : '브라우저 실행 환경 확인 필요',
        });
      break;
    }
  }
  guard();
  return frames;
}
