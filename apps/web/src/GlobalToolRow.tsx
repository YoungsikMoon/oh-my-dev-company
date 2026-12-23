import { useId, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { catalogSource, inboxId, type CatalogItem } from '../../../packages/contracts/ai.ts';
import type { CatalogProps } from './AiCatalog';
import { CatalogTools } from './CatalogTools';
import { matchesTool, origin, type Kind } from './catalogModel';
import type { GlobalCatalogInfo } from './globalCatalogModel';

type Common = Extract<CatalogProps, { scope: 'system' }>;
type Condition = {
  label: string;
  matches: (item: CatalogItem, info: GlobalCatalogInfo) => boolean;
};
export function toolFilters(kind: Kind): Condition[] {
  const source: Condition[] = [
    { label: '직접 추가', matches: (item) => !!item.managed },
    { label: 'PC에서 발견', matches: (item) => !item.managed && item.id !== inboxId },
  ];
  if (kind === 'plugin')
    return [
      {
        label: '스킬 포함',
        matches: (_, info) => info.children.some((child) => child.kind === 'skill'),
      },
      {
        label: 'MCP 서버 포함',
        matches: (_, info) => info.children.some((child) => child.kind === 'mcp'),
      },
      { label: '설정 항목 없음', matches: (_, info) => !info.total },
      ...source,
    ];
  return [
    { label: '앱 내장', matches: (item) => item.id === inboxId },
    { label: '연결 확인 가능', matches: (_, info) => info.canVerify },
    { label: '도구 있음', matches: (_, info) => info.total > 0 },
    ...source,
  ];
}

function subtitle(item: CatalogItem, info: GlobalCatalogInfo, parent?: CatalogItem) {
  if (item.kind === 'plugin') {
    const skills = info.children.filter((child) => child.kind === 'skill').length;
    const servers = info.total - skills;
    return [
      item.version,
      skills ? '스킬 ' + skills + '개' : '',
      servers ? 'MCP 서버 ' + servers + '개' : '',
      !info.total && (item.features?.join(' · ') || origin(item)),
    ]
      .filter(Boolean)
      .join(' · ');
  }
  const provider =
    item.id === inboxId
      ? '업무 인계문 조회'
      : parent
        ? [parent.name, parent.version].filter(Boolean).join(' · ')
        : item.managed
          ? item.endpoint
            ? 'HTTP 서버'
            : '앱에 추가됨'
          : catalogSource(item).split(/[\\/]/).pop();
  const usage = info.total
    ? info.canGrant
      ? '도구 ' + info.allowedCount + ' / ' + info.total + '개 허용'
      : '도구 ' + info.total + '개 발견'
    : '';
  return [provider, usage].filter(Boolean).join(' · ');
}

function PluginContents({
  item,
  catalog,
  info,
  search,
}: {
  item: CatalogItem;
  catalog: Common;
  info: GlobalCatalogInfo;
  search: string;
}) {
  const [query, setQuery] = useState(() =>
    search && !matchesTool(item, search) && info.children.some((c) => matchesTool(c, search, item))
      ? search
      : '',
  );
  const filtered = query.trim()
    ? info.children.filter((child) => matchesTool(child, query, item))
    : info.children;
  if (!info.total)
    return <p className="mg-text">이 앱에서 따로 설정할 수 있는 스킬이나 MCP 서버가 없습니다.</p>;
  return (
    <div className="plugin-contents">
      <div className="ai-row">
        <strong>포함된 기능 {filtered.length}개</strong>
        {(info.total > 6 || query) && (
          <input
            type="search"
            aria-label={item.name + ' 포함 기능 검색'}
            placeholder="포함된 기능 검색"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
      </div>
      {filtered.length ? (
        <div className="plugin-features">
          {filtered.map((child) => {
            const selected = catalog.data.system.allow.includes(child.id);
            const server = child.kind === 'mcp' && catalog.info.get(child.id);
            const label = selected ? '허용' : server && !server.canGrant ? server.status : '미허용';
            return (
              <button
                key={child.id}
                type="button"
                onClick={() => catalog.openItem(child)}
                aria-label={child.name + ' 설정 보기 · ' + label}
              >
                <small>{child.kind === 'skill' ? '스킬' : 'MCP 서버'}</small>
                <span>{child.name}</span>
                <small>{label}</small>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      ) : (
        <p>일치하는 기능이 없습니다.</p>
      )}
    </div>
  );
}

type Props = {
  catalog: Common;
  item: CatalogItem;
  info: GlobalCatalogInfo;
  parent?: CatalogItem;
  search: string;
  choose: (id: string, selected: boolean) => void;
  remaining: number;
};

export function GlobalToolRow({ catalog, item, info, parent, search, choose, remaining }: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const plugin = item.kind === 'plugin';
  const allow = catalog.data.system.allow;
  const selected = allow.includes(item.id);
  const label = subtitle(item, info, parent);
  const title = [item.name, label].filter(Boolean).join(' · ');
  const source = catalogSource(item);
  const internal = item.id === inboxId;
  const legacy = selected && !info.canGrant;
  return (
    <>
      <div className="global-tool-line">
        <button
          type="button"
          className="catalog-toggle"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight size={15} aria-hidden="true" />
          <span>
            <strong>{item.name}</strong>
            <small>{label}</small>
          </span>
          <span className="tool-state" data-tone={info.tone}>
            {info.status}
          </span>
        </button>
        {(info.canVerify || info.canGrant || legacy) && (
          <div className="global-tool-actions">
            {info.canVerify && (
              <button
                type="button"
                className="link"
                disabled={catalog.locked}
                aria-label={title + (item.verified ? ' 다시 확인' : ' 연결 확인')}
                onClick={() => catalog.manage('verify', item)}
              >
                {item.verified ? '다시 확인' : '연결 확인'}
              </button>
            )}
            {(info.canGrant || legacy) && (
              <label className="catalog-grant">
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={!selected && !remaining}
                  aria-label={
                    item.name + ' · ' + source + (plugin ? ' 기존 선택 해제' : ' 서버 허용')
                  }
                  onChange={(e) => {
                    choose(item.id, e.target.checked);
                    if (e.target.checked && info.total) setOpen(true);
                  }}
                />
                {legacy ? '기존 선택 해제' : '허용'}
              </label>
            )}
          </div>
        )}
      </div>
      <div id={id} hidden={!open} className="catalog-details tool-details">
        {open && (
          <>
            {plugin && (
              <PluginContents
                item={item}
                catalog={catalog}
                info={info}
                search={search}
                key={search}
              />
            )}
            <dl>
              {item.managed && item.description && (
                <>
                  <dt>설명</dt>
                  <dd>{item.description}</dd>
                </>
              )}
              {item.endpoint && (
                <>
                  <dt>서버 주소</dt>
                  <dd>{item.endpoint}</dd>
                </>
              )}
              {item.verified && (
                <>
                  <dt>마지막 확인</dt>
                  <dd>{new Date(item.verified.at).toLocaleString('ko-KR')}</dd>
                </>
              )}
              {plugin && !!item.features?.length && (
                <>
                  <dt>등록 정보</dt>
                  <dd>{item.features.join(' · ')}</dd>
                </>
              )}
              <dt>출처</dt>
              <dd>{source}</dd>
              {!internal && !item.managed && (
                <>
                  <dt>PC 설정</dt>
                  <dd>
                    {item.enabled === undefined
                      ? '활성 여부 미확인'
                      : item.enabled
                        ? '활성'
                        : '비활성'}
                  </dd>
                </>
              )}
            </dl>
            {!plugin && (
              <>
                {!internal && !item.managed && (
                  <p className="mg-text">
                    PC에서 발견한 설정입니다. 실제 연결과 인증은 확인하지 않았습니다. 사용하려면
                    신뢰하는 HTTP 서버 주소를 ‘MCP 서버 추가’에서 등록하세요.
                  </p>
                )}
                {item.verified && !info.total && (
                  <p className="mg-text">지원하는 읽기 전용 도구가 없습니다.</p>
                )}
                {info.total > 0 && (
                  <div className="tool-options">
                    <strong>
                      {info.canGrant ? '도구 선택' : '발견된 도구'} · {info.total}개
                    </strong>
                    <CatalogTools
                      item={item}
                      catalog={catalog}
                      allow={allow}
                      remaining={remaining}
                      choose={choose}
                      inline={info}
                    />
                  </div>
                )}
              </>
            )}
            {item.managed && !item.pluginId && (
              <button
                className="link"
                type="button"
                aria-label={item.name + ' 삭제'}
                disabled={catalog.locked}
                onClick={() => catalog.manage('remove', item)}
              >
                앱에서 삭제
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}
