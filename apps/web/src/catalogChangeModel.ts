import { t } from './i18n.ts';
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
  assignmentCode: 'required' | 'off' | 'optional';
  assignment: string;
}

function usageLabel(code: ChangeRow['assignmentCode']) {
  return code === 'required'
    ? t('tools.catalogEntryAlwaysUse')
    : code === 'off'
      ? t('tools.catalogEntryDonTUse')
      : t('tools.allowUse');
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
  const assignment = (id: string): ChangeRow['assignmentCode'] =>
    selection.required.includes(id)
      ? 'required'
      : selection.exclude?.includes(id)
        ? 'off'
        : 'optional';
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
          assignmentCode: assignment(afterId),
          assignment: usageLabel(assignment(afterId)),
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
        before?.kind ?? (use !== 'optional' ? 'skill' : id.includes('#') ? 'mcp' : 'unknown');
      const status = record?.status === 'retained' || !record ? 'missing' : record.status;
      rows.push({
        id,
        kind,
        before,
        after: current(record?.afterId),
        status,
        assignmentCode: use,
        assignment: usageLabel(use),
      });
    }
  }
  return { rows, pending, history, selection, ids };
}

export function visibleChanges(rows: ChangeRow[], kind: ChangeKind | 'any') {
  return rows.filter((row) => row.kind === kind || (kind === 'any' && row.kind !== 'unknown'));
}

export function bulkRemovable(rows: ChangeRow[]) {
  return rows.filter((entry) => entry.status === 'missing' && entry.assignmentCode === 'optional');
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
    return { issue: t('tools.theChangedItemIsNoLongerIn') };
  if (
    current.before?.kind !== 'skill' ||
    after.kind !== 'skill' ||
    current.before.projectId !== after.projectId
  )
    return { issue: t('tools.assignmentsCanOnlyMoveBetweenSkillsIn') };
  if (ids.has(after.id))
    return {
      issue: t('tools.theNewSkillAlreadyHasASeparate'),
    };
  if (
    rows.some(
      (entry) => entry.id !== row.id && entry.after?.id === after.id && entry.status === 'review',
    )
  )
    return { issue: t('tools.multipleAssignmentsReferToTheSameSkill') };
  const issue = itemIssue(ctx, after);
  if (issue) return { issue };
  if (selection.required.includes(row.id) && catalogState(ctx, after).requiredConflict)
    return { issue: t('tools.setOnlyOneSourcePerSkillName') };
  if (
    (selection.required.includes(row.id) && !selection.allow.includes(row.id)) ||
    (selection.exclude?.includes(row.id) && selection.allow.includes(row.id))
  )
    return { issue: t('tools.previousUsageSettingsConflictRemoveTheRecord') };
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
