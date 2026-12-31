import { t as tr } from './i18n.ts';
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
        {tr('delivery.couldntLoadGithubSettings')}{' '}
        <button className="link" onClick={() => void query.refetch()}>
          {tr('delivery.refresh')}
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
            {data.enabled ? tr('delivery.manageConnection') : tr('delivery.connectionSettings')}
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
              {tr('delivery.lastCheckedAs')}
              {c.login} · {c.remote} · {c.workflowName} ·{' '}
              {c.pullRequest
                ? tr('delivery.viaPr')
                : c.protected
                  ? tr('delivery.protectedBranchPrRequired')
                  : tr('delivery.ownerApprovalRequired')}{' '}
              · {deployment(c.deployment)}{' '}
              {c.databaseChange && ' · ' + tr('delivery.databaseImpact')}
            </small>
          </div>
        ))
      ) : (
        <p className="mg-text">{tr('delivery.connectGithubToApprovePushesAndCheckCi')}</p>
      )}
      {draft && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(true);
          }}
        >
          <p>{tr('delivery.checkTheLocalGithubCliAccountAndGit')}</p>
          <small>
            {draft[0]?.pullRequest ? tr('delivery.prGuide') : tr('delivery.multiGuide')}
          </small>
          {draft.map((t, i) => (
            <fieldset disabled={pending} key={i}>
              <legend>
                {tr('delivery.deliveryOrder')} {i + 1}
              </legend>
              {draft.length === 1 && (
                <label>
                  {tr('delivery.prPolicy')}
                  <select
                    value={t.pullRequest ? 'pr' : 'direct'}
                    onChange={(e) => change(i, { pullRequest: e.target.value === 'pr' })}
                  >
                    <option value="direct">{tr('delivery.directPush')}</option>
                    <option value="pr">{tr('delivery.viaPr')}</option>
                  </select>
                </label>
              )}
              <label>
                {tr('delivery.remoteName')}
                <input
                  value={t.remote}
                  required
                  onChange={(e) => change(i, { remote: e.target.value.trim() })}
                />
              </label>
              <label>
                {tr('delivery.targetBranch')}
                <input
                  value={t.branch}
                  required
                  placeholder={tr('delivery.existingBranchName')}
                  onChange={(e) => change(i, { branch: e.target.value.trim() })}
                />
              </label>
              <label>
                {tr('delivery.actionsWorkflow')}
                <input
                  value={t.workflow}
                  required
                  placeholder={tr('delivery.eGCiYml')}
                  onChange={(e) => change(i, { workflow: e.target.value.trim() })}
                />
              </label>
              <label>
                {tr('delivery.requiredJobs')}
                <input
                  value={t.checks}
                  placeholder={tr('delivery.eGTestBuild')}
                  onChange={(e) => change(i, { checks: e.target.value })}
                />
              </label>
              <label>
                {tr('delivery.deployOnPush')}
                <select
                  value={t.deployment}
                  onChange={(e) => change(i, { deployment: e.target.value as Draft['deployment'] })}
                >
                  <option value="unknown">{tr('delivery.reviewNeeded')}</option>
                  <option value="test">{tr('delivery.deployTest')}</option>
                  <option value="production">{tr('delivery.deployProduction')}</option>
                  <option value="automatic">{tr('delivery.automaticDeployment')}</option>
                  <option value="none">{tr('delivery.noDeploymentConfirmed')}</option>
                </select>
              </label>
              <label className="gh-risk">
                <input
                  type="checkbox"
                  checked={!!t.databaseChange}
                  onChange={(e) => change(i, { databaseChange: e.target.checked })}
                />
                {tr('delivery.databaseImpact')}
              </label>
              <label>
                {tr('delivery.usdPerRunnerMinuteOptional')}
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
                  {tr('delivery.up')}
                </button>
              )}
              {draft.length > 1 && (
                <button
                  type="button"
                  className="link"
                  onClick={() => set(draft.filter((_, n) => i !== n))}
                >
                  <Trash2 size={14} />
                  {tr('delivery.removeTarget')}
                </button>
              )}
            </fieldset>
          ))}
          <small>
            {tr('delivery.theRepositoryAdminSpecifiesDeploymentBehaviorCheckWorkflows')}
          </small>
          {error && <p role="alert">{error}</p>}
          <div className="rd-actions">
            {draft.length < 4 && !draft[0]?.pullRequest && (
              <button
                type="button"
                className="link"
                disabled={pending}
                onClick={() => set([...draft, initial()])}
              >
                {tr('delivery.addTarget')}
              </button>
            )}
            {data.enabled && (
              <button
                type="button"
                className="link"
                disabled={pending}
                onClick={() => void save(false)}
              >
                {tr('delivery.disconnect')}
              </button>
            )}
            <button
              className="outline"
              type="button"
              disabled={pending}
              onClick={() => set(undefined)}
            >
              {tr('tasks.cancel')}
            </button>
            <button className="primary" disabled={pending}>
              {pending ? tr('delivery.checkingConnection') : tr('delivery.verifyAndSave')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
export function deployment(status: Target['deployment']) {
  if (status === 'test') return tr('delivery.deployTest');
  if (status === 'production') return tr('delivery.deployProduction');
  return status === 'none'
    ? tr('delivery.markedAsNoDeployment')
    : status === 'automatic'
      ? tr('delivery.automaticDeployment')
      : tr('delivery.deploymentUnknown');
}
