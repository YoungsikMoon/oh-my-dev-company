import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { GitBranch, ArrowUp, Trash2 } from 'lucide-react';
import { api, client, explain } from './api';
import type { Target, TargetReview } from './GitHubRun';
import './github.css';

type Connection = {
  version: number;
  enabled: boolean;
  targets: Target[];
  connections: TargetReview[];
  demo?: boolean;
};
type Draft = Omit<Target, 'checks'> & { checks: string };
const initial = (): Draft => ({
  remote: 'origin',
  branch: '',
  workflow: '',
  checks: '',
  deployment: 'unknown',
});

export function GitHubSettings({ id }: { id: string }) {
  const path = '/projects/' + encodeURIComponent(id) + '/github';
  const key = ['github-settings', id];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<Connection>(path, { signal }),
  });
  const [draft, set] = useState<Draft[]>();
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState('');
  const data = query.data;
  if (query.isError)
    return (
      <p role="alert">
        GitHub 설정을 가져오지 못했습니다.{' '}
        <button className="link" onClick={() => void query.refetch()}>
          다시 조회
        </button>
      </p>
    );
  if (!data || data.demo) return null;
  function edit() {
    if (!data) return;
    setError('');
    setVersion(data.version);
    set(
      data.targets.length
        ? data.targets.map((t) => ({ ...t, checks: t.checks.join(', ') }))
        : [initial()],
    );
  }
  function change(index: number, value: Partial<Draft>) {
    set((old) => old?.map((x, i) => (index === i ? { ...x, ...value } : x)));
  }
  async function save(enabled: boolean) {
    if (saving.current || !draft) return;
    saving.current = true;
    setError('');
    setPending(true);
    const targets = enabled
      ? draft.map((t) => ({
          ...t,
          checks: t.checks
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }))
      : [];
    try {
      const saved = await api<Connection>(path, {
        body: { version, enabled, targets },
        key: crypto.randomUUID(),
        timeoutMs: 360000,
      });
      client.setQueryData(key, saved);
      void client.invalidateQueries({ queryKey: ['github-run'] });
      set(undefined);
    } catch (e) {
      setError(explain(e));
      void query.refetch();
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  return (
    <section className="gh-panel">
      <div className="mg-line">
        <h2>
          <GitBranch size={18} />
          GitHub · Actions
        </h2>
        {!draft && (
          <button className="outline" onClick={edit}>
            {data.enabled ? '연결 관리' : '연결 설정'}
          </button>
        )}
      </div>
      {data.enabled ? (
        data.connections.map((c, i) => (
          <div className="gh-target" key={i}>
            <b>
              {i + 1}. {c.repo} / {c.branch}
            </b>
            <small>
              연결 확인 당시 @{c.login} · {c.remote} · {c.workflowName} ·{' '}
              {c.protected ? '보호 브랜치 · PR 필요' : '대표 승인 후 반영'} ·{' '}
              {deployment(c.deployment)}
            </small>
          </div>
        ))
      ) : (
        <p className="mg-text">
          연결 안 됨 · 연결하면 최종 보고에서 푸시를 승인하고 CI 결과를 확인할 수 있습니다.
        </p>
      )}
      {draft && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(true);
          }}
        >
          <p>
            이 PC의 GitHub CLI 로그인과 프로젝트의 Git 원격을 확인합니다. 원본 반영과 푸시는
            업무별로 승인합니다. 앞선 대상의 검사가 통과하면 다음 대상에 반영합니다.
          </p>
          {draft.map((t, i) => (
            <fieldset disabled={pending} key={i}>
              <legend>반영 순서 {i + 1}</legend>
              <label>
                원격 이름
                <input
                  value={t.remote}
                  required
                  onChange={(e) => change(i, { remote: e.target.value.trim() })}
                />
              </label>
              <label>
                대상 브랜치
                <input
                  value={t.branch}
                  required
                  placeholder="기존 브랜치 이름"
                  onChange={(e) => change(i, { branch: e.target.value.trim() })}
                />
              </label>
              <label>
                Actions 파일
                <input
                  value={t.workflow}
                  required
                  placeholder="예) ci.yml"
                  onChange={(e) => change(i, { workflow: e.target.value.trim() })}
                />
              </label>
              <label>
                필수 작업 이름
                <input
                  value={t.checks}
                  placeholder="예) test, build"
                  onChange={(e) => change(i, { checks: e.target.value })}
                />
              </label>
              <label>
                푸시 시 배포
                <select
                  value={t.deployment}
                  onChange={(e) => change(i, { deployment: e.target.value as Draft['deployment'] })}
                >
                  <option value="unknown">확인 필요</option>
                  <option value="automatic">자동 배포 연결</option>
                  <option value="none">배포 없음 확인</option>
                </select>
              </label>
              <label>
                러너 분당 USD · 선택
                <input
                  type="number"
                  step="any"
                  min="0"
                  max="1000"
                  value={t.rate ?? ''}
                  onChange={(e) =>
                    change(i, { rate: e.target.value === '' ? undefined : Number(e.target.value) })
                  }
                />
              </label>
              {i > 0 && (
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    const copy = [...draft];
                    [copy[i], copy[i - 1]] = [copy[i - 1], copy[i]];
                    set(copy);
                  }}
                >
                  <ArrowUp size={14} />
                  위로
                </button>
              )}
              {draft.length > 1 && (
                <button
                  type="button"
                  className="link"
                  onClick={() => set(draft.filter((_, n) => i !== n))}
                >
                  <Trash2 size={14} />
                  대상 제외
                </button>
              )}
            </fieldset>
          ))}
          <small>
            배포 연동 여부는 저장소 관리자가 확인한 값입니다. 워크플로와 외부 배포 서비스를
            확인하세요. 필수 작업을 비우면 워크플로 전체 결과를 확인합니다.
          </small>
          {error && <p role="alert">{error}</p>}
          <div className="rd-actions">
            {draft.length < 4 && (
              <button
                type="button"
                className="link"
                disabled={pending}
                onClick={() => set([...draft, initial()])}
              >
                + 대상 추가
              </button>
            )}
            {data.enabled && (
              <button
                type="button"
                className="link"
                disabled={pending}
                onClick={() => void save(false)}
              >
                연결 해제
              </button>
            )}
            <button
              className="outline"
              type="button"
              disabled={pending}
              onClick={() => set(undefined)}
            >
              취소
            </button>
            <button className="primary" disabled={pending}>
              {pending ? '연결 확인 중…' : '연결 확인 후 저장'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
export function deployment(status: Target['deployment']) {
  return status === 'none'
    ? '배포 없음으로 설정'
    : status === 'automatic'
      ? '자동 배포 연결'
      : '배포 여부 미확인';
}
