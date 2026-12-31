import { t as tr } from './i18n.ts';
type DiffLine = {
  kind: 'added' | 'removed' | 'context' | 'notice';
  before?: number;
  after?: number;
  text: string;
};
export type ReviewFile = {
  path: string;
  movedFrom?: string;
  created: boolean;
  deleted: boolean;
  added: number;
  removed: number;
  hunks: { header: string; lines: DiffLine[] }[];
};

// This is a display parser only. Accepting a deletion here grants no file access
// or additional edit rights to the isolated workspace.
// Never present a partial summary when a header or a hunk is unrecognised.
export function parseReviewDiff(raw: string, moves?: { from: string; to: string }[]) {
  const lines = raw.split('\n');
  if (lines.pop() !== '' || !lines.length || lines.length > 4096) return null;
  const files: ReviewFile[] = [];
  let index = 0;
  while (index < lines.length) {
    const header = lines[index++];
    const created = lines[index] === 'new file mode 100644';
    const deleted = /^deleted file mode 100(?:644|755)$/.test(lines[index]);
    if (created || deleted) index++;
    const hashLine = created
      ? /^index 0{40}\.\.[a-f0-9]{40}$/
      : deleted
        ? /^index [a-f0-9]{40}\.\.0{40}$/
        : /^index [a-f0-9]{40}\.\.[a-f0-9]{40} 100(?:644|755)$/;
    if (!hashLine.test(lines[index++])) return null;
    const oldHeader = lines[index++];
    const newHeader = lines[index++];
    const path = deleted
      ? /^--- a\/([^\x00-\x1f\x7f]+)\t?$/.exec(oldHeader)?.[1]
      : /^\+\+\+ b\/([^\x00-\x1f\x7f]+)\t?$/.exec(newHeader)?.[1];
    if (!path || header !== 'diff --git a/' + path + ' b/' + path) return null;
    const expected = created ? '--- /dev/null' : '--- a/' + path;
    if (oldHeader !== expected && oldHeader !== expected + '\t') return null;
    if (deleted && newHeader !== '+++ /dev/null') return null;
    const file: ReviewFile = { path, created, deleted, added: 0, removed: 0, hunks: [] };
    while (lines[index]?.startsWith('@@')) {
      const marker = lines[index++];
      const hunk = /^@@ -(\d{1,9})(?:,(\d{1,9}))? \+(\d{1,9})(?:,(\d{1,9}))? @@(?: .*)?$/.exec(
        marker,
      );
      if (!hunk) return null;
      let before = Number(hunk[1]),
        after = Number(hunk[3]);
      const left = Number(hunk[2] ?? 1),
        right = Number(hunk[4] ?? 1);
      if (created && (before || left || after !== 1 || file.hunks.length)) return null;
      if (deleted && (after || right || before !== 1 || file.hunks.length)) return null;
      if ((!before && left) || (!after && right) || !(left || right)) return null;
      const oldEnd = before + left,
        newEnd = after + right;
      const rows: DiffLine[] = [];
      while (before < oldEnd || after < newEnd) {
        const text = lines[index++];
        switch (text?.[0]) {
          case '+':
            file.added++;
            rows.push({ kind: 'added', after: after++, text });
            break;
          case '-':
            file.removed++;
            rows.push({ kind: 'removed', before: before++, text });
            break;
          case ' ':
            rows.push({ kind: 'context', before: before++, after: after++, text });
            break;
          default:
            return null;
        }
        if (before > oldEnd || after > newEnd) return null;
        if (lines[index] === '\\ No newline at end of file') {
          rows.push({ kind: 'notice', text: tr('delivery.noNewlineAtEndOfFile') });
          index++;
        }
      }
      file.hunks.push({ header: marker, lines: rows });
    }
    if (!(file.added || file.removed)) return null;
    files.push(file);
  }
  // Git records moves here as a deletion and a creation. Pair only the exact
  // endpoints approved in the delivery manifest, keeping both original hunks.
  for (const { from, to } of moves ?? []) {
    const source = files.find((file) => file.deleted && file.path === from);
    const target = files.find((file) => file.created && file.path === to);
    if (!source || !target) continue;
    target.movedFrom = from;
    target.created = false;
    target.removed = source.removed;
    target.hunks.unshift(...source.hunks);
    files.splice(files.indexOf(source), 1);
  }
  return {
    files,
    added: files.reduce((sum, f) => sum + f.added, 0),
    removed: files.reduce((sum, f) => sum + f.removed, 0),
  };
}

// Pair each consecutive replacement block without shifting later context.
export function splitHunk(lines: DiffLine[]) {
  const rows: { left?: DiffLine; right?: DiffLine }[] = [];
  let left: DiffLine[] = [];
  let right: DiffLine[] = [];
  function flush() {
    for (let i = 0; i < Math.max(left.length, right.length); i++)
      rows.push({ left: left[i], right: right[i] });
    left = [];
    right = [];
  }
  let previous: DiffLine | undefined;
  for (const line of lines) {
    if (line.kind === 'context') {
      flush();
      rows.push({ left: line, right: line });
    } else if (line.kind === 'notice') {
      if (previous?.kind !== 'added') left.push(line);
      if (previous?.kind !== 'removed') right.push(line);
    } else {
      if (line.kind === 'removed' && right.length) flush();
      (line.kind === 'removed' ? left : right).push(line);
    }
    previous = line;
  }
  flush();
  return rows;
}

// A passed regression often includes "변경 전 실패"; only the result prefix is decisive.
export function checkTone(
  message: string,
  status?: import('../../../packages/contracts/index.ts').CheckStatus,
) {
  if (status === 'failed') return 'failed';
  if (status === 'unverified') return 'partial';
  const incomplete = /비교 불가|unable to compare|could not compare|prevented comparison/i.test(
    message,
  );
  if (status === 'passed') return incomplete ? 'partial' : 'passed';
  if (/^(?:실패|미달|Failed|Below target) · /.test(message)) return 'failed';
  if (!/^(?:통과|Passed) · /.test(message) || incomplete) return 'partial';
  return 'passed';
}

export function checkTotals(
  checks: string[],
  statuses?: import('../../../packages/contracts/index.ts').CheckStatus[],
) {
  const totals = { passed: 0, partial: 0, failed: 0 };
  checks.forEach((line, i) => totals[checkTone(line, statuses?.[i])]++);
  return totals;
}

export function fileLabel(path: string) {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const name = path.slice(slash + 1);
  // Only standard file formats and naming conventions, never inferred features.
  const role = /(?:[.](?:test|spec)[.][cm]?[jt]sx?|_test[.](?:go|py)|^test_.+[.]py)$/i.test(name)
    ? tr('delivery.testFile')
    : /[.](?:css|scss|less)$/i.test(name)
      ? tr('delivery.styleFile')
      : /[.](?:md|mdx|rst)$/i.test(name)
        ? tr('delivery.documentFile')
        : '';
  return { name, folder: slash < 0 ? '' : path.slice(0, slash), role };
}
