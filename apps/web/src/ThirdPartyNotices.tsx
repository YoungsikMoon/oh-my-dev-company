import { useMemo, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import license from '../../../LICENSE?raw';
import data from './thirdParty.json?raw';

type Dependency = {
  kind: string;
  name: string;
  version: string;
  license: string;
  url: string;
  texts: number[];
};
const { packages, scope, texts }: { packages: Dependency[]; scope: string[]; texts: string[] } =
  JSON.parse(data);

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
            <pre key={index} tabIndex={0}>
              {texts[index]}
            </pre>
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
