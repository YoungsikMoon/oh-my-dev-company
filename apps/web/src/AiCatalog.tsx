import { Library } from 'lucide-react';
import {
  catalogLimits,
  type AiGlobalSettings,
  type AiMember,
  type AiSettingsData,
  type CatalogItem,
  type McpValues,
} from '../../../packages/contracts/ai.ts';
import type { Project, Role } from '../../../packages/contracts/index.ts';
import { canRunSkill } from '../../../packages/contracts/skillRun.ts';
import { CatalogChanges } from './CatalogChanges';
import { CatalogControls } from './CatalogControls';
import { CatalogEntry } from './CatalogEntry';
import { CatalogGuidance } from './CatalogGuidance';
import { kinds, type Kind } from './catalogModel';
import type { GlobalCatalogInfo } from './globalCatalogModel';
import { GlobalToolRow } from './GlobalToolRow';
import { catalogAllowance, grantableSkills } from './skillChoices';
import { useCatalogBrowser } from './useCatalogBrowser';
import './catalog.css';
import './globalSkills.css';

export type CatalogProps = {
  change: (value: Pick<AiMember, 'allow' | 'required' | 'exclude'>) => void;
} & (
  | {
      scope: 'system';
      data: AiGlobalSettings;
      kind: Kind;
      info: ReadonlyMap<string, GlobalCatalogInfo>;
      revealId?: string;
      openItem: (item: CatalogItem) => void;
      locked: boolean;
      manage: (action: 'remove' | 'verify', item: CatalogItem) => void;
    }
  | {
      scope: 'project' | 'member';
      data: AiSettingsData;
      role: Role;
      project?: Project;
      revealId?: string;
      dirty?: boolean;
      locked?: boolean;
      apply?: (item: CatalogItem, tool?: string) => void;
      openGlobal?: (kind: Kind) => void;
      add?: (kind: Kind, sample?: string) => void;
      editMember?: (role: Role) => void;
      editProject?: () => void;
      onValues: (values: McpValues) => void;
    }
);

export function AiCatalog(props: CatalogProps) {
  const { scope, change } = props;
  const local = props.scope !== 'system' ? props : undefined;
  const { system, inventory } = props.data;
  const {
    controls,
    entries,
    tools,
    condition,
    byId,
    changes,
    reviews,
    exceptions,
    onlyExceptions,
    changeExceptions,
    results,
    search,
    showAll,
    focusId,
    target,
    pagination: { current, pages, setPage, visible },
  } = useCatalogBrowser(props);
  const { kind, mode, filtering, changeToolFilter, reset } = controls;
  const { global: common, member, expanded, recommended } = controls.overview;
  const { items, skills, allow, required, exclude, reveal } = entries;
  const grantable =
    !member && kind === 'skill'
      ? grantableSkills(
          results.filter((item) => !changes.pending.has(item.id)),
          allow,
          scope === 'project' ? system.allow : undefined,
          items,
        )
      : [];
  const { limit, remaining, add } = catalogAllowance(allow, member);
  const bulkAllow = grantable.length ? add(grantable) : null;
  const scopeName =
    local?.scope === 'member'
      ? (local.project?.members.find((m) => m.role === local.role)?.name ?? '선택한 직원')
      : local
        ? '이 프로젝트'
        : '모든 프로젝트';

  function choose(id: string, selected: boolean) {
    if (selected && skills.get(id)?.status === 'blocked' && (member || !canRunSkill(byId.get(id)!)))
      return;
    const removeTools = !selected && byId.get(id)?.kind === 'mcp';
    const next = selected
      ? add([id])
      : allow.filter((key) => key !== id && !(removeTools && key.startsWith(id + '#')));
    if (!next) return;
    change({
      allow: next,
      required: required.filter((key) => key !== id),
      exclude: exclude.filter((key) => key !== id),
    });
  }
  return (
    <section className="catalog-panel">
      {!common && (
        <h2>
          <Library size={17} />
          {kind === 'any' ? '도구 및 스킬' : kinds[kind].label}
          <span className="tag">{scopeName}</span>
        </h2>
      )}
      <CatalogControls {...controls} />
      {local && (
        <CatalogGuidance
          {...{
            local,
            kind,
            recommended,
            filtering,
            expanded,
            items,
            skills,
            changes,
            choose,
            reveal,
          }}
        />
      )}
      {scope === 'system' && !inventory && allow.length > 0 && (
        <p className="ai-note">
          이전에 허용한 항목은 유지됩니다. 설치된 도구를 검색하면 현재 목록과 대조할 수 있습니다.
        </p>
      )}
      <CatalogChanges
        ctx={props}
        kind={kind}
        rows={changes.rows}
        scopeName={scopeName}
        change={change}
      />
      {!remaining && (
        <p className="ai-warn" role="status">
          스킬과 서버, 도구 합계 {limit}개를 허용했습니다. 항목을 추가하려면 기존 허용을 해제하세요.
        </p>
      )}
      {exceptions && (
        <label className="ai-check">
          <input
            type="checkbox"
            checked={onlyExceptions}
            onChange={(e) => changeExceptions(e.target.checked)}
          />
          직접 지정·제외만
        </label>
      )}
      {member && exclude.length >= catalogLimits.exclude && (
        <p className="ai-warn">
          사용 안 함은 최대 {catalogLimits.exclude}개입니다. 기존 항목에서 지정을 해제하세요.
        </p>
      )}
      {!!grantable.length && !common && (
        <div className="ai-bulk">
          <button
            type="button"
            className="outline"
            disabled={!bulkAllow}
            onClick={() => bulkAllow && change({ allow: bulkAllow, required })}
          >
            사용 가능한 스킬 {grantable.length}개 추가 허용
          </button>
          <small>
            {bulkAllow
              ? '목록의 모든 페이지에 적용합니다. 같은 이름은 한 출처만 허용하며 저장 전 해제할 수 있습니다.'
              : '더 허용할 수 있는 항목은 ' + remaining + '개입니다. 검색 범위를 좁히세요.'}
          </small>
        </div>
      )}
      {common && (
        <div className="skill-list-meta">
          <span role="status">
            {filtering || condition || search || mode !== 'all' ? '검색 결과' : '전체'}{' '}
            {results.length}개
          </span>
          {condition && (
            <button type="button" className="link" onClick={() => changeToolFilter('')}>
              {condition.label} 필터 해제
            </button>
          )}
          {!!grantable.length && (
            <details>
              <summary>추가 허용 가능한 스킬 {grantable.length}개</summary>
              <p>
                {bulkAllow
                  ? '검색 결과의 모든 페이지에 적용합니다. 같은 이름은 한 출처만 허용하며 저장 전 해제할 수 있습니다.'
                  : '더 허용할 수 있는 항목은 ' + remaining + '개입니다. 검색 범위를 좁히세요.'}
              </p>
              <button
                type="button"
                className="outline"
                disabled={!bulkAllow}
                onClick={() => bulkAllow && change({ allow: bulkAllow, required })}
              >
                {grantable.length}개 일괄 허용
              </button>
            </details>
          )}
        </div>
      )}
      {!results.length ? (
        <div className="ai-note">
          {condition
            ? '선택한 필터에 맞는 항목이 없습니다.'
            : filtering
              ? '선택한 스킬 필터에 맞는 항목이 없습니다.'
              : search
                ? '일치하는 항목이 없습니다.'
                : mode === 'active'
                  ? '이 범위에서 사용하도록 설정한 항목이 없습니다.'
                  : mode === 'inactive'
                    ? tools
                      ? '허용하지 않은 항목이 없습니다.'
                      : '모든 스킬을 허용했습니다.'
                    : '기본 업무에는 추가 도구가 필요 없습니다. 위에서 항목을 추가하거나 PC에서 검색하세요.'}
          {(search ||
            condition ||
            filtering ||
            mode !== 'all' ||
            onlyExceptions ||
            (local && kind !== 'any')) && (
            <button type="button" className="link" onClick={showAll}>
              전체 목록 보기
            </button>
          )}
        </div>
      ) : (
        <>
          {!common && (
            <div className="catalog-result" role="status">
              <strong>{results.length}개 항목</strong>
              {mode === 'active'
                ? '허용하거나 적용한 항목입니다. 실제 사용은 업무 흐름에서 확인하세요.'
                : recommended
                  ? expanded
                    ? '기본 사용 가능한 추천 항목과 직원의 자동 선택 후보입니다.'
                    : '앱에 추가했거나 공통 허용한 스킬과 프로젝트 전용 스킬 중 ‘사용 가능’ 항목입니다.'
                  : '목록에서 찾는 것만으로 권한이 바뀌지 않습니다.'}
              {recommended && results.length < items.length && (
                <button type="button" className="link" onClick={() => reset('all', 'any')}>
                  전체 {items.length}개 보기
                </button>
              )}
            </div>
          )}
          <ul className="ai-catalog">
            {visible.map((item) => (
              <li key={item.id} ref={item.id === focusId ? target : undefined} tabIndex={-1}>
                {tools ? (
                  <GlobalToolRow
                    catalog={tools}
                    item={item}
                    info={tools.info.get(item.id)!}
                    parent={item.pluginId ? byId.get(item.pluginId) : undefined}
                    search={search}
                    choose={choose}
                    remaining={remaining}
                  />
                ) : (
                  <CatalogEntry
                    {...entries}
                    catalog={props}
                    item={item}
                    remaining={remaining}
                    choose={choose}
                    review={reviews.get(item.id)}
                    scopeName={scopeName}
                  />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {pages > 1 && (
        <div className="ai-pagination">
          <button
            className="outline"
            type="button"
            disabled={!current}
            onClick={() => setPage(current - 1)}
          >
            이전
          </button>
          <span role="status">
            {current + 1} / {pages}
          </span>
          <button
            className="outline"
            type="button"
            disabled={current + 1 >= pages}
            onClick={() => setPage(current + 1)}
          >
            다음
          </button>
        </div>
      )}
    </section>
  );
}
