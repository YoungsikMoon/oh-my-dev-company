import { useMemo, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import license from '../../../LICENSE?raw';
import { useQuery } from '@tanstack/react-query';
import { packages, scope, locations, loaders, type Dependency } from 'virtual:omdc-notices';

function NoticeText({ index }: { index: number }) {
  const [group, slot] = locations[index];
  const query = useQuery({
    queryKey: ['notice-texts', group],
    queryFn: async () => (await loaders[group]()).default,
    staleTime: Infinity,
  });
  if (query.isPending) return <p role="status">고지문을 불러오고 있습니다.</p>;
  if (query.isError)
    return (
      <p role="alert">
        고지문을 불러오지 못했습니다.{' '}
        <button type="button" className="link" onClick={() => void query.refetch()}>
          다시 시도
        </button>
      </p>
    );
  return <pre tabIndex={0}>{query.data[slot]}</pre>;
}

function DependencyNotice({ item }: { item: Dependency }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="about-package" onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary>
        <strong>{item.name}</strong>
        <span>
          {item.kind} · {item.version}
        </span>
        <span>{item.license}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      {expanded && (
        <div>
          {item.url && (
            <p>
              출처 <code>{item.url}</code>
            </p>
          )}
          {item.texts.map((index) => (
            <NoticeText key={index} index={index} />
          ))}
          {!item.texts.length && <p>별도 고지문이 없습니다. 라이선스와 출처를 확인하세요.</p>}
        </div>
      )}
    </details>
  );
}

const pageSize = 40;

export default function ThirdPartyNotices() {
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const results = useMemo(() => {
    const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return packages;
    return packages.filter((item) => {
      const label = [item.name, item.kind, item.version, item.license].join(' ').toLowerCase();
      return terms.every((term) => label.includes(term));
    });
  }, [search]);
  return (
    <div className="about-notices">
      <details>
        <summary>
          앱 라이선스 · MIT
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <pre tabIndex={0}>{license}</pre>
      </details>
      <details>
        <summary>
          오픈소스 목록 범위
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        {scope.map((text, index) => (
          <p key={index}>{text}</p>
        ))}
      </details>
      <div className="about-filter">
        <label>
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            placeholder="이름, 버전, 라이선스 검색"
            aria-label="오픈소스 검색"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(pageSize);
            }}
          />
        </label>
        <span role="status">
          {results.length} / {packages.length}개
        </span>
      </div>
      {results.slice(0, limit).map((item) => (
        <DependencyNotice key={[item.kind, item.name, item.version].join('/')} item={item} />
      ))}
      {!results.length && <p>검색 조건에 맞는 오픈소스가 없습니다.</p>}
      {limit < results.length && (
        <button type="button" className="link" onClick={() => setLimit(limit + pageSize)}>
          {Math.min(pageSize, results.length - limit)}개 더 보기{' '}
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
