import type { AiMember, CatalogChange, CatalogItem } from '../../../packages/contracts/ai.ts';
import { catalogState, itemIssue, type CatalogScope, type Kind } from './catalogModel.ts';

export type Selection = Pick<AiMember, 'allow' | 'required' | 'exclude'>;
export type ChangeKind = Kind | 'unknown';
export interface ChangeRow {
  id: string;
  kind: ChangeKind;
  before?: CatalogItem;
  after?: CatalogItem;
  status: CatalogChange['status'];
  assignment: '항상 사용' | '사용 안 함' | '사용 허용';
}

function selected(ctx: CatalogScope): Selection {
  if (ctx.scope === 'member') return ctx.data.members[ctx.role] ?? { allow: [], required: [] };
  const policy = ctx.scope === 'system' ? ctx.data.system : ctx.data.project;
  return { allow: policy.allow, required: [] };
}

// The inventory is shared, but selections belong to exactly one scope. The current
// selection (including unsaved edits) determines which notices are still relevant.
export function catalogUpdates(ctx: CatalogScope) {
  const { inventory } = ctx.data;
  const selection = selected(ctx);
  const ids = new Set([...selection.allow, ...selection.required, ...(selection.exclude ?? [])]);
  const items = new Map(
    (inventory?.items ?? [])
      .filter((item) => ctx.scope !== 'system' || !item.projectId)
      .map((item) => [item.id, item]),
  );
  const available = new Set(items.keys());
  for (const item of items.values()) {
    for (const name of item.tools ?? []) available.add(item.id + '#' + name);
    for (const tool of item.verified?.tools ?? []) available.add(item.id + '#' + tool.name);
  }
  const history = new Map(inventory?.changes?.map((entry) => [entry.before.id, entry]));
  const rows: ChangeRow[] = [];
  const pending = new Set<string>();
  const ambiguous = new Set<string>();
  const assignment = (id: string) =>
    selection.required.includes(id)
      ? '항상 사용'
      : selection.exclude?.includes(id)
        ? '사용 안 함'
        : '사용 허용';
  function current(id?: string) {
    if (!id || !available.has(id)) return;
    const item = items.get(id) ?? items.get(id.split('#')[0]);
    if (!item) return;
    const parent = item.pluginId ? items.get(item.pluginId) : undefined;
    const version = item.version ?? parent?.version;
    const name = id === item.id ? item.name : item.name + ' · ' + id.slice(item.id.length + 1);
    return {
      ...item,
      id,
      name,
      version,
      enabled: parent?.enabled === false ? false : item.enabled,
    };
  }
  for (const change of history.values()) {
    const { before, afterId, status } = change;
    if (status === 'retained' && afterId && ids.has(afterId)) {
      const after = current(afterId);
      if (after)
        rows.push({
          id: afterId,
          kind: before.kind,
          before,
          after,
          status,
          assignment: assignment(afterId),
        });
    }
    if (afterId && (status === 'review' || status === 'ambiguous')) pending.add(afterId);
    if (before.kind === 'skill' && status === 'ambiguous')
      ambiguous.add(JSON.stringify([before.projectId, before.name]));
  }
  if (ambiguous.size) {
    for (const item of items.values())
      if (item.kind === 'skill' && ambiguous.has(JSON.stringify([item.projectId, item.name])))
        pending.add(item.id);
  }
  if (inventory && (ctx.scope !== 'system' || inventory.checkedAt)) {
    for (const id of ids) {
      if (available.has(id)) continue;
      const record = history.get(id);
      const before = record?.before;
      const use = assignment(id);
      // Old profiles may contain only an opaque ID. Only a required/excluded skill or
      // a server#tool reference tells us its kind without a previous inventory row.
      const kind =
        before?.kind ?? (use !== '사용 허용' ? 'skill' : id.includes('#') ? 'mcp' : 'unknown');
      const status = record?.status === 'retained' || !record ? 'missing' : record.status;
      rows.push({ id, kind, before, after: current(record?.afterId), status, assignment: use });
    }
  }
  return { rows, pending, history, selection, ids };
}

export function visibleChanges(rows: ChangeRow[], kind: ChangeKind | 'any') {
  return rows.filter((row) => row.kind === kind || (kind === 'any' && row.kind !== 'unknown'));
}

export function bulkRemovable(rows: ChangeRow[]) {
  return rows.filter((entry) => entry.status === 'missing' && entry.assignment === '사용 허용');
}

export function removeRecords(selection: Selection, rows: ChangeRow[]): Selection {
  const ids = new Set(rows.filter((entry) => entry.status !== 'retained').map((entry) => entry.id));
  const keep = (id: string) => !ids.has(id);
  return {
    allow: selection.allow.filter(keep),
    required: selection.required.filter(keep),
    exclude: selection.exclude?.filter(keep),
  };
}

export function reviewSkill(
  ctx: CatalogScope,
  row: ChangeRow,
): { issue: string; replacement?: Selection } {
  const { selection, rows, ids } = catalogUpdates(ctx);
  const current = rows.find((entry) => entry.id === row.id && entry.status === 'review');
  const after = current?.after;
  if (!current || !after || after.id !== row.after?.id)
    return { issue: '현재 목록에서 변경 대상을 확인할 수 없습니다. 다시 검색하세요.' };
  if (
    current.before?.kind !== 'skill' ||
    after.kind !== 'skill' ||
    current.before.projectId !== after.projectId
  )
    return { issue: '같은 범위의 스킬만 기존 지정을 옮길 수 있습니다.' };
  if (ids.has(after.id))
    return {
      issue: '새 스킬에 별도 지정이 있습니다. 기존 지정을 확인한 뒤 불필요한 기록만 해제하세요.',
    };
  if (
    rows.some(
      (entry) => entry.id !== row.id && entry.after?.id === after.id && entry.status === 'review',
    )
  )
    return { issue: '여러 지정이 같은 스킬을 가리킵니다. 불필요한 이전 지정을 먼저 해제하세요.' };
  const issue = itemIssue(ctx, after);
  if (issue) return { issue };
  if (selection.required.includes(row.id) && catalogState(ctx, after).requiredConflict)
    return { issue: '같은 이름으로 항상 사용할 스킬은 한 출처만 지정하세요.' };
  if (
    (selection.required.includes(row.id) && !selection.allow.includes(row.id)) ||
    (selection.exclude?.includes(row.id) && selection.allow.includes(row.id))
  )
    return { issue: '이전 사용 방식이 충돌합니다. 해당 기록을 해제하고 다시 지정하세요.' };
  const replace = (id: string) => (id === row.id ? after.id : id);
  return {
    issue: '',
    replacement: {
      allow: selection.allow.map(replace),
      required: selection.required.map(replace),
      exclude: selection.exclude?.map(replace),
    },
  };
}
