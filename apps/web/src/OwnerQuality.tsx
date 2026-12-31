import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Project } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import { t as tr, locale } from './i18n';
import { boardPath, projectDomains } from './domainView';
import { qualityStats, type QualityFilter, type QualityRound } from './qualityModel';

const format = (n?: number) => n?.toLocaleString(locale()) ?? '—';
const ratio = (n: number, total: number) =>
  total ? Math.round((100 * n) / total) + '% (' + n + '/' + total + ')' : '—';
const duration = (n?: number) =>
  n === undefined ? '—' : format(Math.round(n / 100) / 10) + tr('desk.qualitySeconds');
function reason(row: QualityRound) {
  if (row.status === 'cancelled') return tr('desk.qualityStop');
  if (row.failed || row.review === 'failed') return tr('desk.qualityIssue');
  if (row.status === 'failed') return tr('desk.qualityProblem');
  if (row.status === 'reconciling') return tr('desk.qualityHold');
  if (row.status !== 'succeeded') return tr('desk.qualityActive');
  if (row.remote && row.remote !== 'succeeded') return tr('desk.qualityRemote');
  if (row.pending || row.unverified) return tr('desk.qualityPartial');
  if (!row.review || row.review === 'skipped') return tr('desk.qualityMissing');
  return tr('desk.qualityReady');
}
type Props = { project?: string; projects: Project[]; openRound: (r: QualityRound) => void };
export function OwnerQuality({ project, projects, openRound }: Props) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<QualityFilter>({});
  const query = useQuery({
    queryKey: ['owner', 'quality', project],
    enabled: open,
    gcTime: 0,
    queryFn: ({ signal }) =>
      api<QualityRound[]>(
        '/owner/quality' + (project ? '?projectId=' + encodeURIComponent(project) : ''),
        { signal },
      ),
  });
  const current = projects.find((p) => p.id === project);
  const stats = qualityStats(query.data ?? [], filter);
  const facts = [
    [tr('desk.qualityTasks'), stats.completed + ' / ' + stats.assigned],
    [tr('desk.qualityRounds'), format(stats.rows.length)],
    [tr('desk.qualityChecks'), ratio(stats.passed, stats.passed + stats.failed)],
    [tr('desk.qualityFirst'), ratio(stats.accepted, stats.first)],
    [tr('desk.qualityReturned'), stats.rejected + ' / ' + stats.rework],
    [tr('desk.qualityTime'), duration(stats.wait) + ' / ' + duration(stats.elapsed)],
    [tr('desk.qualityCi'), stats.ciPassed + ' / ' + stats.ciFailed],
    [tr('desk.qualityUnverified'), format(stats.unverified)],
    [tr('desk.qualityCalls'), format(stats.calls)],
    [tr('desk.qualityTokens'), format(stats.tokens)],
  ];
  return (
    <details className="owner-quality" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{tr('desk.qualityTitle')}</summary>
      {open && (
        <>
          <div className="owner-filters">
            {current && (
              <>
                <select
                  aria-label={tr('desk.qualityScope')}
                  value={filter.domain ?? ''}
                  onChange={(e) => setFilter({ domain: e.target.value })}
                >
                  <option value="">
                    {tr('desk.qualityScope')} · {tr('desk.qualityAll')}
                  </option>
                  {projectDomains(current)
                    .filter((d) => !d.archived)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </select>
                <select
                  aria-label={tr('desk.qualityBoard')}
                  value={filter.board ?? ''}
                  onChange={(e) => setFilter({ domain: filter.domain, board: e.target.value })}
                >
                  <option value="">
                    {tr('desk.qualityBoard')} · {tr('desk.qualityAll')}
                  </option>
                  {current.boards
                    .filter(
                      (b) =>
                        b.active && !b.archived && (!filter.domain || b.domainId === filter.domain),
                    )
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                </select>
              </>
            )}
            <select
              aria-label={tr('desk.qualityPerson')}
              value={filter.person ?? ''}
              onChange={(e) => setFilter({ ...filter, person: e.target.value })}
            >
              <option value="">{tr('desk.qualityOrg')}</option>
              {[...stats.people].map(([k, p]) => (
                <option key={k} value={k}>
                  {!project && (projects.find((x) => x.id === p.project)?.name ?? '—') + ' / '}
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="plain"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {tr('desk.refreshDashboard')}
            </button>
          </div>
          <p>{tr('desk.qualityBound')}</p>
          {query.isError ? (
            <p role="alert">{explain(query.error)}</p>
          ) : (
            query.data && (
              <>
                {!filter.person && (
                  <p>
                    {tr('desk.qualityExcluded')} · {tr('desk.qualitySim')} {stats.simulation} ·{' '}
                    {tr('desk.qualityExternal')} {stats.external}
                  </p>
                )}
                {!stats.rows.length ? (
                  <p role="status">{tr('desk.qualityEmpty')}</p>
                ) : (
                  <>
                    <dl>
                      {facts.map(([title, n]) => (
                        <div key={title}>
                          <dt>{title}</dt>
                          <dd>{n}</dd>
                        </div>
                      ))}
                    </dl>
                    <p>{tr('desk.qualityNote')}</p>
                    {!!stats.models.size && (
                      <table>
                        <thead>
                          <tr>
                            <th>{tr('desk.qualityModel')}</th>
                            <th>{tr('desk.qualityCoverage')}</th>
                            <th>{tr('desk.qualityTokens')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...stats.models].map(([model, m]) => (
                            <tr key={model}>
                              <th scope="row">{model || tr('desk.qualityOther')}</th>
                              <td>
                                {m.known} / {m.calls}
                              </td>
                              <td>{format(m.tokens)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    <details>
                      <summary>
                        {tr('desk.qualityRounds')} · {stats.rows.length}
                      </summary>
                      <ul className="owner-list">
                        {stats.rows.map((r) => (
                          <li key={r.post + '-' + r.round}>
                            <button type="button" onClick={() => openRound(r)}>
                              <span>
                                {boardPath(
                                  projects.find((p) => p.id === r.project),
                                  r.board,
                                )}{' '}
                                · #{r.number} · {tr('desk.qualityRun')} {r.round}
                              </span>
                              <strong>
                                {reason(r)}
                                {r.remote ? ' · CI ' + r.ciPassed + ' / ' + r.ciFailed : ''}
                              </strong>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </>
                )}
              </>
            )
          )}
        </>
      )}
    </details>
  );
}
