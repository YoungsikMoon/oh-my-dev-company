import {
  browserModes,
  type BrowserAttempt,
  type BrowserFrame,
} from '../../packages/contracts/browser.ts';
import { digest, type Source } from './analysisPolicy.ts';
import { localRoot, textFile, sensitive } from './inventory-files.ts';
import { reject } from './projects.ts';

export type BrowserPermission = { check: () => void; signal: AbortSignal };
type ReviewSpace = {
  root: string;
  branch: string;
  paths: string[];
  dir: string;
  base: string;
  tree: string;
  readonly changedFiles: string[];
  original: Source[];
  sources: Source[];
};

const manifest = 'omdc.qa.json';
function config(path: string) {
  try {
    const file = textFile(localRoot(path), manifest, 8192);
    if (file !== null && sensitive(file)) throw Error();
    return file?.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n') ?? null;
  } catch {
    return reject('브라우저 QA 설정을 확인할 수 없습니다. 루트의 omdc.qa.json을 확인하세요.', 409);
  }
}
export function assertBrowserScope(root: string, expected: string) {
  if (digest(config(root)) !== expected)
    reject('브라우저 검사 설정이 바뀌었습니다. 다시 검증하세요.', 409);
}
export function completeViews(frames: BrowserFrame[]) {
  return (
    frames.length === browserModes.length &&
    browserModes.every((mode) => frames.some((frame) => frame.mode === mode && !!frame.image))
  );
}
export function coversChanges(changed: string[], seen: Map<string, string[]>) {
  const assets = changed.filter((p) => /\.(?:[cm]?[jt]sx?|html?|css|s[ac]ss|vue|svelte)$/i.test(p));
  return (
    assets.length > 0 &&
    browserModes.every((mode) => assets.every((p) => seen.get(mode)?.includes(p)))
  );
}
function assets(files: Source[]) {
  return files.filter((f) => /^[A-Za-z0-9_-]{1,120}\.(?:html|css|js)$/.test(f.path));
}
function html(files: Source[]) {
  return files.some((s) => /\.html$/i.test(s.path));
}

export class BrowserReview {
  private readonly permission: BrowserPermission;
  private readonly raw: string | null;
  private readonly attempts: BrowserAttempt[] = [];
  readonly scenarioHash: string;
  constructor(permission: BrowserPermission, space: ReviewSpace) {
    this.permission = permission;
    this.raw = config(space.dir);
    this.scenarioHash = digest(this.raw);
    assertBrowserScope(space.root, this.scenarioHash);
    if (!html(assets(space.original)))
      reject(
        '브라우저 QA에는 선택한 루트 HTML 파일이 필요합니다. 화면 파일을 직접 지정한 뒤 다시 시작하세요.',
        409,
      );
  }
  async verify(space: ReviewSpace) {
    const { check, signal } = this.permission;
    const current = () => {
      signal.throwIfAborted();
      check();
      assertBrowserScope(space.root, this.scenarioHash);
      assertBrowserScope(space.dir, this.scenarioHash);
    };
    current();
    const original = assets(space.original),
      sources = assets(space.sources);
    const { runBrowserScenario, defaultBrowserScenario, validateBrowserScenario } =
      await import('./browserScenario.ts');
    const { saveBrowserEvidence } = await import('./browserEvidence.ts');
    const { isBrowserIssue } = await import('./browserIssues.ts');
    let scenario: unknown;
    try {
      scenario =
        this.raw === null
          ? defaultBrowserScenario(original)
          : validateBrowserScenario(JSON.parse(this.raw));
    } catch {
      return {
        ok: false,
        summary: '미검증 · 브라우저 QA · 시작 HTML과 omdc.qa.json의 형식을 확인하세요.',
      };
    }
    let stage = '변경 전 화면';
    try {
      const baseline =
        this.attempts[0]?.baseline ??
        (await runBrowserScenario({ sources: original, scenario, signal, check: current }));
      current();
      stage = '변경 후 화면';
      const seen = new Map<string, string[]>();
      const candidate = await runBrowserScenario({
        sources,
        scenario,
        signal,
        check: current,
        observe: (mode, files) => seen.set(mode, files),
      });
      current();
      if (!completeViews(baseline) || !completeViews(candidate)) throw Error();
      const ok = candidate.every((frame) => frame.ok && !frame.issue);
      if (ok && !coversChanges(space.changedFiles, seen))
        return {
          ok: false,
          summary:
            '미검증 · 브라우저 QA · 변경된 화면 파일을 모든 환경에서 불러오지 못했습니다. 검사 경로와 파일 형식을 확인하세요.',
        };
      const attempt: BrowserAttempt = {
        base: space.base,
        tree: space.tree,
        scenarioHash: this.scenarioHash,
        ok,
        sources: [...new Set([...original, ...sources].map((f) => f.path))],
        baseline,
        candidate,
      };
      stage = '화면 기록 저장';
      if (this.attempts.length === 2) this.attempts.pop();
      this.attempts.push(attempt);
      saveBrowserEvidence(space.dir, this.attempts, space);
      current();
      const pass = candidate.filter((f) => f.ok).length;
      const different = candidate.filter((f) => {
        const control = baseline.find((b) => b.mode === f.mode);
        return !!f.visual && !!control?.visual && f.visual !== control.visual;
      }).length;
      const fault = candidate.find((f) => !f.ok || f.issue);
      const reason = fault && isBrowserIssue(fault.issue) ? fault.issue : '화면 동작 불일치';
      return {
        ok,
        summary:
          (ok ? '통과' : '실패') +
          ' · 브라우저 QA · 모바일·데스크톱 두 테마 ' +
          pass +
          '/4 · 변경 전 ' +
          baseline.filter((f) => f.ok).length +
          '/4 · 레이아웃 차이 ' +
          different +
          '개' +
          (fault ? ' · ' + fault.mode + ' · ' + reason : ''),
      };
    } catch {
      current();
      return {
        ok: false,
        summary:
          '미검증 · 브라우저 QA · ' +
          stage +
          ' 확인이 중단됐습니다. 브라우저와 선택한 정적 파일을 확인하세요.',
      };
    }
  }
}
