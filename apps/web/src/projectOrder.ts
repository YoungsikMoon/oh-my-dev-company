import type { Project } from '../../../packages/contracts/index.ts';

export const orderKey = 'office.projectOrder';
export const favoritesKey = 'office.favoriteProjects';

export function parseOrder(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const ids: unknown = JSON.parse(raw);
    if (Array.isArray(ids))
      return [...new Set(ids.filter((id): id is string => typeof id === 'string'))];
  } catch {
    // An unreadable preference should not hide any projects.
  }
  return [];
}

// Only sort the navigation copy. The original list also determines the default project for tasks.
export function orderedProjects<T extends Pick<Project, 'id'>>(
  projects: readonly T[],
  ids: string[],
) {
  const index = new Map(ids.map((id, i) => [id, i]));
  return [...projects].sort(
    (a, b) => (index.get(a.id) ?? ids.length) - (index.get(b.id) ?? ids.length),
  );
}

// Keep archived IDs in the preference so restoring a project restores its pinned position.
export function projectSections<T extends Pick<Project, 'id' | 'archived'>>(
  ordered: readonly T[],
  favorites: readonly string[],
) {
  const ids = new Set(favorites);
  const pinned: T[] = [];
  const regular: T[] = [];
  for (const p of ordered) {
    if (!p.archived) (ids.has(p.id) ? pinned : regular).push(p);
  }
  return { pinned, regular };
}

export function moveProject(
  ordered: readonly Pick<Project, 'id' | 'archived'>[],
  source: string,
  target: string,
  favorites: readonly string[] = [],
) {
  const ids = new Set(favorites);
  const pinned = ids.has(source);
  const sameSection = (p: Pick<Project, 'id' | 'archived'>) =>
    !p.archived && ids.has(p.id) === pinned;
  const active = ordered.filter(sameSection).map((p) => p.id);
  const from = active.indexOf(source);
  const to = active.indexOf(target);
  if (from < 0 || to < 0 || from === to) return null;
  active.splice(from, 1);
  active.splice(to, 0, source);
  // Reorder only this section, leaving the other section and archived slots in place.
  let i = 0;
  return ordered.map((p) => (sameSection(p) ? active[i++] : p.id));
}
