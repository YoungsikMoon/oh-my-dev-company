import type { ExecutionDetail } from '../../packages/contracts/index.ts';
import type { KnowledgeMemory } from '../../packages/contracts/knowledge.ts';
import type { Source } from './analysisPolicy.ts';
import { sensitive } from './inventory-files.ts';
import { keywords } from './domainContext.ts';

export type Advisory = Pick<KnowledgeMemory, 'source' | 'text'> & {
  scope: 'project' | 'domain' | 'task';
};

// The loader validates grants and version. Never forward IDs, hidden fields or
// raw history. Drop an excessive entry as a whole to retain its qualifiers.
export function advisoryForLead(rows: Advisory[], domain: { text: string }[], omitted?: number[]) {
  const key = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();
  const known = new Set(domain.map((m) => key(m.text)));
  const notes: Advisory[] = [];
  let bytes = 0;
  for (const { source, scope, text } of rows) {
    if (!text.trim() || sensitive(text)) continue;
    const item = { source, scope, text };
    const size = Buffer.byteLength(JSON.stringify(item));
    if (known.has(key(text)) || bytes + size > 2200 || notes.length >= 3) {
      omitted?.push(Buffer.byteLength(text));
      continue;
    }
    notes.push(item);
    bytes += size;
    known.add(key(text));
  }
  return notes;
}

// Narrow only the history already projected for this domain and task. Do
// not let an employee's handoff fetch new notes or replace required rules.
export function assignedMemories<T extends { text: string; source: string }>(
  candidates: T[],
  eligible: boolean,
  omitted: number[],
  assignment?: string,
  files: string[] = [],
) {
  const terms =
    assignment === undefined
      ? undefined
      : keywords(
          [
            assignment,
            ...files.map((p) =>
              p
                .split('/')
                .at(-1)!
                .replace(/\.[^.]+$/, ''),
            ),
          ].join(' '),
        );
  return candidates.filter(({ text, source }) => {
    // Owner-approved domain guidance remains available to every reviewer.
    if (source === '직접 등록') return true;
    if (eligible && (!terms || [...keywords(text)].some((w) => terms.has(w)))) return true;
    omitted.push(Buffer.byteLength(text));
    return false;
  });
}

export function contextUse(
  files: Source[],
  domain: number,
  notes: Advisory[],
  handoffCount: number,
  omitted: number[] = [],
  lead = true,
) {
  const counts = { owner: 0, verified: 0, inferred: 0, domain };
  for (const note of notes) counts[note.source]++;
  const reasons = [
    ...(domain ? [lead ? '도메인 업무 일치' : '담당 범위 일치'] : []),
    ...(notes.some((n) => n.scope === 'task') ? ['현재 업무에 지정'] : []),
    ...(notes.some((n) => n.scope !== 'task') ? ['업무 또는 파일 일치'] : []),
  ];
  return {
    sourceCount: files.length,
    sourceBytes: files.reduce((n, f) => n + Buffer.byteLength(f.text), 0),
    handoffCount,
    memoryCount: domain + notes.length,
    ...(domain + notes.length && { memorySources: counts, memoryReasons: reasons }),
    ...(omitted.length && {
      excludedMemoryCount: omitted.length,
      excludedMemoryBytes: omitted.reduce((n, bytes) => n + bytes, 0),
    }),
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
