import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQueries } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  CircleDot,
  Clock3,
  Inbox as Tray,
  MessageCircle,
  Pin,
  PinOff,
  Search,
  SlidersHorizontal,
  SquarePen,
  X,
} from 'lucide-react';
import {
  type ListResult,
  type Post,
  type PostDetail,
  type Project,
  type PostStatus,
} from '../../../packages/contracts/index.ts';
import { api } from './api';
import { People } from './Avatar';
import {
  time,
  decisionTarget,
  type TaskTab,
  labels,
  reviewState,
  stateLabel,
  taskPreview,
  visibleStatuses,
  withPinned,
} from './inboxModel';
import type { View } from './Navigation';
import { parseOrder } from './projectOrder';
import { boardPath, byDomain } from './domainView';

export function useMarks(name: string, notify: (msg: string) => void) {
  const key = 'office.' + name;
  const load = () => {
    try {
      return parseOrder(localStorage.getItem(key));
    } catch {
      return [];
    }
  };
  const [ids, set] = useState(load);
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === key) set(load());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key]);
  function save(next: string[]) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      set(next);
    } catch {
      notify('이 기기에 설정을 저장하지 못했습니다.');
    }
  }
  function toggle(id: string, value = !ids.includes(id)) {
    const previous = load().filter((item) => item !== id);
    if (value && name === 'pins' && previous.length >= 20) {
      notify('고정한 업무가 20개입니다. 다른 고정을 해제한 뒤 다시 시도해 주세요.');
      return;
    }
    save(value ? [id, ...previous] : previous);
  }
  function remove(removed: Set<string>) {
    const current = load();
    const next = current.filter((id) => !removed.has(id));
    if (next.length !== current.length) save(next);
    else if (ids.some((id) => removed.has(id))) set(next);
  }
  return { ids, toggle, remove };
}
type Marks = ReturnType<typeof useMarks>;
export function PinnedTasks({
  pins,
  go,
  projects,
}: {
  pins: Marks;
  go: (view: View) => void;
  projects: Project[];
}) {
  const results = useQueries({
    queries: pins.ids.map((id) => ({
      queryKey: ['post', id, '', ''],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<PostDetail>('/posts/' + encodeURIComponent(id), { signal }),
    })),
  });
  if (!pins.ids.length) return null;
  return (
    <section className="nav-pins" aria-label="고정한 업무">
      <div className="tree-separator" />
      <div className="nav-caption">고정한 업무 {pins.ids.length}</div>
      {pins.ids.map((id, i) => {
        const row = results[i].data;
        const path = row
          ? boardPath(
              projects.find((p) => p.id === row.projectId),
              row.boardId,
            )
          : '';
        return (
          <div className="channel-line" key={id}>
            <button
              disabled={!row}
              title={row && [path, row.title].filter(Boolean).join(' / ')}
              onClick={() => row && go({ project: row.projectId, board: row.boardId, post: id })}
            >
              <Pin size={13} />
              <span>
                {row?.title ?? (results[i].isError ? '업무를 열 수 없음' : '확인 중…')}
                {path && <small className="pin-path">{path}</small>}
              </span>
            </button>
            <button
              className="channel-star"
              aria-label={(row?.title ?? '업무') + ' 고정 해제'}
              onClick={() => pins.toggle(id, false)}
            >
              <PinOff size={13} />
            </button>
          </div>
        );
      })}
    </section>
  );
}

export function Status({ post }: { post: Post }) {
  const name = stateLabel(post);
  const review = reviewState(post);
  const done = review === 'succeeded';
  const issue =
    ['failed', 'cancelled', 'reconciling'].includes(post.status) ||
    ['failed', 'unknown', 'cancelled'].includes(post.githubState ?? '');
  const wait =
    review === 'pendingReview' ||
    post.githubState === 'waiting' ||
    post.approvalPending ||
    post.waitingForAnswer ||
    post.reworking;
  const Icon = done
    ? CheckCircle2
    : issue
      ? CircleAlert
      : wait
        ? Clock3
        : post.status === 'queued'
          ? CircleDashed
          : CircleDot;
  return (
    <span
      className={
        'job-state ' +
        (done ? 'is-done' : issue ? 'is-stopped' : wait ? 'is-waiting' : 'is-working')
      }
    >
      <Icon size={13} />
      {name}
    </span>
  );
}

type InboxProps = {
  view: View;
  heading?: string;
  choices: Project[];
  go: (view: View) => void;
  search: string;
  setSearch: (v: string, composing?: boolean) => void;
  available: boolean;
  compose: () => void;
  list?: ListResult;
  error?: ReactNode;
  loading: boolean;
  select: (id: string, tab?: TaskTab) => void;
  limit: number;
  pins: Marks;
};
export function Inbox({
  view,
  heading,
  choices,
  go,
  search,
  setSearch,
  available,
  compose,
  list,
  loading,
  error,
  select,
  limit,
  pins,
}: InboxProps) {
  const filter = view.status ?? 'all',
    page = view.page ?? 1;
  const projects = view.project
    ? choices.filter((p) => p.id === view.project)
    : choices.filter((p) => !p.archived);
  const group = projects.find((p) => p.id === view.project);
  const channel = group?.boards.find((b) => b.id === view.board);
  const domain = byDomain(group, channel ? channel.domainId : view.domain);
  const readOnly =
    group?.archived || domain?.archived || channel?.archived || channel?.active === false;
  const intro = readOnly
    ? '읽기 전용 공간입니다. 이전 기록을 확인할 수 있습니다.'
    : channel?.description || channel?.collaboration || domain?.description || group?.description;
  const hasFilters = !!(filter !== 'all' || view.assignee || view.sort);
  const filtered = !!search || hasFilters;
  const composing = useRef(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersButton = useRef<HTMLButtonElement>(null);
  const applied = [
    filter !== 'all' && labels[filter] !== heading && labels[filter],
    view.assignee &&
      (projects.flatMap((p) => p.members).find((m) => m.id === view.assignee)?.name || '담당자'),
    view.sort === 'created' && '최근 생성순',
  ]
    .filter(Boolean)
    .join(' · ');
  function resetList() {
    setSearch('');
    go({ project: view.project, domain: view.domain, board: view.board });
  }
  function clearFilters() {
    go({ project: view.project, domain: view.domain, board: view.board, q: search.trim() });
    filtersButton.current?.focus();
  }
  const pages = Math.max(1, Math.ceil((list?.total ?? 0) / limit));
  const selectedRow = useRef<HTMLElement>(null);
  const selected = list?.items.find((item) => item.id === view.post)?.id;
  // Reveal a deep-linked task on arrival, without moving the list on each SSE update.
  useLayoutEffect(() => {
    if (heading && selected) selectedRow.current?.scrollIntoView({ block: 'nearest' });
  }, [heading, selected]);
  function update(patch: Partial<View>) {
    go({
      project: view.project,
      domain: view.domain,
      board: view.board,
      q: search.trim(),
      status: filter,
      assignee: view.assignee,
      sort: view.sort,
      ...patch,
    });
  }
  return (
    <section className="inbox" aria-label="업무 목록">
      <header className="inbox-head">
        <div className="inbox-title">
          {heading && <h1 title={heading}>{heading}</h1>}
          <span>{list?.total ?? '—'}</span>
          <button
            className="desk-icon"
            aria-label="새 업무 작성"
            title={available ? '새 업무 작성' : '연결과 활성 채널을 확인해 주세요.'}
            disabled={!available}
            onClick={compose}
          >
            <SquarePen size={18} />
          </button>
        </div>
        {intro && (
          <div className="inbox-intro" title={intro}>
            {intro}
          </div>
        )}
        <div className="inbox-tools">
          <label className="inbox-search">
            <Search size={16} />
            <input
              type="search"
              maxLength={200}
              placeholder="제목, 본문, 대화 검색"
              aria-label="업무 검색"
              value={search}
              onCompositionStart={(e) => {
                composing.current = true;
                setSearch(e.currentTarget.value, true);
              }}
              onCompositionEnd={(e) => {
                composing.current = false;
                setSearch(e.currentTarget.value);
              }}
              onChange={(e) => setSearch(e.target.value, composing.current)}
            />
          </label>
          <button
            ref={filtersButton}
            className="inbox-toggle"
            aria-label="필터 및 정렬"
            title="필터 및 정렬"
            aria-controls="inbox-filters"
            aria-expanded={filtersOpen}
            data-active={!!applied}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <SlidersHorizontal size={16} />
            필터
          </button>
        </div>
        {!filtersOpen && applied && (
          <div className="inbox-applied">
            <span title={applied}>{applied}</span>
            <button
              className="filter-clear"
              aria-label="필터 초기화"
              title="필터 초기화"
              onClick={clearFilters}
            >
              <X size={15} />
            </button>
          </div>
        )}
        <div
          className="inbox-filters"
          id="inbox-filters"
          hidden={!filtersOpen}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setFiltersOpen(false);
              filtersButton.current?.focus();
            }
          }}
        >
          <label className={filter !== 'all' ? 'chosen' : ''}>
            상태
            <select
              value={filter}
              aria-label="상태별 필터"
              onChange={(e) => update({ status: e.target.value as PostStatus })}
            >
              {visibleStatuses.map((id) => (
                <option key={id} value={id}>
                  {id === 'all' ? '전체 상태' : labels[id]} {list?.statusCounts?.[id] ?? ''}
                </option>
              ))}
            </select>
          </label>
          <label className={view.assignee ? 'chosen' : ''}>
            담당자
            <select
              aria-label="담당자별 필터"
              value={view.assignee ?? ''}
              onChange={(e) => update({ assignee: e.target.value || undefined })}
            >
              <option value="">전체 담당자</option>
              {projects.map((p) => (
                <optgroup key={p.id} label={p.name}>
                  {p.members.map((m) => (
                    <option value={m.id} key={m.id}>
                      {m.name} · {m.position}
                      {!m.active ? ' (비활성)' : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className={view.sort ? 'chosen' : ''}>
            정렬
            <select
              aria-label="업무 정렬"
              value={view.sort ?? 'updated'}
              onChange={(e) =>
                update({ sort: e.target.value === 'created' ? 'created' : undefined })
              }
            >
              <option value="updated">
                {filter === 'attention' ? '결과 확인 · 승인 · 검토 순' : '최근 활동순'}
              </option>
              <option value="created">최근 생성순</option>
            </select>
          </label>
          {hasFilters && (
            <button
              className="filter-clear"
              title="필터 초기화"
              aria-label="필터 초기화"
              onClick={clearFilters}
            >
              필터 초기화
            </button>
          )}
        </div>
      </header>
      <div
        className="inbox-stream"
        key={JSON.stringify([
          view.project,
          view.domain,
          view.board,
          filter,
          view.sort,
          view.assignee,
          view.q,
          page,
        ])}
        aria-busy={loading}
      >
        {error}
        {loading && (
          <p role="status" className="wait">
            업무를 불러오고 있습니다.
          </p>
        )}
        {list && !list.items.length && (
          <div className="desk-empty">
            <Tray size={25} />
            <strong>
              {page > 1
                ? '이 페이지에 남은 업무가 없습니다.'
                : filter === 'attention' && !search && !view.assignee
                  ? '지금 대표가 확인할 업무가 없습니다.'
                  : filter === 'unread'
                    ? '새 보고를 모두 확인했습니다.'
                    : filter === 'pendingReview' && !search && !view.assignee
                      ? '대표 검토를 기다리는 업무가 없습니다.'
                      : filter === 'succeeded' && !search && !view.assignee
                        ? '대표가 완료한 업무가 없습니다.'
                        : filtered
                          ? '조건에 맞는 업무가 없습니다.'
                          : '아직 등록한 업무가 없습니다.'}
            </strong>
            {filtered || page > 1 ? (
              <button className="link" onClick={resetList}>
                목록 초기화
              </button>
            ) : available ? (
              <button className="link" onClick={compose}>
                첫 업무 지시하기
              </button>
            ) : null}
          </div>
        )}
        {withPinned(list?.items ?? [], filter === 'attention' ? [] : pins.ids).map((row) => {
          const owner = choices.find((p) => p.id === row.projectId),
            source = owner?.boards.find((b) => b.id === row.boardId);
          const parent = byDomain(owner, source?.domainId);
          const participating =
            (view.board && view.board !== row.boardId) ||
            (view.domain && view.domain !== source?.domainId);
          const path = (participating ? '협업 · 최초 지시 ' : '') + boardPath(owner, row.boardId);
          const action = filter === 'attention' ? decisionTarget(row) : undefined;
          const pinned = pins.ids.includes(row.id);
          const preview = action?.label || taskPreview(row.title, row.preview || row.instruction);
          return (
            <article
              ref={view.post === row.id ? selectedRow : undefined}
              className={'job-line' + (view.post === row.id ? ' selected' : '')}
              key={row.id}
            >
              <button
                className="job-pick"
                onClick={() => select(row.id, action?.tab)}
                aria-current={view.post === row.id ? 'true' : undefined}
              >
                <span className="job-location">
                  <i className="dot" style={{ background: parent?.color ?? owner?.color }} />
                  <span title={path}>
                    {path}
                    {owner?.archived ||
                    parent?.archived ||
                    source?.archived ||
                    source?.active === false
                      ? ' · 읽기 전용'
                      : ''}
                  </span>
                  <time
                    dateTime={row.updatedAt}
                    title={new Date(row.updatedAt).toLocaleString('ko-KR')}
                  >
                    {time(row.updatedAt)}
                  </time>
                </span>
                <span className="job-title">
                  {row.unread && <i role="img" aria-label="새 보고" />}
                  <b title={row.title}>{row.title}</b>
                </span>
                {preview && (
                  <span className="job-preview" title={preview}>
                    {preview}
                  </span>
                )}
                <span className="job-foot">
                  <Status post={row} />
                  {row.commentCount > 0 && (
                    <span className="job-comments" aria-label={'댓글 ' + row.commentCount}>
                      <MessageCircle size={12} />
                      {row.commentCount}
                    </span>
                  )}
                  <People members={row.assignees} max={3} size={22} />
                </span>
              </button>
              <button
                className="task-pin"
                aria-pressed={pinned}
                title={pinned ? '업무 고정 해제' : '업무 고정'}
                aria-label={row.title + ' 고정'}
                onClick={() => pins.toggle(row.id)}
              >
                <Pin size={14} fill={pinned ? 'currentColor' : 'none'} />
              </button>
            </article>
          );
        })}
      </div>
      {(page > 1 || pages > 1) && (
        <div className="inbox-pages">
          <button
            className="desk-icon"
            aria-label="이전 페이지"
            disabled={page === 1}
            onClick={() => update({ page: page - 1 })}
          >
            <ChevronLeft size={17} />
          </button>
          {page} / {pages}
          <button
            className="desk-icon"
            aria-label="다음 페이지"
            disabled={page >= pages}
            onClick={() => update({ page: page + 1 })}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      )}
    </section>
  );
}
