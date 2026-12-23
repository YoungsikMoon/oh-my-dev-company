export type Release = {
  version: string;
  date?: string;
  status: '미공개' | '공개';
  changes: { title: string; description: string }[];
};

function order(version: string) {
  const [core, preview] = version.split('-');
  const [channel, sequence] = preview?.split('.') ?? ['stable', '0'];
  return [
    ...core.split('.').map(Number),
    ['alpha', 'beta', 'rc', 'stable'].indexOf(channel),
    Number(sequence),
  ];
}

function newer(first: string, second: string) {
  const a = order(first);
  const b = order(second);
  const index = a.findIndex((n, i) => n !== b[i]);
  return index !== -1 && a[index] > b[index];
}

// The on-disk Korean changelog is also the source for the offline app view.
export function readReleases(markdown: string): Release[] {
  const releases: Release[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith('## ')) {
      const heading =
        /^## (\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?) \((?:(\d{4}-\d{2}-\d{2}) · )?(미공개|공개)\)$/.exec(
          line,
        );
      if (!heading || /(?:^|[.])0\d/.test(heading[1])) {
        throw new Error('업데이트 기록의 버전과 날짜 형식을 확인하세요. ' + line);
      }
      const [, version, date, status] = heading;
      const previous = releases.at(-1);
      if (previous && !newer(previous.version, version)) {
        throw new Error('버전은 중복 없이 최신순으로 작성하세요. ' + version);
      }
      if (
        (status === '공개' && !date) ||
        (date &&
          (!Number.isFinite(Date.parse(date)) ||
            new Date(date).toISOString().slice(0, 10) !== date))
      ) {
        throw new Error('업데이트 날짜를 확인하세요. ' + version);
      }
      releases.push({ version, date, status: status as Release['status'], changes: [] });
      continue;
    }
    const current = releases.at(-1);
    if (!current) continue;
    const change = /^- \*\*([^*]+)\*\* (.+)$/.exec(line);
    if (!change || !/[가-힣]/.test(change[2]))
      throw new Error('한국어 변경 내용을 확인하세요. ' + line);
    current.changes.push({ title: change[1], description: change[2] });
  }
  if (!releases.length || releases.some((item) => !item.changes.length)) {
    throw new Error('버전마다 한 가지 이상의 변경 내용을 작성하세요.');
  }
  return releases;
}
