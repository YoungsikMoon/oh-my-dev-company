import type { Post, Project } from '../../../packages/contracts/index.ts';
import type { TaskEditor } from './taskPlanning.ts';
import { boardPath } from './domainView.ts';

// Keep automatic routing independent from the position where the user
// opened the composer. A location switch must also switch in-memory forms.
export function editorSlot({
  projectId,
  discussion,
}: Pick<TaskEditor, 'projectId' | 'discussion'>) {
  if (!discussion?.recovery) return;
  const board = discussion.recovery.boardId;
  return JSON.stringify([projectId, board ? '' : (discussion.domainId ?? ''), board ?? '']);
}

export function taskContext(
  project: string,
  board: string,
  selected?: Pick<Post, 'projectId' | 'boardId'>,
) {
  const projectId = project || selected?.projectId || '';
  const boardId = board || (selected?.projectId === projectId ? selected.boardId : '');
  return { projectId, boardId, scope: JSON.stringify([projectId, boardId]) };
}

// Only the submitted version carries the request key. Editing replaces the whole entry.
export type TaskDrafts = Record<string, { form: TaskEditor; sentAs?: string }>;

export function writeDraft(
  drafts: TaskDrafts,
  scope: string,
  form: TaskEditor,
  sentAs?: string,
): TaskDrafts {
  return { ...drafts, [scope]: { form, sentAs } };
}

export function clearSubmitted(drafts: TaskDrafts, key: string): TaskDrafts {
  const scope = Object.keys(drafts).find((id) => drafts[id].sentAs === key);
  if (!scope) return drafts;
  const next = { ...drafts };
  delete next[scope];
  return next;
}

export function pendingTaskLabel(projects: Project[], body: Record<string, unknown>) {
  const project = projects.find((p) => p.id === body.projectId);
  const destination = boardPath(
    project,
    typeof body.boardId === 'string' ? body.boardId : undefined,
  );
  return [destination, typeof body.title === 'string' && body.title.trim()]
    .filter(Boolean)
    .join(' · ');
}
