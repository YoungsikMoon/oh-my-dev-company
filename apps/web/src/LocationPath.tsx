import { t as tr } from './i18n.ts';
import { Fragment } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Post, Project } from '../../../packages/contracts/index.ts';
import type { View } from './Navigation';
import { byDomain } from './domainView';

export function LocationPath({
  project,
  boardId,
  domainId,
  task,
  go,
  compact = false,
  heading,
}: {
  project?: Project;
  boardId?: string;
  domainId?: string;
  task?: Post;
  go: (view: View) => void;
  compact?: boolean;
  heading?: string;
}) {
  const path: { text: string; view: View }[] = [];
  if (!compact) path.push({ text: tr('projects.dashboard'), view: {} });
  if (project) {
    const parent = { project: project.id };
    const board = project.boards.find((b) => b.id === boardId);
    const domain = byDomain(project, board ? board.domainId : domainId);
    path.push({ text: project.name, view: parent });
    if (domain) path.push({ text: domain.name, view: { ...parent, domain: domain.id } });
    // Keep channel links valid when the channel moves to a new parent.
    if (board) path.push({ text: board.name, view: { ...parent, board: board.id } });
  }
  if (task)
    path.push({
      text: compact ? '#' + task.number : task.title,
      view: { project: task.projectId, board: task.boardId, post: task.id },
    });
  return (
    <nav
      className={compact ? 'room-breadcrumb' : 'crumb'}
      aria-label={compact ? tr('projects.taskPath') : tr('projects.currentLocation')}
    >
      {path.map(({ text, view }, index) => (
        <Fragment key={index}>
          {index > 0 && <ChevronRight size={compact ? 11 : 14} aria-hidden="true" />}
          <button
            onClick={() => go(view)}
            title={view.post ? task?.title : text}
            aria-current={!heading && index === path.length - 1 ? 'location' : undefined}
          >
            {text}
          </button>
        </Fragment>
      ))}
      {heading && (
        <>
          <ChevronRight size={14} aria-hidden="true" />
          <b title={heading}>{heading}</b>
        </>
      )}
    </nav>
  );
}
