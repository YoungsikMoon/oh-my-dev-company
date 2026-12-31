import { t } from './i18n.ts';

// A standalone mixed hex token is ambiguous. Only compact an entire ID list,
// a labeled revision or a transition. Never look up a revision from prose.
const hex = '[0-9a-f]{7,12}|[0-9a-f]{40}|[0-9a-f]{64}';
const id = '(?:' + hex + ')';
const list = new RegExp(
  '(?<![\\w./#@-])' + id + '(?:[ \\t]*[·,][ \\t]*' + id + ')+(?![\\w/-]|\\.\\w)',
  'gi',
);
const isolated = new RegExp('^' + id + '$', 'i');
const chain = new RegExp(
  '^(?:(?:기준|base|head) +)?' +
    id +
    '(?: *(?:→|->) *(?:(?:최종|final|head|\\d+차) +)?' +
    id +
    ')+(?:[.]|$)',
  'i',
);
const labeled = new RegExp(
  '(커밋|기준|최종|버전|\\bcommit|\\bbase|\\bhead|\\bsha|\\brevision|\\bfinal|\\d+차|→|->)([ :#]+)(' +
    id +
    ')(?![\\w/-]|\\.\\w)',
  'gi',
);
const mixed = (item: string) => /[0-9]/.test(item) && /[a-f]/i.test(item);
export function readableText(raw: string) {
  const ids = new Set<string>();
  const remember = (values: string[]) => {
    for (const value of values) ids.add(value);
    return t(values.length > 1 ? 'tasks.idsLabel' : 'tasks.idLabel', { total: values.length });
  };
  let fence = '';
  const text = raw
    .split('\n')
    .map((line) => {
      const marker = line.trimStart().match(/^(?:`{3,}|~{3,})/)?.[0];
      if (marker) {
        if (!fence) fence = marker;
        else if (marker.startsWith(fence)) fence = '';
        return line;
      }
      if (fence || !/[a-f0-9]{7}/i.test(line)) return line;
      // Leave commands, paths, links, table data, inline code and checksums intact.
      if (/^\s*(?:\||\$ |git |https?:|SHA-?256\b)|`|\]\(/i.test(line)) return line;
      const item = line.trim().replace(/^[-*•] /, '');
      const revisions = item.match(chain)?.[0];
      if (revisions) {
        const values = revisions.match(new RegExp(id, 'gi')) ?? [];
        if (values.every(mixed)) {
          const label = remember(values);
          const tail = item.slice(revisions.length).trim();
          return line.replace(item, tail || label);
        }
      }
      if (isolated.test(item) && mixed(item)) return line.replace(item, remember([item]));
      return line
        .replace(list, (group) => {
          const values = group.split(/\s*[·,]\s*/);
          return values.every(mixed) ? remember(values) : group;
        })
        .replace(labeled, (token, label, spaces, value) =>
          mixed(value) ? label + spaces + remember([value]) : token,
        );
    })
    .join('\n');
  return { text, ids: [...ids] };
}

// Preserve real check codes, counters, paths and text. This warning only points
// to a note in a submitted report. It never determines a task's status.
export function cautions(body: string) {
  return body
    .split(/\r?\n/)
    .filter((line) =>
      /실패|보류|미검증|미확인|확인하지 못|불확실|위험|주의|누락|승인 필요|\b(?:fail(?:ed|ure|ures)?|pending|risk|unverified|not (?:verified|tested)|skipped|warning|incomplete)\b/i.test(
        line,
      ),
    );
}
