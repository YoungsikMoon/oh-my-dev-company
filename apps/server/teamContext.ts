import type { ExecutionDetail } from '../../packages/contracts/index.ts';
import type { KnowledgeMemory } from '../../packages/contracts/knowledge.ts';
import type { Source } from './analysisPolicy.ts';
import { sensitive } from './inventory-files.ts';

export type Advisory = Pick<KnowledgeMemory, 'source' | 'text'> & {
  scope: 'project' | 'domain' | 'task';
};

// The loader validates grants and version. Never forward IDs, hidden fields or
// raw history. Drop an excessive entry as a whole to retain its qualifiers.
export function advisoryForLead(rows: Advisory[], domain: { text: string }[]) {
  const known = new Set(domain.map((m) => m.text.trim()));
  const notes: Advisory[] = [];
  let bytes = 0;
  for (const { source, scope, text } of rows) {
    if (!text.trim() || sensitive(text) || known.has(text.trim())) continue;
    const item = { source, scope, text };
    const size = Buffer.byteLength(JSON.stringify(item));
    if (bytes + size > 2200) continue;
    notes.push(item);
    bytes += size;
    known.add(text.trim());
    if (notes.length === 3) break;
  }
  return notes;
}

export function contextUse(
  files: Source[],
  domain: number,
  notes: Advisory[],
  handoffCount: number,
) {
  const counts = { owner: 0, verified: 0, inferred: 0, domain };
  for (const note of notes) counts[note.source]++;
  return {
    sourceCount: files.length,
    sourceBytes: files.reduce((n, f) => n + Buffer.byteLength(f.text), 0),
    handoffCount,
    memoryCount: domain + notes.length,
    ...(domain + notes.length && { memorySources: counts }),
    savedBytes: 0,
  };
}

// Deduplicate within a single trust category and a single turn only. Each label
// is preserved. Never merge owner directives with retrieved text or different
// sources of authority. Byte savings exclude unrelated prompt wording changes.
export function distinctBodies<T extends { text: string }>(
  rows: T[],
  usage: NonNullable<ExecutionDetail['contextUse']>,
) {
  const seen = new Map<string, number>();
  return rows.map((row, index) => {
    const { text, ...label } = row;
    const first = seen.get(text);
    if (first === undefined) {
      seen.set(text, index + 1);
      return row;
    }
    const ref = { ...label, text: '이 목록의 ' + first + '번째 항목과 동일' };
    const bytes = Buffer.byteLength(JSON.stringify(row)) - Buffer.byteLength(JSON.stringify(ref));
    if (bytes <= 0) return row;
    usage.savedBytes += bytes;
    return ref;
  });
}

// ownerGoal() emits the numbered criteria once unless the approved instruction
// already starts with that block. Never match on substrings or edited criteria.
export function otherCriteria(
  criteria: string | undefined,
  goal: { objective?: string; criteria?: string[] } | undefined,
  usage: NonNullable<ExecutionDetail['contextUse']>,
) {
  if (!criteria) return {};
  if (!goal?.objective || !goal.criteria?.length || criteria !== goal.criteria.join('\n'))
    return { criteria };
  usage.savedBytes += Buffer.byteLength(JSON.stringify({ criteria })) - 1;
  return {};
}
