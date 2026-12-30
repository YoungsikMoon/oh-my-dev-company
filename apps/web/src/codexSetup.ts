import { t } from './i18n.ts';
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
      ? t('tools.chatgptSignInRequired')
      : current && connection?.login === 'chatgpt'
        ? t('tools.chatgptVerified')
        : t('tools.unknown');
  const result =
    step === 'ready' && connection
      ? t('tools.verifiedModels', { count: connection.models.length })
      : step === 'retry'
        ? t('tools.connectionFailed')
        : step === 'login'
          ? t('tools.checkAfterSignIn')
          : connection
            ? t('tools.codexSetupRecheckRequired')
            : t('tools.notChecked');
  const install = {
    helper: t('tools.verificationToolRequired'),
    missing: t('tools.notInstalled'),
    unreviewed: t('tools.installedCompatibilityUnknown'),
    verified: t('tools.verified'),
    unknown: t('tools.checkFailed'),
    skipped: t('tools.checkDeferred'),
  }[local.installation];
  const isolation = {
    skipped: t('tools.checkDeferred'),
    blocked: t('tools.checkFolder'),
    ready: t('tools.folderVerified'),
    'missing-home': t('tools.createdOnSignIn'),
  }[local.isolation];
  const next: Record<Step, string> = {
    platform: t('tools.realTasksRequireWindowsX64And64'),
    build: t('tools.unableToCheckCodexBecauseTheVerification'),
    install: t('tools.installTheWindowsX64CodexAppFrom'),
    update: t('tools.aiConnectionBlockedBecauseTheInstalledCodex'),
    inspect: t('tools.couldnTVerifyThisInstallationCheckThe'),
    isolation: t('tools.unableToIsolateTheDedicatedFolderReview'),
    login: t('tools.signInWithTheChatgptAccountYou'),
    connect: previousInstallBlock(connection)
      ? t('tools.codexInstallationVerifiedSelectCheckConnectionTo')
      : connection?.version && connection.version !== local.version
        ? t('tools.theInstalledVersionChangedRecheckTheConnection')
        : t('tools.signInWithChatgptIfYouRe'),
    retry:
      connection?.message === codexIsolationError
        ? t('tools.runtimeIsolationCheckFailedReviewTheFolder')
        : connection?.login === 'chatgpt'
          ? t('tools.chatgptSignInSucceededButTheTask')
          : t('tools.couldnTVerifyTheConnectionCheckYour'),
    ready: t('tools.chatgptConnectedAvailableModels', { count: connection?.models.length ?? 0 }),
  };
  return {
    step,
    login,
    loginUnknown: step !== 'login' && !(current && connection?.login === 'chatgpt'),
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
  return connection.accountLabel?.trim() || t('tools.chatgptAccount');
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
