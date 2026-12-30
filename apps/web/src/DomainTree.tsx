import { t as tr } from './i18n.ts';
import { useState, type DragEvent, type KeyboardEvent } from 'react';
import { Menu, MenuItem } from '@mui/material';
import {
  Archive,
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Ellipsis,
  FolderOpen,
  FolderPlus,
  Plus,
  Settings,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import type { Board, Domain, Project } from '../../../packages/contracts/index.ts';
import type { View } from './Navigation';
import { OfficeIcon } from './OfficeIcon';
import { useMarks } from './Inbox';
import { projectPath } from './ManagementForms';
import {
  channelLabel,
  byDomain,
  channelGroups,
  domainOf,
  projectDomains,
  treeMove,
  moveDraftNotice,
  type Moving,
  type Destination,
} from './domainView';

type Control = {
  anchor: HTMLElement;
  projectId: string;
  item: Destination;
};
export const domainKey = (id: string) => 'domain:' + id;

export function treeKeys(event: KeyboardEvent<HTMLElement>) {
  const button = event.target;
  if (!(button instanceof HTMLButtonElement) || !button.hasAttribute('data-tree-item')) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-tree-item]')];
  const index = items.indexOf(button);
  const toggle = button.parentElement?.querySelector<HTMLButtonElement>('.tree-expand');
  const parent = button.closest('.tree-children')?.previousElementSibling;
  let next: HTMLButtonElement | undefined;
  switch (event.key) {
    case 'Home':
      next = items[0];
      break;
    case 'End':
      next = items.at(-1);
      break;
    case 'ArrowUp':
      next = items[index - 1];
      break;
    case 'ArrowDown':
      next = items[index + 1];
      break;
    case 'ArrowLeft':
      if (toggle?.ariaExpanded === 'true') toggle.click();
      else next = parent?.querySelector<HTMLButtonElement>('[data-tree-item]') ?? undefined;
      break;
    case 'ArrowRight':
      if (toggle?.ariaExpanded === 'false') toggle.click();
      else if (toggle)
        next =
          button.parentElement?.nextElementSibling?.querySelector<HTMLButtonElement>(
            '[data-tree-item]',
          ) ?? undefined;
      break;
    default:
      return;
  }
  event.preventDefault();
  next?.focus();
}

function Activity({ running, unreadReports }: { running: number; unreadReports: number }) {
  return (
    <>
      {!!running && (
        <em
          className="project-running"
          aria-label={tr('projects.inProgress') + running}
          title={tr('projects.inProgress2')}
        >
          <CircleDashed size={12} />
          {running}
        </em>
      )}
      {!!unreadReports && (
        <span
          className="badge"
          aria-label={tr('projects.newReports') + unreadReports}
          title={tr('projects.unreadReports')}
        >
          {unreadReports}
        </span>
      )}
    </>
  );
}

type Props = {
  projects: Project[];
  view: View;
  go: (next: View) => void;
  open: string[];
  expand: (id: string, show?: boolean) => void;
  notify: (message: string) => void;
  save: (path: string, body: Record<string, unknown>) => Promise<boolean>;
  blocked: boolean;
};

export function useDomainTree({ projects, view, go, open, expand, notify, save, blocked }: Props) {
  const channels = useMarks('starredBoards', notify);
  const domains = useMarks('starredDomains', notify);
  const [control, show] = useState<Control>();
  const [source, drag] = useState<{ projectId: string; version: number; item: Moving }>();
  const [over, hover] = useState<Destination>();
  const project = projects.find((p) => p.id === control?.projectId && !p.archived);
  const selected = control?.item;
  const marks = selected?.type === 'domain' ? domains : channels;
  const marked = selected && marks.ids.includes(selected.id);
  const group = selected?.type === 'domain' && byDomain(project, selected.id);
  const board = selected?.type === 'board' && project?.boards.find((b) => b.id === selected.id);
  const siblings =
    project && group
      ? projectDomains(project).filter((d) => !d.archived)
      : project && board
        ? (channelGroups(project).find((g) => g.domain?.id === (board.domainId ?? undefined))
            ?.boards ?? [])
        : [];
  const index = siblings.findIndex((b) => b.id === selected?.id);

  function visit(p: Project, item: Moving) {
    expand(p.id);
    const domain = item.type === 'domain' ? item.id : domainOf(p, item.id)?.id;
    if (domain) expand(domainKey(domain));
    go(
      item.type === 'domain'
        ? { project: p.id, domain: item.id }
        : { project: p.id, board: item.id },
    );
  }

  function manage(p: Project, edit: string) {
    show(undefined);
    go({ project: p.id, panel: 'boards', edit });
  }

  async function move(p: Project, item: Moving, target: Destination) {
    const action = treeMove(p, item, target);
    if (!action || blocked) return;
    const notice = moveDraftNotice(p, action);
    if (notice && !window.confirm(notice)) return;
    const ok = await save(projectPath(p) + '/domains', action);
    if (ok && action.op === 'move' && action.targetId) expand(domainKey(action.targetId));
  }

  function clearDrag() {
    drag(undefined);
    hover(undefined);
  }

  function movable(p: Project, item: Moving) {
    return {
      draggable: !blocked && !p.archived,
      onDragStart(e: DragEvent) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-office-tree', item.type);
        drag({ projectId: p.id, version: p.version, item });
      },
      onDragEnd: clearDrag,
      'data-dragging': (source?.projectId === p.id && source.item.id === item.id) || undefined,
    };
  }

  function drop(p: Project, target: Destination) {
    if (blocked || source?.projectId !== p.id || source.version !== p.version) return;
    const action = treeMove(p, source.item, target);
    if (!action) return;
    const active = over?.type === target.type && over.id === target.id;
    const position =
      target.type === 'board' && action.op === 'move'
        ? action.beforeId === target.id
          ? 'before'
          : 'after'
        : target.type === 'domain' && action.op === 'order'
          ? action.ids.indexOf(source.item.id) < action.ids.indexOf(target.id)
            ? 'before'
            : 'after'
          : 'inside';
    return {
      'data-placement': active ? position : undefined,
      onDragOver(e: DragEvent) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!active) hover(target);
      },
      onDragLeave(e: DragEvent) {
        if (active && !e.currentTarget.contains(e.relatedTarget as Node | null)) hover(undefined);
      },
      onDrop(e: DragEvent) {
        e.preventDefault();
        clearDrag();
        void move(p, source.item, target);
      },
    };
  }

  function actions(p: Project, item: Destination, name: string) {
    if (p.archived) return null;
    const add = item.type === 'project';
    const label = add
      ? tr('projects.addDomainOrChannel')
      : item.type === 'domain'
        ? tr('projects.domainMenu')
        : tr('projects.channelMenu');
    return (
      <button
        className={add ? 'tree-add-channel' : 'tree-more'}
        title={label}
        aria-label={name + ' ' + label}
        aria-haspopup="menu"
        onClick={(e) => show({ projectId: p.id, anchor: e.currentTarget, item })}
      >
        {add ? <Plus size={16} /> : <Ellipsis size={16} />}
      </button>
    );
  }

  function entry(
    p: Project,
    entity: Board | Domain,
    favorite = false,
    counts?: { running: number; unreadReports: number },
  ) {
    const isDomain = !('workflow' in entity);
    const item: Moving = { type: isDomain ? 'domain' : 'board', id: entity.id };
    const name = p.name + ' / ' + (isDomain ? entity.name : channelLabel(p, entity));
    const current = view.project === p.id && (isDomain ? view.domain : view.board) === item.id;
    return (
      <div className="channel-line" key={item.id} {...(!favorite && drop(p, item))}>
        <button
          data-tree-item
          title={name}
          aria-current={current && !view.panel ? 'page' : undefined}
          onClick={() => visit(p, item)}
          {...(!favorite && movable(p, item))}
        >
          <OfficeIcon icon={entity.icon} size={15} />
          <span>{favorite ? name : entity.name}</span>
          {!isDomain ? <Activity {...entity} /> : counts && <Activity {...counts} />}
        </button>
        {favorite ? (
          <button
            className="channel-star"
            title={tr('projects.removeFromFavorites')}
            aria-pressed="true"
            aria-label={name + tr('projects.removeFromFavorites2')}
            onClick={() => (isDomain ? domains : channels).toggle(item.id, false)}
          >
            <Star size={14} fill="currentColor" />
          </button>
        ) : (
          actions(p, item, name)
        )}
      </div>
    );
  }

  function children(p: Project) {
    const selectedId =
      view.project === p.id && (view.board ? domainOf(p, view.board)?.id : view.domain);
    return (
      <div className="tree-children">
        {channelGroups(p).map(({ domain, boards, ...counts }) => {
          if (!domain) return boards.map((b) => entry(p, b));
          const key = domainKey(domain.id);
          const expanded = open.includes(key);
          const item = { type: 'domain' as const, id: domain.id };
          return (
            <div className="tree-domain" key={key}>
              <div
                className={'tree-title' + (selectedId === domain.id ? ' chosen' : '')}
                {...drop(p, item)}
              >
                <button
                  className="tree-expand"
                  aria-expanded={expanded}
                  aria-label={
                    domain.name + (expanded ? tr('projects.collapse') : tr('projects.expand'))
                  }
                  onClick={() => expand(key, !expanded)}
                >
                  {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                <button
                  className="tree-name"
                  data-tree-item
                  title={p.name + ' / ' + domain.name}
                  aria-current={
                    selectedId === domain.id && !view.board && !view.panel ? 'page' : undefined
                  }
                  onClick={() => visit(p, item)}
                  {...movable(p, item)}
                >
                  <i style={{ color: domain.color }}>
                    {domain.icon === 'folder' && expanded ? (
                      <FolderOpen size={15} aria-hidden />
                    ) : (
                      <OfficeIcon icon={domain.icon} size={15} />
                    )}
                  </i>
                  <b>{domain.name}</b>
                  <Activity {...counts} />
                </button>
                {!p.archived && (
                  <button
                    className="tree-add-channel"
                    aria-label={domain.name + tr('projects.addChannel')}
                    title={tr('desk.addChannel')}
                    onClick={() => manage(p, 'new:' + domain.id)}
                  >
                    <Plus size={15} />
                  </button>
                )}
                {actions(p, item, domain.name)}
              </div>
              {expanded && (
                <div className="tree-children">
                  {boards.map((b) => entry(p, b))}
                  {!boards.length && !p.archived && (
                    <button className="empty-domain" onClick={() => manage(p, 'new:' + domain.id)}>
                      <Plus size={14} />
                      {tr('desk.addChannel')}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  const shortcuts = projects
    .filter((p) => !p.archived)
    .flatMap((p) =>
      channelGroups(p).flatMap(({ domain, boards, ...counts }) => [
        ...(domain && domains.ids.includes(domain.id) ? [entry(p, domain, true, counts)] : []),
        ...boards.filter((b) => channels.ids.includes(b.id)).map((b) => entry(p, b, true)),
      ]),
    );
  const menu = control && project && selected && (
    <Menu
      open
      anchorEl={control.anchor}
      onClose={() => show(undefined)}
      slotProps={{ paper: { sx: { '& .MuiMenuItem-root': { gap: 1 } } } }}
    >
      {selected.type === 'project' && [
        <MenuItem key="domain" onClick={() => manage(project, 'new-domain')}>
          <FolderPlus size={16} />
          {tr('projects.addDomain')}
        </MenuItem>,
        <MenuItem key="board" divider onClick={() => manage(project, 'new')}>
          <Plus size={16} />
          {tr('desk.addChannel')}
        </MenuItem>,
        <MenuItem key="ai" onClick={() => manage(project, 'suggest-domains')}>
          <Sparkles size={16} />
          {tr('projects.planDomainsWithAi')}
        </MenuItem>,
      ]}
      {selected.type !== 'project' && (
        <MenuItem
          divider
          onClick={() => {
            show(undefined);
            marks.toggle(selected.id);
          }}
        >
          <Star size={16} fill={marked ? 'currentColor' : 'none'} />
          {marked ? tr('projects.removeFromFavorites') : tr('projects.addToFavorites')}
        </MenuItem>
      )}
      {group && (
        <MenuItem onClick={() => manage(project, 'new:' + group.id)}>
          <Plus size={16} />
          {tr('desk.addChannel')}
        </MenuItem>
      )}
      {board && projectDomains(project).some((d) => !d.archived && d.id !== board.domainId) && (
        <MenuItem onClick={() => manage(project, 'move:' + board.id)}>
          <ArrowRightLeft size={16} />
          {tr('projects.moveChannel')}
        </MenuItem>
      )}
      {selected.type !== 'project' &&
        [-1, 1].map((step) => {
          const target = siblings[index + step];
          const Icon = step < 0 ? ArrowUp : ArrowDown;
          return (
            <MenuItem
              key={step}
              disabled={blocked || index < 0 || !target}
              divider={step > 0}
              onClick={() => {
                show(undefined);
                void move(project, selected, { type: selected.type, id: target.id });
              }}
            >
              <Icon size={16} />
              {step < 0 ? tr('projects.moveUp') : tr('projects.moveDown')}
            </MenuItem>
          );
        })}
      {board && (
        <MenuItem onClick={() => manage(project, board.id)}>
          <Settings size={16} />
          {tr('projects.channelSettings')}
        </MenuItem>
      )}
      {group && [
        <MenuItem key="settings" onClick={() => manage(project, 'domain:' + group.id)}>
          <Settings size={16} />
          {tr('projects.domainSettings')}
        </MenuItem>,
        <MenuItem
          key="archive"
          disabled={blocked}
          onClick={() => manage(project, 'archive-domain:' + group.id)}
        >
          <Archive size={16} />
          {tr('projects.archiveDomain')}
        </MenuItem>,
        <MenuItem
          key="delete"
          onClick={() => manage(project, 'remove-domain:' + group.id)}
          sx={{ color: 'error.main' }}
        >
          <Trash2 size={16} />
          {tr('projects.deleteDomain')}
        </MenuItem>,
      ]}
    </Menu>
  );
  return { actions, drop, shortcuts, children, menu };
}
