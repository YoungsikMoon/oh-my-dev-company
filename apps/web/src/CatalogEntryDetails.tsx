import { catalogSource, inboxId, type CatalogItem } from '../../../packages/contracts/ai.ts';
import { skillLabels } from '../../../packages/contracts/skillAvailability.ts';
import type { CatalogProps } from './AiCatalog';
import { catalogState, kinds, origin, type CatalogPreferences } from './catalogModel';
import type { SkillInfo } from './skillCatalog';
import { SkillBadge } from './SkillOverview';

export function CatalogSource({
  item,
  plugin,
  members,
  skill,
}: {
  item: CatalogItem;
  plugin?: CatalogItem;
  members: string[];
  skill?: SkillInfo;
}) {
  const kind = kinds[item.kind];
  const description = item.description || kind.description;
  const version = skill?.version ?? item.version;
  return (
    <div className="catalog-summary">
      <div className="catalog-item-title">
        <strong>{item.name}</strong>
        {skill && <SkillBadge status={skill.status} />}
      </div>
      <p className="ai-description">{description}</p>
      <div className="catalog-origin">
        {kind.label} · {origin(item)}
        {plugin && ' · ' + plugin.name}
        {version && ' · ' + version}
        {item.verified && ' · 연결 확인됨'}
      </div>
      {!!members.length && <small>직원별 지정 · {members.join(', ')}</small>}
      <details>
        <summary>사용 예시와 출처</summary>
        {skill?.status === 'ready' && (
          <p>
            {skill.reason} {skill.action}
          </p>
        )}
        {!skill && (
          <p>
            {item.id === inboxId ? '다음 직원에게 앞선 업무의 인계문을 전달합니다.' : kind.example}
          </p>
        )}
        <small>출처 · {catalogSource(item)}</small>
        {item.endpoint && <small>외부 서버 주소 · {item.endpoint}</small>}
        {item.verified && (
          <small>도구 목록 확인 · {new Date(item.verified.at).toLocaleString('ko-KR')}</small>
        )}
        {!!item.dependencies?.length && <small>필요한 MCP · {item.dependencies.join(', ')}</small>}
        {!!item.features?.length && <small>포함 기능 · {item.features.join(', ')}</small>}
        {!item.managed && item.id !== inboxId && (
          <small>
            PC 설정 ·{' '}
            {item.enabled === undefined ? '활성 여부 미확인' : item.enabled ? '활성' : '비활성'}
          </small>
        )}
      </details>
    </div>
  );
}

export function CatalogIssue({
  item,
  local,
  issue,
  needsSetup,
}: {
  item: CatalogItem;
  local?: Exclude<CatalogProps, { scope: 'system' }>;
  issue: string;
  needsSetup: boolean;
}) {
  return (
    <div className="catalog-reason">
      <span>{issue}</span>
      {local && needsSetup && (!item.managed || !item.endpoint) && local.add && (
        <button
          type="button"
          className="link"
          disabled={local.locked}
          onClick={() => local.add?.('mcp')}
        >
          HTTP 서버 추가
        </button>
      )}
      {local && needsSetup && item.managed && item.endpoint && local.openGlobal && (
        <button
          type="button"
          className="link"
          disabled={local.locked}
          onClick={() => local.openGlobal?.('mcp')}
        >
          서버 연결 확인하기
        </button>
      )}
      {local?.openGlobal &&
        !needsSetup &&
        !item.projectId &&
        !local.data.system.allow.includes(item.id) &&
        item.kind !== 'plugin' && (
          <button
            type="button"
            className="link"
            disabled={local.locked}
            onClick={() => local.openGlobal?.(item.kind)}
          >
            공통 설정 확인
          </button>
        )}
      {local?.scope === 'member' &&
        local.editProject &&
        !needsSetup &&
        item.kind !== 'plugin' &&
        !local.data.project.allow.includes(item.id) && (
          <button type="button" className="link" onClick={local.editProject}>
            프로젝트 허용 확인
          </button>
        )}
    </div>
  );
}

export function PluginContents({
  item,
  items,
  catalog,
  skills,
  preferences,
  reveal,
}: {
  item: CatalogItem;
  items: CatalogItem[];
  catalog: CatalogProps;
  skills: ReadonlyMap<string, SkillInfo>;
  preferences: CatalogPreferences;
  reveal: (item: CatalogItem) => void;
}) {
  const children = items.filter((entry) => entry.pluginId === item.id);
  return children.length ? (
    <details className="catalog-plugin">
      <summary>포함된 기능 {children.length}개 확인</summary>
      <p>일괄 실행되지 않습니다. 각 기능의 출처와 권한을 검토하세요.</p>
      {children.map((child) => (
        <div key={child.id} className="catalog-tool-line">
          <span>
            {kinds[child.kind].label} · {child.name}
            {child.kind === 'skill' && ' · ' + skillLabels[skills.get(child.id)!.status]} ·{' '}
            {catalogState(catalog, child, preferences).status}
          </span>
          {catalog.scope !== 'system' ? (
            <button className="link" type="button" onClick={() => reveal(child)}>
              {child.name} 설정 보기
            </button>
          ) : (
            <small>{kinds[child.kind].label} 메뉴에서 설정</small>
          )}
        </div>
      ))}
    </details>
  ) : (
    <small>확인한 구성 항목이 없습니다. 플러그인에서 스킬이나 서버 설정을 가져오세요.</small>
  );
}
