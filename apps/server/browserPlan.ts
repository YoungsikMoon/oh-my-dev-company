import type { Source } from './browserTypes.ts';
import { sensitive } from './inventory-files.ts';

export const capturePage = '_omdc_capture.html';
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
const api = {
  '/api/items': {
    items: [
      { id: 1, name: 'Alpha', active: true },
      { id: 2, name: 'Beta', active: false },
      { id: 3, name: 'Gamma', active: true },
    ],
    total: 3,
  },
  '/api/login': { ok: true, user: { name: 'QA Demo' } },
};
const values = ['Alpha', 'Beta', 'Gamma', 'qa-user', 'qa-pass'];
type Assertion = 'static' | 'changed' | 'unchanged';
type Step =
  | { op: 'click' | 'focus' | 'tab' | 'enter'; id: string }
  | { op: 'page' | 'visit' | 'reload'; file: string }
  | { op: 'request'; path: keyof typeof api; status: 200 | 503 }
  | { op: 'select'; id: string; index: number }
  | { op: 'fill'; id: string; value: string }
  | { op: 'text'; id: string; value: string; mode?: Assertion }
  | { op: 'api'; id: string; path: keyof typeof api; field: string };
export type BrowserPlan = { version: 1; start: string; steps: Step[] };
export type { Step };

// A lookup can refer only to an own scalar on one of the fixed synthetic
// fixtures. No object prototypes, expressions, requests or credentials.
export function expected(path: string, field: string) {
  if (!Object.hasOwn(api, path) || !field || field.length > 40) return;
  let value: unknown = api[path as keyof typeof api];
  for (const key of field.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key) || key === 'length')
      return;
    value = Reflect.get(value, key);
  }
  if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number')
    return String(value);
}

function invalid(): never {
  throw Error('브라우저 검사 설정과 선택한 루트 HTML·JS·CSS를 확인해 주세요.');
}
function html(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    /^[A-Za-z0-9_-]{1,120}\.html$/.test(path) &&
    path.toLowerCase() !== capturePage
  );
}
function object(value: unknown): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    invalid();
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, ...allowed: string[]) {
  if (!Object.keys(value).every((k) => allowed.includes(k))) invalid();
}
function step(value: unknown): Step {
  const item = object(value);
  const { op, id, file } = item;
  if (op === 'request') {
    keys(item, 'op', 'path', 'status');
    const { path, status } = item;
    if ((path !== '/api/items' && path !== '/api/login') || (status !== 200 && status !== 503))
      invalid();
    return { op, path, status };
  }
  if (op === 'page' || op === 'visit' || op === 'reload') {
    keys(item, 'op', 'file');
    if (!html(file)) invalid();
    return { op, file };
  }
  if (typeof id !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(id)) invalid();
  switch (op) {
    case 'click':
    case 'focus':
    case 'tab':
    case 'enter':
      keys(item, 'op', 'id');
      return { op, id };
    case 'select': {
      keys(item, 'op', 'id', 'index');
      const index = item.index;
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > 99)
        invalid();
      return { op, id, index };
    }
    case 'text':
    case 'fill': {
      if (op === 'text') keys(item, 'op', 'id', 'value', 'mode');
      else keys(item, 'op', 'id', 'value');
      const text = item.value;
      if (
        typeof text !== 'string' ||
        !text.trim() ||
        !/^[-\p{L}\p{M}\p{N} _!?%,.·()]{1,80}$/u.test(text) ||
        sensitive(text) ||
        (op === 'fill' && !values.includes(text))
      )
        invalid();
      if (op === 'text' && item.mode !== undefined) {
        const mode = item.mode;
        if (mode !== 'static' && mode !== 'changed' && mode !== 'unchanged') invalid();
        return { op, id, value: text, mode };
      }
      return { op, id, value: text };
    }
    case 'api': {
      keys(item, 'op', 'id', 'path', 'field');
      const { path, field } = item;
      if (
        (path !== '/api/items' && path !== '/api/login') ||
        typeof field !== 'string' ||
        expected(path, field) === undefined
      )
        invalid();
      return { op, id, path, field };
    }
    default:
      invalid();
  }
}
export function defaultBrowserScenario(sources: Source[]): BrowserPlan {
  const pages = sources.filter((f) => html(f.path));
  if (pages.length !== 1) invalid();
  return { version: 1, start: pages[0].path, steps: [] };
}
export function interaction(step: Step) {
  return step.op === 'click' || step.op === 'enter' || step.op === 'fill' || step.op === 'select';
}
export function validateBrowserScenario(scenario: unknown): BrowserPlan {
  const input = object(scenario);
  keys(input, 'version', 'start', 'steps');
  const start = input.start === undefined ? 'index.html' : input.start;
  if (input.version !== 1 || !html(start) || !Array.isArray(input.steps) || input.steps.length > 24)
    invalid();
  const steps = input.steps.map(step);
  let active = false;
  for (const [index, current] of steps.entries()) {
    if (interaction(current)) active = true;
    if (current.op === 'visit' || current.op === 'reload') active = false;
    if (current.op === 'text' && current.mode && current.mode !== 'static' && !active) invalid();
    // A response fixture belongs to exactly one interaction, before its UI assertions.
    if (current.op === 'request' && (!index || !interaction(steps[index - 1]))) invalid();
  }
  return { version: 1, start, steps };
}

export function browserAssets(sources: Source[], plan: BrowserPlan) {
  const files = new Map<string, { type: string; body: string }>();
  const names = new Set<string>();
  let total = 0;
  for (const { path, text } of sources) {
    const ext = /^[A-Za-z0-9_-]{1,120}\.(html|js|css)$/.exec(path)?.[1];
    if (!ext) continue;
    const lower = path.toLowerCase();
    if (
      lower === capturePage ||
      names.has(lower) ||
      sensitive(text) ||
      text.includes('\0') ||
      Buffer.byteLength(text) > 48 * 1024 ||
      (total += Buffer.byteLength(text)) > 96 * 1024
    )
      invalid();
    names.add(lower);
    files.set('/' + path, { type: types[ext as keyof typeof types], body: text });
  }
  if (
    !files.has('/' + plan.start) ||
    plan.steps.some((s) => 'file' in s && !files.has('/' + s.file))
  )
    invalid();
  for (const [path, data] of Object.entries(api))
    files.set(path, { type: 'application/json', body: JSON.stringify(data) });
  files.set('/' + capturePage, {
    type: 'text/html',
    body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;overflow:hidden}canvas{display:block}</style><canvas></canvas>',
  });
  return files;
}
