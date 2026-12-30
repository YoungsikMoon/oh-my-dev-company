import { counter, t as tr } from './i18n.ts';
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
  if (query.isPending) return <p role="status">{tr('desk.loadingNotices')}</p>;
  if (query.isError)
    return (
      <p role="alert">
        {tr('desk.couldntLoadNotices')}{' '}
        <button type="button" className="link" onClick={() => void query.refetch()}>
          {tr('desk.retry')}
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
              {tr('desk.source')} <code>{item.url}</code>
            </p>
          )}
          {item.texts.map((index) => (
            <NoticeText key={index} index={index} />
          ))}
          {!item.texts.length && <p>{tr('desk.noSeparateNoticeCheckTheLicenseAndSource')}</p>}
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
          {tr('desk.appLicenseMit')}
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <pre tabIndex={0}>{license}</pre>
      </details>
      <details>
        <summary>
          {tr('desk.openSourceScope')}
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
            placeholder={tr('desk.searchNamesVersionsOrLicenses')}
            aria-label={tr('desk.searchOpenSource')}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(pageSize);
            }}
          />
        </label>
        <span role="status">
          {results.length} / {packages.length}
          {counter('items')}
        </span>
      </div>
      {results.slice(0, limit).map((item) => (
        <DependencyNotice key={[item.kind, item.name, item.version].join('/')} item={item} />
      ))}
      {!results.length && <p>{tr('desk.noMatchingPackages')}</p>}
      {limit < results.length && (
        <button type="button" className="link" onClick={() => setLimit(limit + pageSize)}>
          {Math.min(pageSize, results.length - limit)}
          {tr('chat.more')} <ChevronDown size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
