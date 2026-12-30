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
        {cancelling ? '로그인 취소 중' : '브라우저에서 로그인하세요'}
      </DialogTitle>
      <DialogContent className="cx-wait">
        <p role="status" className="cx-wait-label">
          <LoaderCircle size={18} aria-hidden="true" />
          {cancelling ? '취소 요청을 처리하고 있습니다.' : 'ChatGPT 인증과 연결 확인 대기 중'}
        </p>
        <p id={title + '-help'}>
          {cancelling
            ? '열린 로그인 탭은 닫아도 됩니다.'
            : '기본 브라우저에서 ChatGPT 인증을 마치고 이 창으로 돌아오세요. 로그인 후 연결과 사용 가능한 모델을 자동으로 확인합니다.'}
        </p>
        {!cancelling && (
          <p className="mg-text">
            인증 대기 시간은 최대 5분입니다. 브라우저가 열리지 않으면 취소한 뒤 기본 브라우저 설정을
            확인하고 다시 시도하세요.
          </p>
        )}
      </DialogContent>
      <DialogActions className="mg-footer">
        <button type="button" className="outline" onClick={cancel} disabled={cancelling}>
          로그인 취소
        </button>
      </DialogActions>
    </Dialog>
  );
}

const confirmation = {
  login: { title: 'ChatGPT 계정을 변경할까요?', label: '다른 계정으로 로그인' },
  logout: { title: '이 앱에서 로그아웃할까요?', label: '로그아웃' },
  connect: { title: 'Codex 연결 확인', label: '동의하고 확인' },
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

  if (disabled)
    return (
      <p className="mg-text">
        예시 모드에서는 PC 점검과 ChatGPT 로그인, 실제 업무 연결을 지원하지 않습니다.
      </p>
    );
  if (check.isError && !running)
    return (
      <div className="cx-setup">
        <p role="alert">
          PC 점검 결과를 불러오지 못했습니다. 대표실 서버가 실행 중인지 확인하세요.
        </p>
        <button
          type="button"
          className="outline"
          onClick={() => void check.refetch()}
          disabled={check.isFetching || busy}
        >
          PC 다시 점검
        </button>
      </div>
    );
  if (!local) return <p role="status">이 PC의 Codex 설치본과 격리 폴더를 확인하고 있습니다.</p>;
  const status = codexSetup(local, connection);
  const ready = status.step === 'ready';
  const blocked = busy || !!running || check.isFetching;
  const ask = (action: Action) => setConfirm({ action, version });
  return (
    <div className="cx-setup">
      <p role="status" className={'cx-next' + (ready ? ' cx-ready' : '')}>
        {running === 'connect'
          ? '로그인과 사용 가능한 모델을 확인하고 있습니다.'
          : running === 'logout'
            ? '이 앱의 ChatGPT 계정에서 로그아웃하고 있습니다.'
            : check.isFetching
              ? 'PC를 다시 점검하고 있습니다.'
              : status.summary}
      </p>
      {!status.canVerify && local.windowsX64 && (
        <p className="mg-text">
          로그인 없이 체험하려면 Windows ZIP을 푼 폴더에서 <code>.\omdc.exe --demo</code>를
          실행하세요. 직접 빌드했다면 OMDC 소스 폴더에서 <code>npm.cmd run demo</code>를 실행하세요.
        </p>
      )}
      {status.hasAccount && (
        <div className="cx-account">
          {ready && <CheckCircle2 size={17} aria-hidden="true" />}
          <span>{status.login === '미확인' ? '이전에 확인한 계정' : '이 앱의 계정'}</span>
          <strong>{accountName(connection)}</strong>
        </div>
      )}
      {status.showFolders && (
        <div className="cx-guide">
          <strong>격리 폴더 확인 방법</strong>
          <p>
            대표실 데이터 폴더와 그 상위에 .git, .codex, .agents, AGENTS.md 등이 있으면 실행이
            차단됩니다. 전용 codex-home에는 사용자 설정, 지침, 추가 스킬이나 링크를 두지 마세요.
          </p>
          <p>
            기존 설정을 삭제하지 마세요. 간섭이 없는 위치와 폴더 접근 권한을 확인하고, PC 공통 Codex
            설정은 관리자에게 문의하세요.
          </p>
        </div>
      )}
      {status.canVerify && !status.hasAccount && (
        <p className="mg-text">
          기본 브라우저에서 인증하면 이 앱이 OpenAI에 연결해 사용 가능한 모델을 자동으로 확인합니다.
          이때 프로젝트 자료는 보내지 않습니다.
        </p>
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
                {retry ? 'ChatGPT 로그인 다시 시도' : 'ChatGPT로 로그인'}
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
                {ready || status.step === 'retry' ? '연결 다시 확인' : '연결 확인'}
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
                  계정 변경
                </button>
                <button
                  className="plain"
                  type="button"
                  disabled={blocked || dirty}
                  onClick={() => ask('logout')}
                >
                  <LogOut size={15} aria-hidden="true" />
                  로그아웃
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
            PC 다시 점검
          </button>
        )}
      </div>
      <details className="cx-checks" open={!status.canVerify || undefined}>
        <summary>PC 점검 · 지원 버전과 연결 기록</summary>
        <dl>
          <dt>Windows x64</dt>
          <dd>{local.windowsX64 ? '지원 환경' : '지원하지 않음'}</dd>
          <dt>Codex 설치본</dt>
          <dd>
            {status.install}
            {local.version && ' · CLI ' + local.version}
          </dd>
          <dt>격리 폴더</dt>
          <dd>{status.isolation}</dd>
          <dt>전용 로그인</dt>
          <dd>{status.login}</dd>
          <dt>업무 연결</dt>
          <dd>{status.result}</dd>
          <dt>지원 CLI</dt>
          <dd>{local.supportedVersions}</dd>
          {local.release && (
            <>
              <dt>Codex 앱</dt>
              <dd>{local.release}</dd>
            </>
          )}
          <dt>마지막 확인</dt>
          <dd>
            {connection?.checkedAt
              ? new Date(connection.checkedAt).toLocaleString('ko-KR')
              : '기록 없음'}
          </dd>
        </dl>
        {ready && connection && (
          <p>
            사용 가능한 모델 · {connection.models.map((model) => model.name || model.id).join(', ')}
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
            PC 다시 점검
          </button>
        )}
        <p>
          PC 점검은 이 컴퓨터에서만 진행합니다. Microsoft Store 앱에 포함된 CLI의 실행 파일을
          검증합니다. 앱 버전과 CLI 버전은 다릅니다.
        </p>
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
            <p role="alert">
              다른 창에서 설정이 변경됐습니다. 창을 닫고 현재 계정을 다시 확인하세요.
            </p>
          ) : confirm.action === 'connect' ? (
            <>
              <p>
                전용 폴더에서 Codex를 시작하고, 로그인 상태와 사용 가능한 모델을 확인하기 위해
                OpenAI에 연결할 수 있습니다.
              </p>
              <p>업무를 실행하거나 프로젝트 자료를 전송하지 않습니다.</p>
            </>
          ) : (
            <>
              <strong>현재 계정 · {accountName(connection)}</strong>
              {confirm.action === 'logout' ? (
                <p>
                  이 앱의 모든 프로젝트에서 다시 로그인할 때까지 실제 AI 업무를 시작할 수 없습니다.
                  프로젝트와 업무 기록은 유지됩니다.
                </p>
              ) : (
                <p>
                  기본 브라우저에서 새 계정으로 인증하세요. 인증이 끝나면 이 앱의 모든 프로젝트에서
                  사용할 계정이 바뀌며, OpenAI 연결과 사용 가능한 모델을 자동으로 확인합니다.
                  프로젝트 자료는 보내지 않습니다.
                </p>
              )}
            </>
          )}
        </Editor>
      )}
    </div>
  );
}
