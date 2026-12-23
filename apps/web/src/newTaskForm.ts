import type { Mode, Project, Workflow } from '../../../packages/contracts/index.ts';
import { defaultMode, type FileExclusions } from './execution.ts';
import { activeBoards } from './domainView.ts';

export type TaskForm = {
  omitted?: FileExclusions;
  title: string;
  instruction: string;
  criteria: string;
  restrictions: string;
  mode: Mode;
  projectId: string;
  boardId: string;
  workflow: Workflow;
};

export function taskTargets(projects: Project[]) {
  return projects.flatMap((project) => {
    const boards = activeBoards(project);
    return boards.length ? [{ project, boards }] : [];
  });
}

export function startForm(
  projects: Project[],
  projectId?: string,
  boardId?: string,
  domainId?: string,
): TaskForm {
  const targets = taskTargets(projects);
  // A missing explicit target must never redirect a request to another project or channel.
  const target = projectId
    ? targets.find(({ project }) => project.id === projectId)
    : !boardId && !domainId && targets.length === 1
      ? targets[0]
      : undefined;
  const board = target?.boards.find(
    (b) => (!domainId || b.domainId === domainId) && (!boardId || b.id === boardId),
  );
  return {
    title: '',
    instruction: '',
    criteria: '',
    restrictions: '',
    mode: defaultMode(board?.workflow),
    projectId: target?.project.id ?? '',
    boardId: board?.id ?? '',
    workflow: board?.workflow ?? 'general',
  };
}
