import type { AiConnection } from '../../../packages/contracts/ai.ts';
import {
  codexIsolationError,
  codexLoginRequired,
  codexReviewPrefix,
  type CodexDiagnostics,
} from '../../../packages/contracts/codexDiagnostics.ts';

type Checked = Extract<CodexDiagnostics, { state: 'checked' }>;
type Step =
  | 'platform'
  | 'build'
  | 'install'
  | 'update'
  | 'inspect'
  | 'isolation'
  | 'login'
  | 'connect'
  | 'retry'
  | 'ready';

function previousInstallBlock(connection: AiConnection | null) {
  return (
    !!connection &&
    !connection.ready &&
    !connection.version &&
    connection.message.startsWith(codexReviewPrefix)
  );
}

function nextStep(local: Checked, connection: AiConnection | null): Step {
  if (!local.windowsX64) return 'platform';
  if (local.installation === 'helper') return 'build';
  if (local.installation === 'missing') return 'install';
  if (local.installation === 'unreviewed') return 'update';
  if (local.installation !== 'verified' || !local.version) return 'inspect';
  if (local.isolation === 'blocked' || local.isolation === 'skipped') return 'isolation';
  if (local.isolation === 'missing-home') return 'login';
  if (!connection || previousInstallBlock(connection)) return 'connect';
  if (connection.version && connection.version !== local.version) return 'connect';
  if (connection.login === 'other' || connection.message === codexLoginRequired) return 'login';
  return connection.ready &&
    connection.login === 'chatgpt' &&
    connection.version === local.version &&
    connection.models.length > 0
    ? 'ready'
    : 'retry';
}

export function codexSetup(local: Checked, connection: AiConnection | null) {
  const step = nextStep(local, connection);
  const connectable = ['ready', 'login', 'connect', 'retry'].includes(step);
  const current =
    connectable && local.isolation === 'ready' && local.version === connection?.version;
  const login =
    step === 'login'
      ? 'ChatGPT 로그인 필요'
      : current && connection?.login === 'chatgpt'
        ? 'ChatGPT 확인'
        : '미확인';
  const result =
    step === 'ready' && connection
      ? '확인 완료 · 모델 ' + connection.models.length + '개'
      : step === 'retry'
        ? '연결 실패'
        : step === 'login'
          ? '로그인 후 확인'
          : connection
            ? '다시 확인 필요'
            : '확인 전';
  const install = {
    helper: '검사 도구 준비 필요',
    missing: '설치되지 않음',
    unreviewed: '설치됨 · 호환성 미검증',
    verified: '검증 완료',
    unknown: '확인 실패',
    skipped: '점검 보류',
  }[local.installation];
  const isolation = {
    skipped: '점검 보류',
    blocked: '폴더 확인 필요',
    ready: '폴더 검사 통과',
    'missing-home': '로그인할 때 준비',
  }[local.isolation];
  const next: Record<Step, string> = {
    platform:
      '실제 업무에는 Windows x64와 64비트 Node.js가 필요합니다. 지원되는 환경에서 대표실을 실행하세요.',
    build:
      '검사 도구가 없어 Codex 설치 여부를 확인하지 못했습니다. 앱을 닫고 Windows ZIP 전체를 새 폴더에 풀어 omdc.exe를 실행하세요. 직접 빌드할 때만 OMDC 소스 폴더에서 npm.cmd run build와 npm.cmd run native:build를 차례로 실행하세요.',
    install: 'Microsoft Store에서 Windows x64용 Codex 앱을 설치한 뒤 ‘PC 다시 점검’을 누르세요.',
    update:
      '설치된 Codex 실행 파일이 검증 목록에 없어 AI 연결을 중단했습니다. Codex 업데이트 후에도 발생할 수 있습니다. 이 설치본을 지원하는 대표실 버전으로 업데이트하세요.',
    inspect:
      '설치본을 검증하지 못했습니다. Microsoft Store에 설치된 Codex 앱과 파일 접근 권한을 확인한 뒤 ‘PC 다시 점검’을 누르세요.',
    isolation: '전용 폴더를 격리할 수 없습니다. 아래 폴더 조건을 확인한 뒤 다시 점검하세요.',
    login: '업무에 사용할 ChatGPT 계정으로 로그인하세요.',
    connect: previousInstallBlock(connection)
      ? '현재 Codex 설치본을 확인했습니다. ‘연결 확인’을 눌러 계정과 사용 가능한 모델을 확인하세요.'
      : connection?.version && connection.version !== local.version
        ? '설치 버전이 바뀌었습니다. 현재 설치본으로 연결을 다시 확인하세요.'
        : 'ChatGPT로 로그인하세요. 이미 이 앱에 로그인했다면 연결만 확인해도 됩니다.',
    retry:
      connection?.message === codexIsolationError
        ? '실행 중 격리 검사를 통과하지 못했습니다. 아래 폴더 조건을 확인한 뒤 연결을 다시 확인하세요.'
        : connection?.login === 'chatgpt'
          ? 'ChatGPT 로그인은 확인했지만 업무 연결을 마치지 못했습니다. 인터넷 연결을 확인하고 모델을 다시 확인하세요.'
          : '연결을 확인하지 못했습니다. 인터넷 연결과 Windows용 Codex 상태를 확인한 뒤 다시 시도하세요.',
    ready: 'ChatGPT 연결 완료 · 사용 가능한 모델 ' + (connection?.models.length ?? 0) + '개',
  };
  return {
    step,
    login,
    install,
    isolation,
    result,
    // The user may have signed in outside the app since the local check.
    // The consented connection check revalidates the binary and home first.
    canVerify: connectable,
    hasAccount:
      connectable &&
      step !== 'login' &&
      local.isolation === 'ready' &&
      connection?.login === 'chatgpt',
    showFolders:
      step === 'isolation' || (step === 'retry' && connection?.message === codexIsolationError),
    summary: next[step],
  };
}

export function accountName(connection: AiConnection | null | undefined) {
  if (connection?.login !== 'chatgpt') return '';
  return connection.accountLabel?.trim() || 'ChatGPT 계정';
}

export type ConnectionAction = 'login' | 'logout' | 'connect';
export type ConnectionConfirmation = { action: ConnectionAction; version: number };

// Only a first login is a one-click action. A different settings revision invalidates a confirmation.
export function mayRequestConnection(
  action: ConnectionAction,
  local: CodexDiagnostics | undefined,
  connection: AiConnection | null,
  version: number,
  confirm?: ConnectionConfirmation,
) {
  if (local?.state !== 'checked') return false;
  const status = codexSetup(local, connection);
  if (!status.canVerify || (action === 'logout' && !status.hasAccount)) return false;
  if (action === 'login' && !status.hasAccount) return !confirm;
  return confirm?.action === action && confirm.version === version;
}
