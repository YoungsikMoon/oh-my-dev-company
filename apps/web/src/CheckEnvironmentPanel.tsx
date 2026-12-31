import { useQuery } from '@tanstack/react-query';
import type {
  CheckEnvironment,
  CheckState,
  VitestGrant,
} from '../../../packages/contracts/checkEnvironment.ts';
import { api } from './api';
import { t } from './i18n.ts';

const status = {
  available: 'tools.checkAvailable',
  permission: 'tools.checkPermission',
  missing: 'tools.checkMissing',
  unsupported: 'tools.checkUnsupported',
} as const satisfies Record<CheckState, string>;

export function CheckEnvironmentPanel({
  projectId,
  version,
  localChecks,
  fullVitest,
  onChange,
}: {
  projectId: string;
  version?: number;
  localChecks?: boolean;
  fullVitest?: VitestGrant;
  onChange?: (grant?: VitestGrant) => void;
}) {
  const probe = useQuery({
    queryKey: ['check-environment', projectId, version],
    enabled: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      api<CheckEnvironment>('/projects/' + projectId + '/check-environment', {
        body: {},
        key: crypto.randomUUID(),
        signal,
      }),
  });
  const data = probe.data;
  return (
    <div className="mg-text">
      <button
        className="outline"
        type="button"
        onClick={() => void probe.refetch()}
        disabled={probe.isFetching}
      >
        {probe.isFetching ? t('tools.checkInspecting') : t('tools.checkInspect')}
      </button>
      {fullVitest && onChange && (
        <p>
          {t('tools.checkSelected', { path: fullVitest.pkg })}{' '}
          <button className="link" type="button" onClick={() => onChange()}>
            {t('tools.checkRevoke')}
          </button>
        </p>
      )}
      {probe.isError && <p role="alert">{t('tools.checkUnavailable')}</p>}
      {data && !probe.isError && !probe.isFetching && (
        <div aria-live="polite">
          <p>{t('tools.checkPreview')}</p>
          <p>
            Node.js {data.runtimes.node} · Python/pytest{' '}
            {t(data.runtimes.python ? 'tools.checkFound' : 'tools.checkMissing')} · Rust GNU{' '}
            {t(data.runtimes.rust ? 'tools.checkFound' : 'tools.checkMissing')}
          </p>
          {(!data.git || data.partial || !data.packages.length) && (
            <p className="ai-warn">{t('tools.checkPartial')}</p>
          )}
          {data.packages.map((group) => (
            <details key={group.path} open={data.packages.length <= 3}>
              <summary>
                <bdi>{group.path}</bdi> · {group.tools.join(' · ')}
              </summary>
              <ul>
                {group.checks.map(({ name, state }) => (
                  <li key={name}>
                    {name} · {t(status[state])}
                  </li>
                ))}
              </ul>
              {onChange && group.fullVitest && (
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={group.fullVitest.stamp === fullVitest?.stamp}
                    disabled={!localChecks}
                    onChange={(event) =>
                      onChange(event.target.checked ? group.fullVitest : undefined)
                    }
                  />
                  {t('tools.checkAllowPackage', { path: group.path })}
                </label>
              )}
            </details>
          ))}
          {onChange && <p>{t('tools.checkGrantHelp')}</p>}
        </div>
      )}
    </div>
  );
}
