import { t as tr } from './i18n.ts';
import type { Board, Project } from '../../../packages/contracts/index.ts';
import type { Domain } from '../../../packages/contracts/domains.ts';
import { moveProject } from './projectOrder.ts';
import type { View } from './Navigation.tsx';

export function savedPlace(view: View) {
  // Never persist free text, settings URLs or search results.
  const p = new URLSearchParams();
  for (const k of ['project', 'domain', 'board', 'status', 'sort', 'assignee', 'post'] as const) {
    const v = view[k];
    if (v && !(k === 'post' && view.q) && !(k === 'domain' && (!view.project || view.board)))
      p.set(k, v);
  }
  if (view.page && view.page > 1 && !view.q) p.set('page', String(view.page));
  return p;
}

export function byDomain(project: Project | undefined, id?: string | null) {
  return id ? project?.domains?.find((d) => d.projectId === project.id && d.id === id) : undefined;
}

export function domainOf(project?: Project, boardId?: string) {
  return byDomain(project, project?.boards.find((b) => b.id === boardId)?.domainId);
}

export function channelLabel(project: Project, board: Board) {
  const domain = byDomain(project, board.domainId);
  return domain ? domain.name + ' / ' + board.name : board.name;
}

export function boardPath(project?: Project, boardId?: string) {
  if (!project) return '';
  const board = project.boards.find((b) => b.id === boardId);
  return board ? project.name + ' / ' + channelLabel(project, board) : project.name;
}

export function projectDomains(project: Project) {
  return (project.domains ?? [])
    .filter((d) => d.projectId === project.id)
    .sort((a, b) => a.position - b.position);
}

// Only pre-domain snapshots may omit the domain list. Once a project has
// domains, neither missing nor unknown parents are valid destinations.
export function channelGroups(project: Project) {
  const groups = new Map<string, Board[]>();
  for (const b of project.boards) {
    if (b.projectId !== project.id) continue;
    const id = b.domainId ?? '';
    const group = groups.get(id) ?? [];
    group.push(b);
    groups.set(id, group);
  }
  function group(domain?: Domain) {
    const boards = groups.get(domain?.id ?? '') ?? [];
    return {
      domain,
      // Domain lists include past work in inactive/archived channels.
      // Keep their report counts, but never offer them as task targets.
      boards: boards.filter((b) => b.active && !b.archived),
      running:
        boards[0]?.domainCounts?.running ?? boards.reduce((n, board) => n + board.running, 0),
      unreadReports:
        boards[0]?.domainCounts?.unreadReports ??
        boards.reduce((n, board) => n + board.unreadReports, 0),
    };
  }
  return [
    ...(project.domains === undefined ? [group()] : []),
    ...projectDomains(project)
      .filter((d) => !d.archived)
      .map(group),
  ];
}

export function activeBoards(project: Project) {
  return project.archived ? [] : channelGroups(project).flatMap((g) => g.boards);
}

export type Moving = { type: 'domain' | 'board'; id: string };
export type Destination = Moving | { type: 'project'; id: string };

// The arrows and drag targets share the same interpretation. Dropping on a
// parent appends, dropping on a sibling takes its place. Never send partial
// domain orders, including if another window archived an entry.
export function treeMove(project: Project, source: Moving, target: Destination) {
  if (project.archived) return;
  const { version } = project;
  if (source.type === 'domain') {
    if (target.type !== 'domain') return;
    const ids = moveProject(projectDomains(project), source.id, target.id);
    return ids ? { op: 'order' as const, version, ids } : undefined;
  }
  const boards = activeBoards(project);
  const board = boards.find((b) => b.id === source.id);
  if (!board) return;
  let targetId: string;
  let beforeId: string | undefined;
  if (target.type === 'board') {
    const other = boards.find((b) => b.id === target.id);
    if (!other?.domainId || other === board) return;
    targetId = other.domainId;
    const group = boards.filter((b) => b.domainId === targetId);
    const index = group.indexOf(other);
    beforeId =
      group.includes(board) && group.indexOf(board) < index ? group[index + 1]?.id : other.id;
  } else {
    if (target.type !== 'domain') return;
    targetId = target.id;
    if (byDomain(project, targetId)?.archived !== false || targetId === board.domainId) return;
  }
  return {
    op: 'move' as const,
    version,
    boardId: board.id,
    targetId,
    ...(beforeId ? { beforeId } : {}),
  };
}

export const movedDraftNotice = () => tr('projects.unsentTasksCommentsAndRepliesInThisChannel');

// Dragging across domains bypasses the channel editor. Reordering in place
// preserves all drafts and does not need a destructive confirmation.
export function moveDraftNotice(project: Project, action: ReturnType<typeof treeMove>) {
  if (action?.op !== 'move') return;
  const board = project.boards.find((b) => b.id === action.boardId);
  if (!board || board.domainId === action.targetId) return;
  const target = byDomain(project, action.targetId);
  return [
    tr('projects.moveChannelToDomain', { board: board.name, domain: target?.name ?? '' }),
    movedDraftNotice(),
    target?.share ? tr('projects.theDestinationDomainsAiContextSettingsWillApply') : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}
