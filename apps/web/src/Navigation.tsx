import { t as tr } from './i18n.ts';
import { useEffect, useState, useRef, type PointerEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Bell,
  ClipboardList,
  ListChecks,
  Target,
  FileCheck2,
  RotateCcw,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  CirclePause,
  Ellipsis,
  GripVertical,
  FolderKanban,
  LayoutList,
  Plus,
  Settings,
  Users,
  PanelsTopLeft,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { Menu, MenuItem } from '@mui/material';
import {
  type ListResult,
  type Project,
  type PostStatus,
  type PostSort,
} from '../../../packages/contracts/index.ts';
import type { Panel } from './Management';
import { OfficeIcon } from './OfficeIcon';
import { domainKey, treeKeys, useDomainTree } from './DomainTree';
import { domainOf, savedPlace } from './domainView';
import {
  projectSections,
  favoritesKey,
  moveProject,
  orderedProjects,
  orderKey,
  parseOrder,
} from './projectOrder';

import { ownerSections, type OwnerSection } from '../../../packages/contracts/owner.ts';
import { tabs, visibleStatuses, type TaskTab } from './inboxModel';

export function managementSection(kind: Exclude<Panel['kind'], 'new'>) {
  return kind === 'ai' || kind === 'knowledge' ? 'settings' : kind;
}

export const filters = [
  {
    id: 'all',
    get title() {
      return tr('desk.allTasks');
    },
    Icon: LayoutList,
  },
  {
    id: 'attention',
    get title() {
      return tr('desk.needsAttention');
    },
    Icon: ListChecks,
  },
  {
    id: 'goals',
    get title() {
      return tr('desk.goals');
    },
    Icon: Target,
  },
  {
    id: 'unread',
    get title() {
      return tr('desk.newReports');
    },
    Icon: Bell,
  },
  {
    id: 'running',
    get title() {
      return tr('projects.inProgress2');
    },
    Icon: CircleDashed,
  },
  {
    id: 'approval',
    get title() {
      return tr('chat.awaitingApproval');
    },
    Icon: FileCheck2,
  },
  {
    id: 'pendingReview',
    get title() {
      return tr('desk.awaitingReview');
    },
    Icon: ClipboardList,
  },
  {
    id: 'rework',
    get title() {
      return tr('desk.changesRequested');
    },
    Icon: RotateCcw,
  },
  {
    id: 'succeeded',
    get title() {
      return tr('chat.completed');
    },
    Icon: CheckCircle2,
  },
  {
    id: 'stopped',
    get title() {
      return tr('desk.stoppedOrFailed');
    },
    Icon: CirclePause,
  },
] as const;
export const management = [
  {
    id: 'boards',
    get label() {
      return tr('projects.domainsChannels');
    },
    Icon: PanelsTopLeft,
  },
  {
    id: 'organization',
    get label() {
      return tr('projects.team');
    },
    Icon: Users,
  },
  {
    id: 'settings',
    get label() {
      return tr('projects.projectSettings');
    },
    Icon: Settings,
  },
] as const;
export type View = {
  owner?: OwnerSection;
  project?: string;
  domain?: string;
  board?: string;
  panel?: Exclude<Panel['kind'], 'new'>;
  edit?: string;
  status?: PostStatus;
  sort?: PostSort;
  assignee?: string;
  tab?: TaskTab;
  roundRun?: string;
  node?: string;
  post?: string;
  q?: string;
  page?: number;
  comment?: string;
};
function locationView(params = new URLSearchParams(location.search)): View {
  const get = (name: string) => params.get(name) || undefined;
  const project = get('project');
  const panel = get('panel');
  const owner = ownerSections.find((section) => section === get('owner'));
  if (owner)
    return {
      owner,
      project: owner === 'projects' ? undefined : project,
      page: Math.min(1_000_000, Math.max(1, Math.floor(Number(get('page')) || 1))),
    };
  return {
    project,
    domain: project && !get('board') ? get('domain') : undefined,
    board: get('board'),
    // Employee settings also open this URL in a separate desktop window.
    panel:
      panel === 'ai' || panel === 'knowledge' ? panel : management.find((m) => m.id === panel)?.id,
    edit: get('edit'),
    status: visibleStatuses.find((s) => s === get('status')),
    sort: get('sort') === 'created' ? 'created' : undefined,
    assignee: get('assignee'),
    tab: tabs.find((s) => s === get('tab')),
    roundRun: get('roundRun'),
    node: get('node'),
    post: get('post'),
    comment: get('comment'),
    q: get('q')?.slice(0, 200),
    page: Math.min(1000000, Math.max(1, Math.floor(Number(get('page')) || 1))),
  };
}
const placeKey = 'office.lastPlace';

function initialView(): View {
  if (location.search || location.pathname.startsWith('/runs/')) return locationView();
  try {
    const params = savedPlace(
      locationView(new URLSearchParams(localStorage.getItem(placeKey) ?? '')),
    );
    if (params.size) {
      // Restoring the last window must not mark its report as read.
      history.replaceState(
        { officePreview: params.get('post') || undefined, officeRestored: true },
        '',
        '/board?' + params,
      );
      return locationView(params);
    }
  } catch {}
  return locationView();
}

export function useView() {
  const [view, setView] = useState(initialView);
  const [run, setRun] = useState(location.pathname.split('/runs/')[1] ?? '');
  useEffect(() => {
    if (run || view.panel || view.owner) return;
    try {
      localStorage.setItem(placeKey, savedPlace(view).toString());
    } catch {}
  }, [view, run]);
  useEffect(() => {
    const pop = () => {
      const id = location.pathname.split('/runs/')[1];
      setRun(id || '');
      if (!id) setView(locationView());
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  function go(next: View, replace = false) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(next))
      if (v && !(k === 'page' && v === 1) && !(k === 'status' && v === 'all')) p.set(k, String(v));
    const path = '/board' + (p.size ? '?' + p : '');
    if (location.pathname + location.search !== path) {
      if (replace) history.replaceState(null, '', path);
      else history.pushState(null, '', path);
    }
    setView(next);
    setRun('');
  }
  function graph(id: string) {
    history.pushState({ fromBoard: true }, '', '/runs/' + id);
    setRun(id);
  }
  function back(post?: string) {
    if (history.state?.fromBoard) history.back();
    else go({ post }, true);
  }
  return { view, go, run, graph, back };
}

type ProjectControl = { anchor: HTMLElement; id: string };

function projectAtPointer(e: PointerEvent) {
  return document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-project-id]')
    ?.dataset.projectId;
}

function readProjectIds(key: string) {
  try {
    return parseOrder(localStorage.getItem(key));
  } catch {
    return [];
  }
}

type Props = {
  projects: Project[];
  save: (path: string, body: Record<string, unknown>) => Promise<boolean>;
  blocked: boolean;
  counts?: ListResult['statusCounts'];
  pinnedTasks?: React.ReactNode;
  view: View;
  go: (next: View) => void;
  add: () => void;
  requestArchive: (project: Project) => void;
  requestDelete: (project: Project) => void;
  notify: (message: string) => void;
  close: () => void;
};
export function Navigation({
  projects,
  save,
  blocked,
  counts,
  pinnedTasks,
  view,
  go,
  add,
  requestArchive,
  requestDelete,
  close,
  notify,
}: Props) {
  const [open, setOpen] = useState<string[]>(() => {
    try {
      const ids = JSON.parse(localStorage.getItem('office.tree') || 'null');
      if (Array.isArray(ids)) return ids.filter((v) => typeof v === 'string');
    } catch {}
    return ['p-demo'];
  });
  const [archived, setArchived] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);
  const [menu, show] = useState<ProjectControl>();
  const [order, setOrder] = useState(() => readProjectIds(orderKey));
  const [favorites, setFavorites] = useState(() => readProjectIds(favoritesKey));
  const press = useRef<{ pointer: number; x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const [drag, setDrag] = useState<{ id: string; over?: string }>();
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === orderKey || e.key === null) setOrder(readProjectIds(orderKey));
      if (e.key === favoritesKey || e.key === null) setFavorites(readProjectIds(favoritesKey));
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  function expand(id: string, show = true) {
    setOpen((ids) =>
      show === ids.includes(id) ? ids : show ? [...ids, id] : ids.filter((v) => v !== id),
    );
  }
  const tree = useDomainTree({ projects, blocked, save, view, go, open, expand, notify });
  const current = projects.find((p) => p.id === view.project);
  const domain = view.board ? domainOf(current, view.board)?.id : view.domain;
  useEffect(() => {
    if (current?.archived) setArchived(true);
    if (history.state?.officeRestored) return;
    if (view.project) expand(view.project);
    if (domain) expand(domainKey(domain));
  }, [view.project, domain, view.board, view.panel, current?.archived]);
  useEffect(() => {
    try {
      localStorage.setItem('office.tree', JSON.stringify(open));
    } catch {}
  }, [open]);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const selector = view.panel ? '.tree-project .tree-title.chosen' : '[aria-current="page"]';
    root.current?.querySelector(selector)?.scrollIntoView({ block: 'nearest' });
  }, [
    view.project,
    view.panel,
    domain,
    view.board,
    view.status,
    projects.length,
    archived,
    open.includes(view.project ?? ''),
    domain && open.includes(domainKey(domain)),
    favorites.includes(view.project ?? ''),
  ]);
  const ordered = orderedProjects(projects, order);
  const { pinned, regular } = projectSections(ordered, favorites);
  const saved = projects.filter((p) => p.archived);
  const chosen = projects.find((p) => p.id === menu?.id);
  const starred = chosen && favorites.includes(chosen.id);
  const archiveLocked = chosen && !chosen.archived && chosen.running > 0;
  const menuItems = starred ? pinned : regular;
  const menuIndex = menuItems.findIndex((p) => p.id === menu?.id);

  function toggleFavorite(id: string) {
    const next = favorites.includes(id) ? favorites.filter((v) => v !== id) : [...favorites, id];
    try {
      localStorage.setItem(favoritesKey, JSON.stringify(next));
    } catch {
      notify(tr('desk.couldntSaveFavoritesCheckBrowserStorage'));
      return;
    }
    setFavorites(next);
    // The original menu anchor unmounts when its row moves to the other section.
    requestAnimationFrame(() => {
      const button = root.current?.querySelector<HTMLButtonElement>(
        '[data-project-id="' + CSS.escape(id) + '"] .tree-more',
      );
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest' });
    });
  }

  function visitProject(id: string) {
    setOpen((ids) => (ids.includes(id) ? ids : [...ids, id]));
    go({ project: id });
  }

  function move(source: ProjectControl, target: Project) {
    const next = moveProject(ordered, source.id, target.id, favorites);
    if (!next) return;
    try {
      localStorage.setItem(orderKey, JSON.stringify(next));
    } catch {
      notify(tr('desk.couldntSaveProjectOrderCheckBrowserStorage'));
      return;
    }
    setOrder(next);
    requestAnimationFrame(() => source.anchor.scrollIntoView({ block: 'nearest' }));
  }

  function endDrag() {
    press.current = null;
    setDrag(undefined);
  }

  function isDragging(e: PointerEvent) {
    const start = press.current;
    if (!start || start.pointer !== e.pointerId) return false;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 5) dragged.current = true;
    return dragged.current;
  }

  function item(p: Project, index: number, section: Project[]) {
    const movable = !p.archived && section.length > 1;
    const dragIndex = drag ? section.findIndex((entry) => entry.id === drag.id) : -1;
    const canDrop = movable && dragIndex >= 0 && index !== dragIndex;
    const expanded = open.includes(p.id),
      selected = view.project === p.id;
    return (
      <div
        className="tree-project"
        key={p.id}
        data-project-id={p.archived ? undefined : p.id}
        data-dragging={drag?.id === p.id || undefined}
        data-drop={
          canDrop && drag?.over === p.id ? (index < dragIndex ? 'before' : 'after') : undefined
        }
      >
        <div
          className={'tree-title' + (selected ? ' chosen' : '')}
          {...tree.drop(p, { type: 'project', id: p.id })}
        >
          <button
            className="tree-expand"
            aria-expanded={expanded}
            aria-label={p.name + (expanded ? tr('projects.collapse') : tr('projects.expand'))}
            onClick={() =>
              setOpen((ids) => (expanded ? ids.filter((id) => id !== p.id) : [...ids, p.id]))
            }
          >
            {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>
          <button
            className="tree-name"
            data-tree-item
            title={movable ? p.name + tr('desk.dragToReorder') : p.name}
            data-movable={movable || undefined}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              dragged.current = false;
              // Touch uses the menu so a vertical swipe can still scroll the drawer.
              if (!movable || e.pointerType === 'touch') return;
              press.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!isDragging(e)) return;
              const rail = root.current?.parentElement;
              if (rail) {
                const { top, bottom } = rail.getBoundingClientRect();
                if (e.clientY < top + 28) rail.scrollBy(0, -18);
                else if (e.clientY > bottom - 28) rail.scrollBy(0, 18);
              }
              const over = projectAtPointer(e);
              if (!drag || over !== drag.over) setDrag({ id: p.id, over });
            }}
            onPointerUp={(e) => {
              if (press.current?.pointer !== e.pointerId) return;
              const targetId = isDragging(e) ? projectAtPointer(e) : undefined;
              endDrag();
              const target = section.find((item) => item.id === targetId);
              if (target) move({ id: p.id, anchor: e.currentTarget }, target);
            }}
            onLostPointerCapture={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && press.current) endDrag();
            }}
            aria-current={
              selected && !view.domain && !view.board && !view.panel ? 'page' : undefined
            }
            onClick={(e) => {
              if (e.detail && dragged.current) return;
              visitProject(p.id);
            }}
          >
            <i style={{ color: p.color }}>
              {p.icon === 'folder' ? (
                <FolderKanban size={16} aria-hidden />
              ) : (
                <OfficeIcon icon={p.icon} />
              )}
              {movable && <GripVertical className="tree-grip" size={16} aria-hidden="true" />}
            </i>
            <b>{p.name}</b>
            {!!p.running && (
              <em
                className="project-running"
                aria-label={tr('projects.inProgress') + p.running}
                title={tr('projects.inProgress2')}
              >
                <CircleDashed size={12} />
                {p.running}
              </em>
            )}
            {!!p.unreadReports && (
              <span className="badge" aria-label={tr('projects.newReports') + p.unreadReports}>
                {p.unreadReports}
              </span>
            )}
          </button>
          {tree.actions(p, { type: 'project', id: p.id }, p.name)}
          <button
            className="tree-more"
            title={tr('desk.projectMenu')}
            aria-label={p.name + tr('desk.projectMenu2')}
            aria-haspopup="menu"
            onClick={(e) => show({ anchor: e.currentTarget, id: p.id })}
          >
            <Ellipsis size={16} />
          </button>
        </div>
        {expanded && tree.children(p)}
      </div>
    );
  }
  const visible = filters.filter(
    ({ id }) => id !== 'goals' || counts?.goals || view.status === 'goals',
  );
  const primary = visible.filter(
    ({ id }) =>
      ['all', 'attention', 'running', 'succeeded'].includes(id) ||
      counts?.[id] ||
      view.status === id,
  );
  return (
    <nav
      ref={root}
      className="office-nav"
      aria-label={tr('desk.dashboardMenu')}
      onKeyDown={treeKeys}
    >
      <div className="nav-caption">
        <button
          type="button"
          className="nav-overview"
          aria-label={tr('desk.dashboard')}
          aria-current={view.owner ? 'page' : undefined}
          onClick={() => go({ owner: 'overview' })}
        >
          <PanelsTopLeft size={17} />
          {tr('desk.dashboard')}
          <ChevronRight size={15} />
        </button>
        <button className="close-nav" onClick={close} aria-label={tr('desk.closeMenu')}>
          <X size={18} />
        </button>
      </div>
      {(showEmpty ? visible : primary).map(({ id, title, Icon }) => (
        <button
          className="folder-filter"
          key={id}
          title={
            id === 'attention' ? tr('desk.checkRemoteResultsApprovalRequestsAndReports') : undefined
          }
          aria-current={
            !view.owner && !view.project && !view.board && (view.status || 'all') === id
              ? 'page'
              : undefined
          }
          onClick={() => go({ status: id })}
        >
          <Icon size={17} />
          {title}
          {!!counts?.[id] && (
            <span className={id === 'unread' || id === 'attention' ? 'badge' : ''}>
              {counts[id]}
            </span>
          )}
        </button>
      ))}
      {primary.length < visible.length && (
        <button
          className="nav-more-status"
          aria-expanded={showEmpty}
          onClick={() => setShowEmpty(!showEmpty)}
        >
          <ChevronDown size={16} />
          {showEmpty ? tr('desk.hideEmptyStatuses') : tr('desk.showMoreStatuses')}
        </button>
      )}
      {(pinned.length > 0 || tree.shortcuts.length > 0) && (
        <>
          <div className="tree-separator" />
          <section className="nav-favorites" aria-label={tr('desk.favorites')}>
            <div className="nav-caption">
              <Star size={15} aria-hidden="true" />
              {tr('desk.favorites')} {pinned.length + tree.shortcuts.length}
            </div>
            {pinned.map(item)}
            {tree.shortcuts}
          </section>
        </>
      )}
      <div className="tree-separator" />
      <section aria-label={tr('projects.project')}>
        <div className="nav-caption">
          {tr('projects.projectsHeader', { count: regular.length })}
          <button className="add-project" aria-label={tr('desk.addProject')} onClick={add}>
            <Plus size={15} />
            {tr('delivery.add')}
          </button>
        </div>
        {regular.map(item)}
      </section>
      {pinnedTasks}
      {!!saved.length && (
        <>
          <button
            className="folder-filter"
            aria-expanded={archived}
            onClick={() => setArchived(!archived)}
          >
            <Archive size={16} />
            {tr('desk.archive')}
            <span>{saved.length}</span>
          </button>
          {archived && saved.map(item)}
        </>
      )}
      {tree.menu}
      <Menu open={!!chosen} anchorEl={menu?.anchor} onClose={() => show(undefined)}>
        {chosen && !chosen.archived && (
          <MenuItem
            divider
            sx={{ gap: 1 }}
            onClick={() => {
              show(undefined);
              toggleFavorite(chosen.id);
            }}
          >
            <Star size={16} fill={starred ? 'currentColor' : 'none'} />
            {starred ? tr('projects.removeFromFavorites') : tr('projects.addToFavorites')}
          </MenuItem>
        )}
        {menu &&
          menuIndex >= 0 &&
          [-1, 1].map((step) => {
            const target = menuItems[menuIndex + step];
            const Icon = step < 0 ? ArrowUp : ArrowDown;
            return (
              <MenuItem
                key={step}
                divider={step > 0}
                disabled={!target}
                sx={{ gap: 1 }}
                onClick={() => {
                  show(undefined);
                  if (target) move(menu, target);
                }}
              >
                <Icon size={16} />
                {step < 0 ? tr('projects.moveUp') : tr('projects.moveDown')}
              </MenuItem>
            );
          })}
        {chosen &&
          management.map((m) => (
            <MenuItem
              key={m.id}
              sx={{ gap: 1 }}
              onClick={() => {
                show(undefined);
                go({ project: chosen.id, panel: m.id });
              }}
            >
              <m.Icon size={16} />
              {m.label}
            </MenuItem>
          ))}
        {chosen && (
          <MenuItem
            disabled={archiveLocked}
            sx={{ gap: 1, borderTop: '1px solid', borderColor: 'divider' }}
            onClick={() => {
              show(undefined);
              requestArchive(chosen);
            }}
          >
            {chosen.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
            {chosen.archived ? tr('projects.restoreProject') : tr('projects.archiveProject')}
            {archiveLocked && <small>{tr('desk.tasksInProgress')}</small>}
          </MenuItem>
        )}
        {chosen?.archived && (
          <MenuItem
            disabled={chosen.running > 0}
            sx={{ color: 'error.dark', gap: 1, borderTop: '1px solid', borderColor: 'divider' }}
            onClick={() => {
              show(undefined);
              requestDelete(chosen);
            }}
          >
            <Trash2 size={16} />
            {tr('projects.deletePermanently')}
          </MenuItem>
        )}
      </Menu>
    </nav>
  );
}
