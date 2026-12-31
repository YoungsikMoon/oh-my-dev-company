import { counter, t as tr, locale } from './i18n.ts';
import { readableText } from './readableText';
import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, ChevronLeft, RefreshCw } from 'lucide-react';
import {
  ownerSections,
  type OwnerPage,
  type OwnerSection,
} from '../../../packages/contracts/owner.ts';
import type { Project } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import { boardPath } from './domainView';
import type { View } from './Navigation';
import { ownerActions, ownerLabels, ownerProjectTarget, usageLabel } from './ownerModel';
import './ownerDashboard.css';
import './ownerQuality.css';
import { OwnerQuality } from './OwnerQuality';

const size = 12;
type Props = { view: View; projects: Project[]; go: (view: View, replace?: boolean) => void };
const formatTime = (date: string) => {
  const value = new Date(date);
  return isNaN(value.getTime())
    ? tr('desk.timeUnknown')
    : value.toLocaleString(locale(), {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
};

export default function OwnerDashboard({ view, go, projects }: Props) {
  const owner = view.owner ?? 'overview';
  const page = view.page ?? 1;
  const project = view.project;
  const controls = useRef<HTMLDivElement>(null);
  const params = new URLSearchParams({
    section: owner,
    limit: String(size),
    offset: String((page - 1) * size),
  });
  if (project) params.set('projectId', project);
  const query = useQuery({
    queryKey: ['owner', params.toString()],
    queryFn: ({ signal }) => api<OwnerPage>('/owner?' + params, { signal }),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 60_000,
  });
  const data = query.data;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / size));
  useEffect(() => {
    if (data && !query.isError && !query.isFetching && page > pages)
      go({ owner, project, page: pages }, true);
  }, [data, owner, project, query.isError, query.isFetching, page, pages]);
  function select(section: OwnerSection) {
    go({ owner: section, project: section === 'projects' ? undefined : project });
  }
  function move(page: number) {
    go({ owner, project, page });
    controls.current?.scrollIntoView({ block: 'start' });
  }
  return (
    <section className="owner-desk" aria-label={tr('desk.dashboard2')}>
      <div ref={controls} className="owner-head">
        <h1>{tr('desk.dashboard')}</h1>
        {owner !== 'projects' && (
          <select
            aria-label={tr('desk.dashboardProject')}
            value={project ?? ''}
            onChange={(event) => go({ owner, project: event.target.value || undefined })}
          >
            <option value="">{tr('desk.allProjects')}</option>
            {projects
              .filter((p) => !p.archived)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        )}
        <button
          type="button"
          className="plain"
          aria-label={tr('desk.refreshDashboard')}
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      <div className="owner-filters" role="group" aria-label={tr('desk.dashboardFilters')}>
        {ownerSections.map((section) => (
          <button
            type="button"
            key={section}
            aria-pressed={section === owner}
            onClick={() => select(section)}
          >
            <span>{ownerLabels[section]}</span>
            <b>
              {section === 'projects' && project
                ? projects.filter((p) => !p.archived).length
                : (data?.counts[section] ?? '–')}
            </b>
          </button>
        ))}
      </div>
      {owner === 'overview' && (
        <OwnerQuality
          key={project ?? ''}
          project={project}
          projects={projects}
          openRound={(r) =>
            go({
              project: r.project,
              board: r.board,
              post: r.post,
              roundRun: r.runId,
              tab: 'report',
            })
          }
        />
      )}
      <p className="owner-rule">
        {owner === 'projects'
          ? tr('desk.projectsWithTheMostDecisionsAppearFirst')
          : tr('desk.decisionsIncludeReviewsDelaysRemoteErrorsAndStopped')}
      </p>
      {query.isError ? (
        <p className="problem" role="alert">
          {explain(query.error)}{' '}
          <button type="button" className="link" onClick={() => void query.refetch()}>
            {tr('delivery.refresh')}
          </button>
        </p>
      ) : !data ? (
        <p role="status">{tr('desk.checkingLatestTasks')}</p>
      ) : (
        <>
          <div className="owner-caption">
            <strong>
              {owner === 'overview' ? tr('desk.reviewFirst') : ownerLabels[owner]} · {data.total}
              {counter('entries')}
            </strong>
            <span>
              {owner === 'projects'
                ? tr('desk.selectAProjectToSeeItsTasks')
                : tr('desk.latestRunActivityAndKnownAiUsage')}
            </span>
          </div>
          {!data.total && (
            <p className="owner-empty">
              {owner === 'decisions'
                ? tr('desk.noDecisionsNeeded')
                : owner === 'overview'
                  ? tr('desk.nothingWaitingOrInProgress')
                  : tr('desk.nothingToShow')}
              {owner === 'overview' && data.counts.completed > 0 && (
                <button type="button" className="link" onClick={() => select('completed')}>
                  {tr('desk.completedTasks')} {data.counts.completed}
                  {tr('desk.view')} <ChevronRight size={15} />
                </button>
              )}
            </p>
          )}
          <ul className="owner-list">
            {data.projects.map((row) => {
              const target = ownerProjectTarget(row);
              return (
                <li key={row.id}>
                  <button className="owner-project" type="button" onClick={() => go(target)}>
                    <strong>{row.name}</strong>
                    <span>
                      {tr('desk.needsADecision')} {row.decisions} {tr('desk.inProgress')}{' '}
                      {row.progress}
                    </span>
                    <span>
                      {tr('workflow.done')} {row.completed} {tr('desk.total')} {row.total}
                    </span>
                    <span className="owner-route">
                      {target.owner ? ownerLabels[target.owner] : tr('desk.allTasks')}
                      <ChevronRight size={16} />
                    </span>
                  </button>
                </li>
              );
            })}
            {data.items.map((row) => {
              const action = ownerActions[row.reason];
              const project = projects.find((p) => p.id === row.projectId);
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    className="owner-task"
                    data-reason={row.reason}
                    onClick={() =>
                      go({
                        project: row.projectId,
                        board: row.boardId,
                        post: row.id,
                        tab: action.tab,
                      })
                    }
                  >
                    <span className={'owner-status ' + action.tone}>{action.status}</span>
                    <span className="owner-subject">
                      <span>
                        {boardPath(project, row.boardId)} · #{row.number}
                      </span>
                      <strong title={row.title}>{readableText(row.title).text}</strong>
                      <span className="owner-next">
                        {!!row.actual &&
                          !!row.qaPassed &&
                          ['approve', 'review', 'complete'].includes(row.reason) && (
                            <b>{tr('desk.qaPassed')} </b>
                          )}
                        {readableText(action.next).text}
                      </span>
                    </span>
                    <span className="owner-facts">
                      {!!row.staff.length && <b>{row.staff.join(' · ')}</b>}
                      <time dateTime={row.activityAt}>{formatTime(row.activityAt)}</time>
                      <span>{usageLabel(row)}</span>
                    </span>
                    <ChevronRight size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
          {pages > 1 && (
            <nav className="owner-pager" aria-label={tr('desk.dashboardPage')}>
              <button
                type="button"
                className="outline"
                disabled={page <= 1}
                onClick={() => move(page - 1)}
              >
                <ChevronLeft size={16} />
                {tr('desk.previous')}
              </button>
              <span aria-live="polite">
                {page} / {pages}
              </span>
              <button
                type="button"
                className="outline"
                disabled={page >= pages}
                onClick={() => move(page + 1)}
              >
                {tr('desk.next')}
                <ChevronRight size={16} />
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
