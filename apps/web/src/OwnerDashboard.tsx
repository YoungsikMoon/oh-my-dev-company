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

const size = 12;
type Props = { view: View; projects: Project[]; go: (view: View, replace?: boolean) => void };
const formatTime = (date: string) => {
  const value = new Date(date);
  return isNaN(value.getTime())
    ? '시각 미확인'
    : value.toLocaleString('ko-KR', {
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
    <section className="owner-desk" aria-label="대표실 현황">
      <div ref={controls} className="owner-head">
        <h1>업무 현황</h1>
        {owner !== 'projects' && (
          <select
            aria-label="현황 프로젝트"
            value={project ?? ''}
            onChange={(event) => go({ owner, project: event.target.value || undefined })}
          >
            <option value="">전체 프로젝트</option>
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
          aria-label="현황 새로고침"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      <div className="owner-filters" role="group" aria-label="현황 필터">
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
      <p className="owner-rule">
        {owner === 'projects'
          ? '판단이 필요한 업무가 많은 프로젝트부터 표시합니다.'
          : '‘판단 필요’에는 대표 확인과 지연·원격 오류·자동 보완 중단이 포함됩니다. 지연된 업무는 ‘진행 중’에서 제외합니다.'}
      </p>
      {query.isError ? (
        <p className="problem" role="alert">
          {explain(query.error)}{' '}
          <button type="button" className="link" onClick={() => void query.refetch()}>
            다시 조회
          </button>
        </p>
      ) : !data ? (
        <p role="status">최신 업무를 확인하고 있습니다.</p>
      ) : (
        <>
          <div className="owner-caption">
            <strong>
              {owner === 'overview' ? '확인할 업무부터' : ownerLabels[owner]} · {data.total}건
            </strong>
            <span>
              {owner === 'projects'
                ? '프로젝트를 선택하면 해당 업무를 보여 드립니다.'
                : '최근 회차 기준 · 활동 시각과 확인된 AI 사용량'}
            </span>
          </div>
          {!data.total && (
            <p className="owner-empty">
              {owner === 'decisions'
                ? '지금 대표가 판단할 업무가 없습니다.'
                : owner === 'overview'
                  ? '확인을 기다리거나 진행 중인 업무가 없습니다.'
                  : '표시할 항목이 없습니다.'}
              {owner === 'overview' && data.counts.completed > 0 && (
                <button type="button" className="link" onClick={() => select('completed')}>
                  완료한 업무 {data.counts.completed}건 보기 <ChevronRight size={15} />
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
                      판단 필요 {row.decisions} · 진행 중 {row.progress}
                    </span>
                    <span>
                      완료 {row.completed} / 전체 {row.total}
                    </span>
                    <span className="owner-route">
                      {target.owner ? ownerLabels[target.owner] : '전체 업무'}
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
                      <strong>{row.title}</strong>
                      <span className="owner-next">
                        {!!row.actual &&
                          !!row.qaPassed &&
                          ['approve', 'review', 'complete'].includes(row.reason) && (
                            <b>QA 통과 · </b>
                          )}
                        {action.next}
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
            <nav className="owner-pager" aria-label="현황 페이지">
              <button
                type="button"
                className="outline"
                disabled={page <= 1}
                onClick={() => move(page - 1)}
              >
                <ChevronLeft size={16} />
                이전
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
                다음
                <ChevronRight size={16} />
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
