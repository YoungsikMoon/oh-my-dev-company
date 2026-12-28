import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AiConnection } from '../packages/contracts/ai.ts';
import {
  codexIsolationError,
  codexLoginRequired,
  type CodexDiagnostics,
} from '../packages/contracts/codexDiagnostics.ts';
import {
  CodexHelperError,
  CodexInstallError,
  supportedVersions,
} from '../apps/server/codex-process.ts';
import { diagnoseCodex } from '../apps/server/codexDiagnostics.ts';
import { accountName, codexSetup, mayRequestConnection } from '../apps/web/src/codexSetup.ts';

type Checked = Extract<CodexDiagnostics, { state: 'checked' }>;
const checks = {
  windowsX64: true,
  verify: async () => ({ exe: 'never-return-this-location', release: '0.0.0.1', version: 'mock' }),
  folders: () => 'ready' as const,
};

const good: AiConnection = {
  ready: true,
  login: 'chatgpt',
  version: 'mock',
  models: [{ id: 'm', name: 'model', defaultEffort: 'low', efforts: ['low'], isDefault: true }],
  message: 'ok',
  checkedAt: '2026-12-01T00:00:00Z',
};

const failed: AiConnection = {
  ...good,
  ready: false,
  login: 'unknown',
  models: [],
  message: 'failed',
};

async function diagnostic(
  overrides: Partial<NonNullable<Parameters<typeof diagnoseCodex>[0]>> = {},
): Promise<Checked> {
  const result = await diagnoseCodex({ ...checks, ...overrides });
  assert.equal(result.state, 'checked');
  return result;
}

test('Windows x64 이외 환경에서는 설치와 폴더 점검을 시도하지 않는다', async () => {
  let calls = 0;
  const local = await diagnostic({
    windowsX64: false,
    verify: async () => {
      calls++;
      return checks.verify();
    },
    folders: () => {
      calls++;
      return checks.folders();
    },
  });
  assert.equal(calls, 0);
  assert.equal(local.installation, 'skipped');
  assert.equal(local.isolation, 'skipped');
  const state = codexSetup(local, good);
  assert.equal(state.step, 'platform');
  assert.equal(state.canVerify, false);
});

test('미설치, 미검토 업데이트, 일반 검사 실패를 구분하고 내부 경로와 오류는 반환하지 않는다', async () => {
  for (const [error, step] of [
    [new CodexHelperError('private location'), 'build'],
    [new CodexInstallError('private location'), 'install'],
    [new CodexInstallError('private location', '0.0.0.2'), 'update'],
    [new Error('private location'), 'inspect'],
  ] as const) {
    const local = await diagnostic({
      verify: async () => {
        throw error;
      },
    });
    const state = codexSetup(local, good);
    assert.equal(state.step, step);
    assert.equal(state.canVerify, false);
    assert.equal(mayRequestConnection('login', local, null, 1), false);
    if (step === 'build') {
      assert.match(state.summary, /npm\.cmd run build.*npm\.cmd run native:build/);
      assert.doesNotMatch(state.install, /설치되지 않음/);
    }
    if (step === 'update') assert.match(state.summary, /실행 파일.*업데이트/);
    assert.equal(local.supportedVersions, supportedVersions);
    assert.equal(local.release, step === 'update' ? '0.0.0.2' : undefined);
    assert.doesNotMatch(JSON.stringify(local), /private/);
  }
  const local = await diagnostic();
  assert.equal(local.version, 'mock');
  assert.equal(local.release, '0.0.0.1');
  assert.doesNotMatch(JSON.stringify(local), /never-return/);
});

test('검토한 CLI 목록은 설치 안내와 실행 파일 검증에서 함께 쓴다', async () => {
  const versions = (await diagnostic()).supportedVersions.split(', ');
  assert.equal(versions.length, new Set(versions).size);
  assert.ok(versions.includes('0.178.0-alpha.5'));
  assert.ok(versions.includes('0.179.0'));
  assert.ok(versions.includes('0.180.0-alpha.5'));
  assert.ok(versions.includes('0.180.0-alpha.5.1'));
});

test('업데이트로 설치 검증을 통과하면 이전 호환성 오류 대신 재연결을 안내한다', async () => {
  const saved = {
    ...failed,
    version: '',
    message: '설치된 Codex 앱 26.1218.6710.0은 실행 파일과 통신 규격 검토가 필요합니다.',
  };
  const local = await diagnostic();
  const state = codexSetup(local, saved);
  assert.equal(state.step, 'connect');
  assert.equal(state.hasAccount, false);
  assert.match(state.summary, /연결 확인/);
  assert.equal(codexSetup({ ...local, installation: 'unreviewed' }, saved).canVerify, false);
  assert.equal(codexSetup({ ...local, isolation: 'blocked' }, saved).step, 'isolation');
  assert.equal(codexSetup(local, { ...failed, version: '' }).step, 'retry');
});

test('격리 오류와 비어 있는 전용 홈은 이전 연결 성공보다 우선한다', async () => {
  const local = await diagnostic({
    folders: () => {
      throw new Error('secret path');
    },
  });
  const blocked = codexSetup(local, good);
  assert.equal(blocked.step, 'isolation');
  assert.equal(blocked.canVerify, false);
  assert.equal(blocked.showFolders, true);
  assert.doesNotMatch(JSON.stringify(local), /secret path/);

  const first = codexSetup(await diagnostic({ folders: () => 'missing-home' }), good);
  assert.equal(first.step, 'login');
  assert.equal(first.canVerify, true);
  assert.match(first.login, /필요/);
});

test('설치와 격리 통과만으로 인증을 가정하지 않고 마지막 버전과 계정, 모델을 확인한다', async () => {
  const local = await diagnostic();
  const initial = codexSetup(local, null);
  assert.equal(initial.step, 'connect');
  assert.equal(initial.login, '미확인');
  assert.equal(initial.canVerify, true);
  const changed = codexSetup(local, { ...good, version: 'older' });
  assert.equal(changed.step, 'connect');
  assert.equal(changed.login, '미확인');
  assert.equal(codexSetup(local, { ...good, login: 'unknown' }).step, 'retry');
  assert.equal(codexSetup(local, { ...good, models: [] }).step, 'retry');
  const ready = codexSetup(local, good);
  assert.equal(ready.step, 'ready');
  assert.match(ready.result, /모델 1개/);
});

test('전용 로그인 필요, 동의 후 격리 실패, 일반 연결 실패의 다음 행동이 다르다', async () => {
  const local = await diagnostic();
  assert.equal(codexSetup(local, { ...failed, login: 'other' }).step, 'login');
  assert.equal(codexSetup(local, { ...failed, message: codexLoginRequired }).step, 'login');
  const isolation = codexSetup(local, { ...failed, message: codexIsolationError });
  assert.equal(isolation.step, 'retry');
  assert.equal(isolation.showFolders, true);
  const retry = codexSetup(local, failed);
  assert.equal(retry.step, 'retry');
  assert.equal(retry.showFolders, false);
  assert.equal(retry.canVerify, true);
  assert.notEqual(retry.summary, isolation.summary);
});

test('첫 로그인은 앱에서 시작하고 데모와 미검증 설치본에서는 계정 요청을 차단한다', async () => {
  const fresh = await diagnostic({ folders: () => 'missing-home' });
  const state = codexSetup(fresh, null);
  assert.equal(state.hasAccount, false);
  assert.match(state.summary, /ChatGPT/);
  assert.doesNotMatch(state.summary, /명령|PowerShell/);
  assert.equal(mayRequestConnection('login', fresh, null, 1), true);
  assert.equal(
    mayRequestConnection('logout', fresh, null, 1, { version: 1, action: 'logout' }),
    false,
  );
  for (const action of ['login', 'logout', 'connect'] as const) {
    const confirm = { action, version: 1 };
    assert.equal(mayRequestConnection(action, { state: 'demo' }, good, 1, confirm), false);
    assert.equal(mayRequestConnection(action, undefined, good, 1, confirm), false);
    assert.equal(
      mayRequestConnection(action, { ...fresh, installation: 'unreviewed' }, good, 1, confirm),
      false,
    );
    assert.equal(
      mayRequestConnection(action, { ...fresh, isolation: 'blocked' }, good, 1, confirm),
      false,
    );
  }
});

test('연결 확인, 계정 변경과 로그아웃은 현재 설정에 대한 명시적 확인만 인정한다', async () => {
  const local = await diagnostic();
  const signedIn = { ...good, accountLabel: 'ab***' };
  assert.equal(accountName(signedIn), 'ab***');
  assert.equal(accountName(good), 'ChatGPT 계정');
  assert.equal(codexSetup(local, signedIn).hasAccount, true);
  for (const action of ['login', 'logout', 'connect'] as const) {
    const confirm = { action, version: 3 };
    assert.equal(mayRequestConnection(action, local, signedIn, 3), false);
    assert.equal(mayRequestConnection(action, local, signedIn, 3, confirm), true);
    assert.equal(mayRequestConnection(action, local, signedIn, 4, confirm), false);
  }
  const noModels = codexSetup(local, { ...signedIn, ready: false, models: [] });
  assert.equal(noModels.hasAccount, true);
  assert.equal(noModels.step, 'retry');
  assert.match(noModels.summary, /모델/);
  const signedOut = { ...failed, message: codexLoginRequired, accountLabel: 'old' };
  assert.equal(accountName(signedOut), '');
  assert.equal(codexSetup(local, signedOut).hasAccount, false);
  assert.equal(mayRequestConnection('login', local, signedOut, 4), true);
});
