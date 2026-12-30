import { t, locale } from './i18n.ts';
import { useEffect, useId, useRef, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Cable, CheckCircle2, ExternalLink, LoaderCircle, LogOut, RefreshCw } from 'lucide-react';
import type { AiConnection } from '../../../packages/contracts/ai.ts';
import type { CodexDiagnostics } from '../../../packages/contracts/codexDiagnostics.ts';
import { Editor } from './ManagementForms';
import { api } from './api';
import {
  accountName,
  codexSetup,
  mayRequestConnection,
  type ConnectionAction as Action,
  type ConnectionConfirmation,
} from './codexSetup';
import './codexConnection.css';

const queryKey = ['codex-diagnostics'];

export type AccountAction = (action: 'login' | 'logout', signal: AbortSignal) => Promise<boolean>;
interface Props {
  version: number;
  connection: AiConnection | null;
  dirty: boolean;
  busy: boolean;
  connect: () => Promise<boolean>;
  account: AccountAction;
  demo?: boolean;
}

function useLocalCheck(enabled: boolean) {
  return useQuery({
    queryKey,
    enabled,
    queryFn: ({ signal }) =>
      api<CodexDiagnostics>('/ai/diagnostics', { signal, timeoutMs: 25_000 }),
    // The folded step and its details share one check until the screen closes.
    staleTime: Infinity,
    gcTime: 0,
    networkMode: 'always',
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retryOnMount: false,
    retry: false,
  });
}

export function useCodexReadiness(connection: AiConnection | null | undefined, enabled: boolean) {
  const check = useLocalCheck(enabled);
  return (
    enabled &&
    check.isSuccess &&
    !check.isFetching &&
    check.data.state === 'checked' &&
    codexSetup(check.data, connection ?? null).step === 'ready'
  );
}

// The portal keeps Cancel available even inside a settings form disabled while a request is pending.
function LoginProgress({ cancel, cancelling }: { cancel: () => void; cancelling: boolean }) {
  const title = useId();
  return (
    <Dialog
      open
      fullWidth
      maxWidth="xs"
      aria-labelledby={title}
      aria-describedby={title + '-help'}
      onClose={(_, reason) => {
        if (reason === 'escapeKeyDown') cancel();
      }}
    >
      <DialogTitle id={title}>
        {cancelling ? t('tools.cancelingSignIn') : t('tools.signInUsingYourBrowser')}
      </DialogTitle>
      <DialogContent className="cx-wait">
        <p role="status" className="cx-wait-label">
          <LoaderCircle size={18} aria-hidden="true" />
          {cancelling
            ? t('tools.processingCancellation')
            : t('tools.waitingForChatgptAuthenticationAndConnectionCheck')}
        </p>
        <p id={title + '-help'}>
          {cancelling
            ? t('tools.youCanCloseTheSignInTab')
            : t('tools.finishSigningInToChatgptInYour')}
        </p>
        {!cancelling && <p className="mg-text">{t('tools.signInTimesOutAfterFiveMinutes')}</p>}
      </DialogContent>
      <DialogActions className="mg-footer">
        <button type="button" className="outline" onClick={cancel} disabled={cancelling}>
          {t('tools.cancelSignIn')}
        </button>
      </DialogActions>
    </Dialog>
  );
}

const confirmation = {
  login: {
    get title() {
      return t('tools.switchChatgptAccount');
    },
    get label() {
      return t('tools.signInWithAnotherAccount');
    },
  },
  logout: {
    get title() {
      return t('tools.signOutOfThisApp');
    },
    get label() {
      return t('tools.signOut');
    },
  },
  connect: {
    get title() {
      return t('tools.checkCodexConnection');
    },
    get label() {
      return t('tools.agreeAndCheck');
    },
  },
};

export function CodexSetup({
  version,
  connection,
  dirty,
  busy,
  connect,
  account,
  demo = false,
}: Props) {
  const [confirm, setConfirm] = useState<ConnectionConfirmation>();
  const [running, setRunning] = useState<Action>();
  const [retry, setRetry] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const active = useRef<AbortController | null>(null);
  const client = useQueryClient();
  const check = useLocalCheck(!demo);
  const local = check.data;
  const disabled = demo || local?.state === 'demo';
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  useEffect(() => {
    if (disabled) active.current?.abort();
  }, [disabled]);

  async function start(action: Action) {
    if (
      active.current ||
      busy ||
      dirty ||
      disabled ||
      check.isFetching ||
      check.isError ||
      !mayRequestConnection(action, local, connection, version, confirm)
    )
      return false;
    const controller = new AbortController();
    active.current = controller;
    setConfirm(undefined);
    setRunning(action);
    setCancelling(false);
    setRetry(false);
    try {
      const ok = action === 'connect' ? await connect() : await account(action, controller.signal);
      if (action === 'login' && !ok) setRetry(true);
      // Even a cancelled attempt can prepare the app home. Refresh only the offline check.
      void client.invalidateQueries({ queryKey, type: 'active' });
      return ok;
    } finally {
      if (active.current === controller) {
        active.current = null;
        setRunning(undefined);
      }
    }
  }

  if (disabled) return <p className="mg-text">{t('tools.demoModeDoesNotSupportPcChecks')}</p>;
  if (check.isError && !running)
    return (
      <div className="cx-setup">
        <p role="alert">{t('tools.couldnTLoadPcChecksMakeSure')}</p>
        <button
          type="button"
          className="outline"
          onClick={() => void check.refetch()}
          disabled={check.isFetching || busy}
        >
          {t('tools.recheckPc')}
        </button>
      </div>
    );
  if (!local)
    return <p role="status">{t('tools.checkingCodexInstallationAndIsolatedFoldersOn')}</p>;
  const status = codexSetup(local, connection);
  const ready = status.step === 'ready';
  const blocked = busy || !!running || check.isFetching;
  const ask = (action: Action) => setConfirm({ action, version });
  return (
    <div className="cx-setup">
      <p role="status" className={'cx-next' + (ready ? ' cx-ready' : '')}>
        {running === 'connect'
          ? t('tools.checkingSignInAndAvailableModels')
          : running === 'logout'
            ? t('tools.signingOutOfChatgptInThisApp')
            : check.isFetching
              ? t('tools.recheckingThisPc')
              : status.summary}
      </p>
      {!status.canVerify && local.windowsX64 && (
        <p className="mg-text">
          {t('tools.tryWithoutLogin')} <code>.\omdc.exe --demo</code>
          {t('tools.tryFromSource')} <code>npm.cmd run demo</code>
          {t('tools.endCommand')}
        </p>
      )}
      {status.hasAccount && (
        <div className="cx-account">
          {ready && <CheckCircle2 size={17} aria-hidden="true" />}
          <span>
            {status.loginUnknown
              ? t('tools.previouslyVerifiedAccount')
              : t('tools.accountInThisApp')}
          </span>
          <strong>{accountName(connection)}</strong>
        </div>
      )}
      {status.showFolders && (
        <div className="cx-guide">
          <strong>{t('tools.checkIsolatedFolders')}</strong>
          <p>{t('tools.filesOrFoldersSuchAsGitCodex')}</p>
          <p>{t('tools.keepExistingSettingsCheckFolderAccessAnd')}</p>
        </div>
      )}
      {status.canVerify && !status.hasAccount && (
        <p className="mg-text">{t('tools.afterYouSignInThroughYourDefault')}</p>
      )}
      <div className="ai-row">
        {status.canVerify && (
          <>
            {!status.hasAccount && (
              <button
                type="button"
                disabled={blocked || dirty}
                className="primary"
                onClick={() => void start('login')}
              >
                <ExternalLink size={16} aria-hidden="true" />
                {retry ? t('tools.retryChatgptSignIn') : t('tools.signInWithChatgpt')}
              </button>
            )}
            {local.isolation === 'ready' && (
              <button
                type="button"
                disabled={blocked || dirty}
                className={status.hasAccount && !ready ? 'primary' : 'outline'}
                onClick={() => ask('connect')}
              >
                <Cable size={16} aria-hidden="true" />
                {ready || status.step === 'retry'
                  ? t('tools.recheckConnection')
                  : t('tools.checkConnection')}
              </button>
            )}
            {status.hasAccount && (
              <>
                <button
                  className="outline"
                  type="button"
                  disabled={blocked || dirty}
                  onClick={() => ask('login')}
                >
                  <ExternalLink size={15} aria-hidden="true" />
                  {t('tools.switchAccount')}
                </button>
                <button
                  className="plain"
                  type="button"
                  disabled={blocked || dirty}
                  onClick={() => ask('logout')}
                >
                  <LogOut size={15} aria-hidden="true" />
                  {t('tools.signOut')}
                </button>
              </>
            )}
          </>
        )}
        {!status.canVerify && (
          <button
            type="button"
            disabled={blocked}
            className="outline"
            onClick={() => void check.refetch()}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {t('tools.recheckPc')}
          </button>
        )}
      </div>
      <details className="cx-checks" open={!status.canVerify || undefined}>
        <summary>{t('tools.pcChecksSupportedVersionsAndConnectionHistory')}</summary>
        <dl>
          <dt>Windows x64</dt>
          <dd>{local.windowsX64 ? t('tools.supportedEnvironment') : t('tools.unsupported')}</dd>
          <dt>{t('tools.codexInstallation')}</dt>
          <dd>
            {status.install}
            {local.version && ' · CLI ' + local.version}
          </dd>
          <dt>{t('tools.isolatedFolder')}</dt>
          <dd>{status.isolation}</dd>
          <dt>{t('tools.appSignIn')}</dt>
          <dd>{status.login}</dd>
          <dt>{t('tools.taskConnection')}</dt>
          <dd>{status.result}</dd>
          <dt>{t('tools.supportedCli')}</dt>
          <dd>{local.supportedVersions}</dd>
          {local.release && (
            <>
              <dt>{t('tools.codexApp')}</dt>
              <dd>{local.release}</dd>
            </>
          )}
          <dt>{t('tools.lastChecked')}</dt>
          <dd>
            {connection?.checkedAt
              ? new Date(connection.checkedAt).toLocaleString(locale())
              : t('tools.noHistory')}
          </dd>
        </dl>
        {ready && connection && (
          <p>
            {t('tools.availableModels', {
              models: connection.models.map((model) => model.name || model.id).join(', '),
            })}
          </p>
        )}
        {connection && status.step === 'retry' && <p>{connection.message}</p>}
        {status.canVerify && (
          <button
            type="button"
            disabled={blocked}
            className="link"
            onClick={() => void check.refetch()}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {t('tools.recheckPc')}
          </button>
        )}
        <p>{t('tools.pcChecksRunLocallyOmdcVerifiesThe')}</p>
      </details>
      {running === 'login' && (
        <LoginProgress
          cancelling={cancelling}
          cancel={() => {
            setCancelling(true);
            active.current?.abort();
          }}
        />
      )}
      {confirm && status.canVerify && (
        <Editor
          title={confirmation[confirm.action].title}
          label={confirmation[confirm.action].label}
          destructive={confirm.action === 'logout'}
          close={() => setConfirm(undefined)}
          busy={busy}
          disabled={dirty || blocked || confirm.version !== version}
          submit={() =>
            confirm.version !== version ? Promise.resolve(false) : start(confirm.action)
          }
        >
          {confirm.version !== version ? (
            <p role="alert">{t('tools.settingsChangedInAnotherWindowCloseThis')}</p>
          ) : confirm.action === 'connect' ? (
            <>
              <p>{t('tools.omdcMayStartCodexInADedicated')}</p>
              <p>{t('tools.noTasksRunAndNoProjectData')}</p>
            </>
          ) : (
            <>
              <strong>{t('tools.currentAccount', { account: accountName(connection) })}</strong>
              {confirm.action === 'logout' ? (
                <p>{t('tools.allProjectsInThisAppMustWait')}</p>
              ) : (
                <p>{t('tools.signInToTheNewAccountIn')}</p>
              )}
            </>
          )}
        </Editor>
      )}
    </div>
  );
}
