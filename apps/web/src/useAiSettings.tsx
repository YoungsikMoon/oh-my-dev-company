import { productName } from '../../../packages/contracts/product.ts';
import { useRef, useState } from 'react';
import { Save, FileText } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AiGlobalSettings,
  AiSettingsData,
  ToolChange,
} from '../../../packages/contracts/ai.ts';
import { newManualGrants } from './skillOffer';
import { api, explain, type Pending } from './api';
type AccountAction = 'login' | 'logout';
type Action = 'discover' | 'connect' | 'save' | AccountAction;
const running = {
  discover: '도구 검색 및 스킬 사용 가능 여부 진단 중',
  connect: 'Codex 연결 확인 중',
  login: '브라우저에서 ChatGPT 로그인을 마쳐 주세요.',
  logout: '대표실에서 로그아웃 중',
  save: '저장 중',
};

function discoveryNotice(result: AiGlobalSettings, global: boolean) {
  if (!global) return '프로젝트 지침과 도구를 검색하고 스킬을 진단했습니다.';
  const allowed = new Set(result.system.allow);
  const changes = result.inventory?.changes ?? [];
  const retained = changes.filter(
    (entry) => entry.status === 'retained' && entry.afterId && allowed.has(entry.afterId),
  ).length;
  const pending = changes.filter(
    (entry) => entry.status !== 'retained' && allowed.has(entry.before.id),
  ).length;
  return [
    'PC 검색 및 스킬 진단 완료',
    retained && '스킬 ' + retained + '개 허용 유지',
    pending && pending + '개 확인 필요',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function useAiSettings<T extends AiGlobalSettings>(
  path: string,
  projectId: string | null,
  active: boolean,
  locked: boolean,
  saveBody: (value: T) => Record<string, unknown>,
  drafts?: Map<string, T>,
) {
  const global = projectId === null;
  const queryKey = ['ai', projectId];
  const client = useQueryClient();
  const query = useQuery({
    queryKey,
    enabled: active,
    queryFn: ({ signal }) => api<T>(path, { signal }),
    staleTime: 0,
  });
  const [draft, update] = useState<T | null>(() =>
    projectId ? (drafts?.get(projectId) ?? null) : null,
  );
  function setDraft(next: T | null) {
    if (projectId && drafts) {
      if (next) drafts.set(projectId, next);
      else drafts.delete(projectId);
    }
    update(next);
  }
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const previous = useRef<Pending | null>(null);
  const submitting = useRef(false);
  const data = draft ?? query.data;
  const loading = query.error ? (
    <div className="problem" role="alert">
      {explain(query.error)}
      <button type="button" className="link" onClick={() => void query.refetch()}>
        다시 시도
      </button>
    </div>
  ) : (
    <p role="status" className="wait">
      저장된 AI 설정을 불러오고 있습니다.
    </p>
  );
  const busy = !!pending || query.isFetching;
  const stale = !!data && data.version !== query.data?.version;
  const dirty = !!draft;
  function edit(next: T) {
    setDraft(next);
    setError('');
    setNotice('');
  }
  async function run(action: Action, tool?: ToolChange, signal?: AbortSignal) {
    const identity = action === 'login' || action === 'logout';
    if (identity && (!global || !signal || signal.aborted)) return false;
    if (tool && (!global || dirty || action !== 'save')) return false;
    if (submitting.current || busy || !data || stale || locked || (dirty && action !== 'save'))
      return false;
    const target =
      tool && 'verify' in tool ? path + '/mcp' : action === 'save' ? path : path + '/' + action;
    const body: Record<string, unknown> = tool
      ? { version: data.version, ...tool }
      : action === 'save'
        ? saveBody(data)
        : { version: data.version };
    if (!tool && action === 'save' && query.data) {
      const selection = (value: AiGlobalSettings) =>
        global ? value.system.allow : (value as AiSettingsData).project.allow;
      const manual = newManualGrants(data, selection(query.data), selection(data));
      if (manual.length) body.manual = manual;
    }
    const prior = previous.current;
    const key =
      prior?.path === target && JSON.stringify(prior.body) === JSON.stringify(body)
        ? prior.key
        : crypto.randomUUID();
    previous.current = { key, path: target, body };
    submitting.current = true;
    setPending(action);
    setError('');
    setNotice('');
    try {
      const result = await api<T>(target, {
        body,
        key,
        signal,
        timeoutMs: action === 'login' ? 345000 : 45000,
      });
      previous.current = null;
      await client.cancelQueries({ queryKey });
      client.setQueryData<T>(queryKey, (latest) =>
        latest && latest.version > result.version ? latest : result,
      );
      if (global)
        void client.invalidateQueries({
          predicate: ({ queryKey: [kind, id] }) => kind === 'ai' && id != null,
        });
      // A user may have left the project and started a newer draft during the request.
      if (!projectId || !drafts || drafts.get(projectId) === draft) setDraft(null);
      setNotice(
        tool
          ? 'verify' in tool
            ? result.inventory?.items.find((item) => item.id === tool.verify)?.tools?.length
              ? '서버를 확인했습니다. 사용할 서버와 도구를 선택하고 저장하세요.'
              : '연결은 성공했지만 지원하는 읽기 전용 도구를 찾지 못했습니다.'
            : 'remove' in tool
              ? '앱에서 삭제했습니다. 원본 파일은 그대로입니다.'
              : tool.add.kind === 'skill'
                ? '스킬을 추가했습니다. 사용 가능 여부와 필요한 도구를 확인하세요.'
                : tool.add.kind === 'mcp'
                  ? '서버를 등록했습니다. HTTP 방식은 주소 확인 후 연결할 수 있습니다.'
                  : '플러그인을 추가했습니다. 스킬과 MCP 서버에서 개별 기능을 확인하세요.'
          : action === 'save'
            ? global
              ? '전역 설정을 저장했습니다.'
              : '프로젝트 AI 설정을 저장했습니다.'
            : action === 'discover'
              ? discoveryNotice(result, global)
              : action === 'logout'
                ? '이 앱에서 로그아웃했습니다.'
                : result.connection?.ready
                  ? 'Codex 연결을 확인했습니다.'
                  : '연결 확인 결과를 검토하세요.',
      );
      return true;
    } catch (err) {
      if (identity) {
        void client.invalidateQueries({ queryKey: ['ai'] });
        previous.current = null;
      }
      setError(signal?.aborted ? '로그인 요청을 취소했습니다.' : explain(err));
      return false;
    } finally {
      submitting.current = false;
      setPending(null);
    }
  }
  async function reload() {
    if (dirty && !window.confirm('저장하지 않은 변경 사항을 버리고 최신 설정을 불러올까요?'))
      return;
    const result = await query.refetch();
    if (result.error) return setError(explain(result.error));
    previous.current = null;
    setDraft(null);
    setError('');
    setNotice('저장된 설정을 다시 불러왔습니다.');
  }
  function footer(beforeSave?: () => string) {
    if (!data) return null;
    return (
      <div className="ai-footer">
        {(stale || error || query.error) && (
          <div className="problem" role="alert">
            {stale
              ? '편집 중 설정이 변경되었습니다. 필요한 내용을 복사한 뒤 다시 불러오세요.'
              : error || explain(query.error)}
            <button className="link" type="button" disabled={busy} onClick={() => void reload()}>
              최신 설정 불러오기
            </button>
          </div>
        )}
        <div className="mg-line">
          <span role="status">
            {pending
              ? running[pending]
              : notice ||
                (dirty
                  ? '저장하지 않은 변경 사항이 있습니다.'
                  : global
                    ? '모든 프로젝트에 적용됩니다.'
                    : '현재 프로젝트와 소속 직원에게 적용됩니다.')}
          </span>
          {dirty || busy ? (
            <div className="ai-row">
              {dirty && (
                <button
                  className="plain"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setDraft(null);
                    setError('');
                    setNotice('변경 사항을 되돌렸습니다.');
                  }}
                >
                  되돌리기
                </button>
              )}
              <button
                type="button"
                className="primary"
                disabled={busy || stale || locked || !dirty}
                onClick={() => {
                  const fault = beforeSave?.();
                  if (fault) setError(fault);
                  else void run('save');
                }}
              >
                <Save size={15} /> {global ? '전역 설정 저장' : '프로젝트 AI 설정 저장'}
              </button>
            </div>
          ) : (
            notice && (
              <button type="button" className="link" onClick={() => setNotice('')}>
                닫기
              </button>
            )
          )}
        </div>
      </div>
    );
  }
  return {
    data,
    loading,
    busy,
    pending,
    dirty,
    stale,
    edit,
    run,
    account: (action: AccountAction, signal: AbortSignal) => run(action, undefined, signal),
    reload,
    footer,
    feedback: !!(notice || error || query.error),
    error,
    clearError: () => setError(''),
  };
}

export function WorkRules({
  global = false,
  value,
  change,
}: {
  global?: boolean;
  value: string;
  change: (value: string) => void;
}) {
  const noteId = global ? 'global-rules-note' : 'project-rules-note';
  return (
    <section>
      <h2>
        <FileText size={17} /> {global ? '공통 업무 규칙' : '프로젝트별 업무 규칙'}
      </h2>
      <p id={noteId} className="mg-text">
        {global
          ? '모든 프로젝트의 AI 직원에게 업무를 맡길 때마다 전달합니다.'
          : '이 프로젝트의 AI 직원에게 전사 공통 규칙과 함께 전달합니다.'}{' '}
        {productName}에만 저장하며 AGENTS.md 파일은 수정하지 않습니다.
      </p>
      <label>
        {global ? '공통 원칙과 보고 형식' : '이 프로젝트에서 지킬 사항'}
        <textarea
          aria-describedby={noteId}
          placeholder={
            global
              ? '예) 한국어로 결론부터 보고하고, 검증한 내용과 확인하지 못한 내용을 구분하세요.'
              : '예) 기존 코드의 작성 방식을 따르고, 변경한 기능의 테스트 결과를 보고하세요.'
          }
          rows={global ? 10 : 3}
          maxLength={2000}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
        <small>{value.length} / 2,000자</small>
      </label>
    </section>
  );
}
