import { useId, useRef, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, RefreshCw } from 'lucide-react';
import type { Project } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import './agentSettings.css';

const endpoint = '/agent-settings';
const key = ['agent-settings'];
const grants = { read: '조회만', chat: '조회·대화', work: '대화·업무 관리' };
type Grant = keyof typeof grants;
type Integration = 'skill' | 'mcp';
type Option = 'installed' | 'missing' | 'outdated' | 'changed' | 'unavailable';
type Change = 'save' | 'disconnect' | 'rotate' | `${'install' | 'remove'}-${Integration}`;
type Scope = { grants: Record<string, Grant>; diffProjects: string[] };
interface Settings extends Scope {
  version: number;
  enabled: boolean;
  cliReady: boolean;
  credentialReady: boolean;
  cliPath: string;
  appVersion: string;
  skillState: Option;
  skillPath: string;
  mcpState: Option;
  mcpCommand: string;
  mcpConfig: string;
  diagnostic?: string;
  logs: { at: string; client: string; op: string; status: string; bytes: number }[];
  usage: { calls: number; bytes: number; errors: number };
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const [note, setNote] = useState('');
  return (
    <div className="agent-copy">
      <code>{value}</code>
      <button
        type="button"
        className="plain"
        aria-label={label + ' 복사'}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setNote('복사했습니다.');
          } catch {
            setNote('텍스트를 직접 선택해 복사하세요.');
          }
        }}
      >
        <Copy size={14} aria-hidden="true" /> 복사
      </button>
      {note && <small role="status">{note}</small>}
    </div>
  );
}

function ProjectScope({
  projects,
  scope,
  setScope,
}: {
  projects: Project[];
  scope: Scope;
  setScope: (next: Scope) => void;
}) {
  const names = new Set(projects.map((p) => p.name));
  function update(id: string, role: Grant | '') {
    const next = { ...scope.grants };
    if (role) next[id] = role;
    else delete next[id];
    setScope({
      grants: next,
      diffProjects: scope.diffProjects.filter((p) => p !== id || role === 'work'),
    });
  }
  const roles = Object.values(scope.grants);
  return (
    <>
      <p>
        같은 Windows 계정에서 실행되는 다른 프로그램도 이 권한을 사용할 수 있습니다. 신뢰할 수 있는
        프로그램만 사용하는 PC에서 허용하세요.
      </p>
      <div className="agent-scopes">
        {projects.map(({ id, name }) => {
          const project = names.size === projects.length ? name : name + ' · ' + id;
          const role = scope.grants[id];
          return (
            <div key={id} className="agent-project">
              <label className="mg-toggle">
                <input
                  type="checkbox"
                  checked={!!role}
                  onChange={(e) => update(id, e.target.checked ? 'read' : '')}
                />
                {project}
              </label>
              {role && (
                <select
                  aria-label={project + ' 권한'}
                  value={role}
                  onChange={(e) => update(id, e.target.value as Grant)}
                >
                  {Object.entries(grants).map(([v, title]) => (
                    <option key={v} value={v}>
                      {title}
                    </option>
                  ))}
                </select>
              )}
              {role === 'work' && (
                <label className="mg-toggle agent-diff">
                  <input
                    type="checkbox"
                    aria-label={project + ' 변경 코드 공유'}
                    checked={scope.diffProjects.includes(id)}
                    onChange={(e) =>
                      setScope({
                        ...scope,
                        diffProjects: e.target.checked
                          ? [...scope.diffProjects, id]
                          : scope.diffProjects.filter((p) => p !== id),
                      })
                    }
                  />
                  격리 작업의 변경 코드도 공유
                </label>
              )}
            </div>
          );
        })}
      </div>
      <div className="agent-guide">
        <p>
          <strong>조회만</strong> 업무와 대화, 목표, 검증 결과, 보고서를 읽고 목표 초안을 만들 수
          있습니다. 초안은 저장되지 않습니다.
        </p>
        <p>
          <strong>조회·대화</strong> 댓글을 쓰고 기술이사와 대화하거나 지시 초안을 만들 수 있습니다.
        </p>
        <p>
          <strong>대화·업무 관리</strong> 업무 지시와 취소, 보고서 보완도 허용합니다.
        </p>
      </div>
      {roles.some((role) => role !== 'read') && (
        <p className="ai-warn">
          기술이사와 대화하거나 AI 업무를 실행하면 프로젝트에서 허용한 자료를 OpenAI에 보내며 계정
          사용량이 발생할 수 있습니다.
        </p>
      )}
      <p className="mg-text">
        자동 보완 허용, 업무 완료 및 완료 취소는 대표만 할 수 있습니다. 외부 AI는 원본 파일
        조회·반영, GitHub 푸시, 삭제, 설정 변경을 할 수 없습니다.
      </p>
    </>
  );
}

function describe(change: Change, data: Settings) {
  if (change === 'save')
    return {
      title: data.enabled ? '프로젝트 권한 관리' : '외부 AI에 프로젝트 연결',
      button: data.enabled ? '권한 저장' : '접근 허용',
    };
  if (change === 'disconnect')
    return {
      title: '외부 AI 연결 해제',
      button: '연결 해제',
      text: '모든 프로젝트의 연동 권한을 철회합니다. 진행 중인 업무와 기존 기록은 유지됩니다. Codex에 설치한 스킬과 MCP 서버는 별도로 제거할 수 있습니다.',
    };
  if (change === 'rotate')
    return {
      title: '접근 키 재발급',
      button: '재발급',
      text: '기존 키는 즉시 만료됩니다. 프로젝트 권한은 그대로 유지됩니다. 연결이 끊기면 외부 AI를 다시 시작하세요.',
    };
  const skill = change.endsWith('-skill');
  const remove = change.startsWith('remove');
  const state = skill ? data.skillState : data.mcpState;
  const button = remove ? '제거' : state === 'outdated' ? '업데이트' : skill ? '설치' : '등록';
  return {
    title: (skill ? 'Codex 스킬 ' : 'Codex MCP 서버 ') + button,
    button,
    text: skill
      ? remove
        ? '아래 경로의 OMDC 스킬을 제거합니다.'
        : '아래 경로에 OMDC 사용법과 명령어 안내를 설치합니다.'
      : remove
        ? 'Codex에서 OMDC가 등록한 omdc MCP 서버를 제거합니다.'
        : '아래 Codex 설정 파일에 OMDC의 로컬 MCP 서버를 등록합니다.',
    target: skill ? data.skillPath : data.mcpConfig,
  };
}

function GrantDialog({
  data,
  projects,
  change,
  busy,
  save,
  close,
}: {
  data: Settings;
  projects: Project[];
  change: Change;
  busy: boolean;
  save: (scope: Scope) => Promise<void>;
  close: () => void;
}) {
  const titleId = useId();
  const [error, setError] = useState('');
  const [scope, setScope] = useState<Scope>(() => ({
    grants: data.enabled
      ? Object.fromEntries(
          projects.filter((p) => data.grants[p.id]).map((p) => [p.id, data.grants[p.id]]),
        )
      : {},
    diffProjects: data.enabled
      ? projects
          .filter((p) => data.grants[p.id] === 'work' && data.diffProjects.includes(p.id))
          .map((p) => p.id)
      : [],
  }));
  const { title, button, text, target } = describe(change, data);
  const count = Object.keys(scope.grants).length;
  const destructive = change === 'disconnect' || change.startsWith('remove-');
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby={titleId}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <DialogTitle id={titleId}>{title}</DialogTitle>
      <DialogContent className="agent-dialog">
        <fieldset className="mg-form mg-fields" disabled={busy}>
          {change === 'save' ? (
            <ProjectScope projects={projects} scope={scope} setScope={setScope} />
          ) : (
            <>
              <p>{text}</p>
              {target && <code>{target}</code>}
              {change === 'install-mcp' && (
                <>
                  <p>명령줄에서 같은 서버를 등록할 때 사용하는 명령</p>
                  <code>{data.mcpCommand}</code>
                </>
              )}
              {change.includes('-') && (
                <p className="mg-text">
                  다른 스킬이나 서버 설정은 유지합니다. 변경 후 Codex를 다시 시작하세요.
                </p>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </fieldset>
      </DialogContent>
      <DialogActions className="mg-footer">
        {change === 'save' && (
          <span className="agent-count">
            {count
              ? count + '개 프로젝트'
              : data.enabled
                ? '모두 차단하려면 연결을 해제하세요.'
                : '프로젝트를 선택하세요.'}
          </span>
        )}
        <button type="button" className="outline" disabled={busy} onClick={close}>
          취소
        </button>
        <button
          type="button"
          className={destructive ? 'primary mg-delete' : 'primary'}
          disabled={busy || (change === 'save' && !count)}
          onClick={async () => {
            setError('');
            try {
              await save(scope);
            } catch (err) {
              setError(explain(err));
            }
          }}
        >
          {busy ? '처리 중…' : button}
        </button>
      </DialogActions>
    </Dialog>
  );
}

const toolStates = {
  installed: '설정됨',
  missing: '미설정',
  changed: '직접 확인 필요',
  unavailable: '사용 불가',
  outdated: '업데이트 가능',
};
function CodexTool({
  data,
  tool,
  open,
}: {
  data: Settings;
  tool: Integration;
  open: (change: Change) => void;
}) {
  const skill = tool === 'skill';
  const state = skill ? data.skillState : data.mcpState;
  const name = skill ? 'OMDC 스킬' : 'MCP 서버';
  const action: Change = state === 'installed' ? `remove-${tool}` : `install-${tool}`;
  const label = describe(action, data).button;
  return (
    <div className="agent-row">
      <div>
        <strong>{name}</strong>
        <span className={'agent-state ' + state}>{toolStates[state]}</span>
        <p>
          {skill
            ? 'Codex가 OMDC 사용법을 익히고 필요한 업무만 조회합니다.'
            : 'Codex의 도구 목록에 OMDC 업무 기능을 추가합니다.'}
        </p>
        {state === 'changed' && (
          <p className="ai-reason">
            같은 이름의 설정이 다릅니다. Codex에서 기존 항목을 확인하세요.
          </p>
        )}
        {state === 'unavailable' && (
          <p className="ai-reason">Codex 설치와 설정 폴더 접근 권한을 확인하세요.</p>
        )}
      </div>
      {state === 'outdated' && (
        <button
          type="button"
          className="plain"
          aria-label={name + ' 제거'}
          onClick={() => open(`remove-${tool}`)}
        >
          제거
        </button>
      )}
      {state !== 'changed' && state !== 'unavailable' && (
        <button
          type="button"
          className="outline"
          aria-label={name + ' ' + label}
          disabled={!data.cliReady && state !== 'installed'}
          onClick={() => open(action)}
        >
          {label}
        </button>
      )}
    </div>
  );
}

function Usage({ data }: { data: Settings }) {
  const { calls, bytes, errors } = data.usage;
  return (
    <details className="agent-usage">
      <summary>
        사용 기록 · {calls.toLocaleString()}회 호출 · 응답 {bytes.toLocaleString()} B · 오류{' '}
        {errors.toLocaleString()}건
      </summary>
      <p>최근 최대 500건의 호출을 집계합니다. 응답 크기는 AI 토큰 수나 실제 청구액과 다릅니다.</p>
      {data.logs.length ? (
        <table>
          <caption>최근 호출 {data.logs.length}건</caption>
          <thead>
            <tr>
              <th>일시</th>
              <th>도구</th>
              <th>요청</th>
              <th>결과</th>
              <th>응답 (B)</th>
            </tr>
          </thead>
          <tbody>
            {data.logs.map(({ at, client, op, status, bytes }, i) => (
              <tr key={i}>
                <td>
                  <time dateTime={at}>
                    {new Date(at).toLocaleString('ko-KR', {
                      month: 'numeric',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </time>
                </td>
                <td>{client.toUpperCase()}</td>
                <td>{op}</td>
                <td>{status === 'ok' ? '성공' : status === 'error' ? '오류' : status}</td>
                <td>{bytes.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>아직 외부 AI에서 요청한 업무가 없습니다.</p>
      )}
    </details>
  );
}

export default function AgentSettings({ demo }: { demo: boolean }) {
  const client = useQueryClient();
  const [dialog, setDialog] = useState<{ change: Change; data: Settings; projects: Project[] }>();
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const settings = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<Settings>(endpoint, { signal }),
    staleTime: 0,
    gcTime: 0,
    enabled: !demo,
  });
  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: ({ signal }) => api<Project[]>('/projects', { signal }),
    enabled: !demo && !!settings.data,
  });
  const data = settings.data;
  const busy = pending || settings.isFetching;
  const unsupported = settings.error && 'status' in settings.error && settings.error.status === 404;
  function reload() {
    setNotice('');
    setError('');
    void settings.refetch();
    void projects.refetch();
  }
  if (demo || unsupported)
    return (
      <section>
        <h2>외부 AI 연동</h2>
        <p className="mg-text">
          {demo
            ? '예시 모드에서는 외부 AI를 연결할 수 없습니다.'
            : '이 서버에서는 외부 AI를 연결할 수 없습니다.'}{' '}
          OMDC 데스크톱 앱을 일반 모드로 실행하세요.
        </p>
      </section>
    );
  if (!data || settings.error)
    return settings.error ? (
      <div role="alert" className="problem">
        {explain(settings.error)}
        <button type="button" className="link" onClick={reload}>
          다시 시도
        </button>
      </div>
    ) : (
      <p role="status">연결 상태를 확인하고 있습니다.</p>
    );
  const active = projects.data?.filter((p) => !p.archived) ?? [];
  const allowed = active.filter((p) => data.grants[p.id]);
  const open = (change: Change) => setDialog({ change, data, projects: active });
  async function run(change: Change | 'diagnose', current: Settings, scope?: Scope) {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setError('');
    setNotice('');
    try {
      const body = {
        version: current.version,
        action: change === 'disconnect' ? 'save' : change,
        ...(change === 'save'
          ? { enabled: true, ...scope }
          : change === 'disconnect'
            ? { enabled: false, grants: {}, diffProjects: [] }
            : {}),
      };
      await client.cancelQueries({ queryKey: key });
      const result = await api<Settings>(endpoint, {
        body,
        key: crypto.randomUUID(),
        timeoutMs: 30000,
      });
      client.setQueryData(key, result);
      setNotice(
        change === 'diagnose'
          ? result.diagnostic || '연결 상태를 다시 확인하세요.'
          : change === 'save'
            ? '프로젝트 권한을 저장했습니다.'
            : change === 'rotate'
              ? '접근 키를 재발급했습니다.'
              : change === 'disconnect'
                ? '외부 AI 연결을 해제했습니다.'
                : 'Codex 설정을 변경했습니다. Codex를 다시 시작하세요.',
      );
      setDialog(undefined);
    } finally {
      sending.current = false;
      setPending(false);
    }
  }
  return (
    <div className="agent-settings" aria-busy={busy}>
      <section>
        <div className="agent-row">
          <div>
            <h2>외부 AI 연동</h2>
            <p>이 PC의 Codex 등에서 허용한 프로젝트의 업무를 확인하고 지시합니다.</p>
          </div>
          <button type="button" className="plain" disabled={busy} onClick={reload}>
            <RefreshCw size={14} aria-hidden="true" />
            새로고침
          </button>
        </div>
        <div className="agent-row agent-access">
          <div>
            <strong>{data.enabled ? '외부 접근 허용 중' : '외부 접근 꺼짐'}</strong>
            {projects.error ? (
              <p role="alert">프로젝트를 불러오지 못했습니다. 새로고침하세요.</p>
            ) : !projects.data ? (
              <p>프로젝트 확인 중…</p>
            ) : !active.length ? (
              <p>대표실에 프로젝트를 먼저 추가하세요.</p>
            ) : !data.enabled ? (
              <p>프로젝트를 선택하면 조회 권한부터 시작합니다.</p>
            ) : !allowed.length ? (
              <p>현재 접근을 허용한 프로젝트가 없습니다.</p>
            ) : (
              <ul>
                {allowed.map((p) => (
                  <li key={p.id}>
                    <span>{p.name}</span> {grants[data.grants[p.id]]}
                    {data.diffProjects.includes(p.id) ? ' · 변경 코드 공유' : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            className={data.enabled ? 'outline' : 'primary'}
            disabled={
              busy || !!projects.error || !active.length || (!data.enabled && !data.cliReady)
            }
            onClick={() => open('save')}
          >
            {data.enabled ? '권한 관리' : '프로젝트 연결'}
          </button>
        </div>
        {notice && (
          <p role="status" className="ai-note">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="problem">
            {error}
          </p>
        )}
      </section>
      <fieldset disabled={busy}>
        <section>
          <h2>이 PC의 연결 도구</h2>
          <div className="agent-row">
            <div>
              <strong>OMDC CLI</strong>
              <span className={'agent-state ' + (data.cliReady ? 'installed' : 'changed')}>
                {data.cliReady ? '설치됨' : '파일 확인 필요'}
              </span>
              <p>
                {data.cliReady
                  ? '외부 AI가 OMDC에 직접 업무를 요청할 때 사용합니다.'
                  : '앱과 같은 버전의 ZIP 전체를 새 폴더에 풀고 다시 실행하세요.'}
              </p>
              {data.enabled && !data.credentialReady && (
                <p className="ai-reason">접근 키가 없습니다. 고급 설정에서 재발급하세요.</p>
              )}
            </div>
            <button
              type="button"
              className="outline"
              disabled={!data.cliReady || !data.enabled}
              onClick={() => void run('diagnose', data).catch((e) => setError(explain(e)))}
            >
              연결 확인
            </button>
          </div>
          <CodexTool data={data} tool="skill" open={open} />
          <CodexTool data={data} tool="mcp" open={open} />
        </section>
        <section>
          <Usage data={data} />
          <details>
            <summary>고급 설정 · 실행 경로와 접근 키</summary>
            <p>OMDC v{data.appVersion} · CLI 실행 파일</p>
            <CopyValue value={data.cliPath} label="CLI 경로" />
            {data.skillPath && (
              <>
                <p>Codex 스킬 설치 위치</p>
                <CopyValue value={data.skillPath} label="설치 위치" />
              </>
            )}
            {data.mcpCommand && (
              <>
                <p>MCP 서버 등록 명령</p>
                <CopyValue value={data.mcpCommand} label="등록 명령" />
              </>
            )}
            {data.enabled && (
              <button type="button" className="outline" onClick={() => open('rotate')}>
                접근 키 재발급
              </button>
            )}
          </details>
          {data.enabled && (
            <button
              type="button"
              className="plain agent-disconnect"
              onClick={() => open('disconnect')}
            >
              외부 AI 연결 해제
            </button>
          )}
        </section>
      </fieldset>
      {dialog && (
        <GrantDialog
          {...dialog}
          busy={pending}
          close={() => setDialog(undefined)}
          save={(scope) => run(dialog.change, dialog.data, scope)}
        />
      )}
    </div>
  );
}
