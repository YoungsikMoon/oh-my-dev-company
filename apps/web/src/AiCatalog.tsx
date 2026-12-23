import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronRight, Library, Plus, Search, SlidersHorizontal } from 'lucide-react';
import {
  catalogLimits,
  catalogSource,
  inboxId,
  type AiGlobalSettings,
  type AiMember,
  type AiSettingsData,
  type CatalogItem,
  type McpValues,
} from '../../../packages/contracts/ai.ts';
import type { Project, Role } from '../../../packages/contracts/index.ts';
import { skillLabels } from '../../../packages/contracts/skillAvailability.ts';
import { canRunSkill, skillPlan } from '../../../packages/contracts/skillRun.ts';
import { SkillRunDialog } from './SkillRunDialog';
import {
  catalogAllowance,
  grantableSkills,
  setSkillUse,
  skillUseOptions,
  type SkillUse,
} from './skillChoices';
import {
  blockedSkills,
  catalogPreferences,
  catalogState,
  kinds,
  matchesTool,
  origin,
  unsupportedMcp,
  type CatalogPreferences,
  type Kind,
} from './catalogModel';
import { samples } from './ToolAddDialog';
import { CatalogTools } from './CatalogTools';
import { catalogUpdates, type ChangeRow } from './catalogChangeModel';
import { CatalogChanges, ReviewButton } from './CatalogChanges';
import {
  filterSkills,
  employeeGuidance,
  inspectSkills,
  recommendedSkills,
  skillAccess,
  type SkillFilters,
  type SkillInfo,
} from './skillCatalog';
import { SkillBadge, SkillOverview, SourceComparison } from './SkillOverview';
import { extendedSkills } from './skillOffer';
import { GlobalSkillRow, SelectedFilters } from './GlobalSkillRow';
import { GlobalToolRow, toolFilters } from './GlobalToolRow';
import { matchesGlobalItem, type GlobalCatalogInfo } from './globalCatalogModel';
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

const pageSize = 10;
const kindsList = Object.keys(kinds) as Kind[];
const filters = { recommended: '추천', active: '허용·지정', all: '전체', inactive: '미허용' };
type Filter = keyof typeof filters;
type LocalProps = Exclude<CatalogProps, { scope: 'system' }>;

function Source({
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

function Recommendations({
  catalog,
  items,
  skills,
  reveal,
}: {
  catalog: LocalProps;
  items: CatalogItem[];
  skills: ReadonlyMap<string, SkillInfo>;
  reveal: (item: CatalogItem) => void;
}) {
  const examples = samples.flatMap((sample) => {
    const existing = items.find(
      (i) => i.kind === 'skill' && i.managed && !i.pluginId && i.name === sample.name,
    );
    return existing && skills.get(existing.id)?.status !== 'ready' ? [] : [{ sample, existing }];
  });
  if (!examples.length) return null;
  return (
    <div className="catalog-examples">
      <div>
        <strong>자주 쓰는 업무 방법</strong>
        <small>
          예시를 열어 내용을 확인한 뒤 추가하세요. 기본 업무에는 추가 도구가 필요 없습니다.
        </small>
      </div>
      <div className="catalog-samples">
        {examples.map(({ sample, existing }) => {
          return (
            <button
              type="button"
              key={sample.name}
              disabled={!existing && catalog.locked}
              onClick={() => (existing ? reveal(existing) : catalog.add?.('skill', sample.name))}
            >
              <strong>{sample.name}</strong>
              <small>{existing?.description || sample.description}</small>
              <span>
                {existing ? '추가한 스킬 보기' : '예시 미리보기'} <ChevronRight size={14} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function KindActions({ catalog, kind }: { catalog: LocalProps; kind: Kind }) {
  const { action, label, description } = kinds[kind];
  return (
    <div className="catalog-kind">
      <div>
        <strong>
          {action} · {label}
        </strong>
        <small>{description}</small>
      </div>
      <div className="ai-row">
        {catalog.openGlobal && (
          <button
            type="button"
            className="link"
            disabled={catalog.locked}
            aria-label={label + ' 전역 관리'}
            onClick={() => catalog.openGlobal?.(kind)}
          >
            전역 관리
          </button>
        )}
        {catalog.add && (
          <button
            type="button"
            className="outline"
            disabled={catalog.locked}
            onClick={() => catalog.add?.(kind)}
          >
            <Plus size={14} />
            {label} 추가
          </button>
        )}
      </div>
    </div>
  );
}

function CatalogEntry({
  catalog,
  item,
  items,
  allow,
  required,
  exclude,
  remaining,
  choose,
  reveal,
  preferences,
  skills,
  pending,
  review,
  scopeName,
}: {
  catalog: CatalogProps;
  item: CatalogItem;
  items: CatalogItem[];
  allow: string[];
  required: string[];
  exclude: string[];
  remaining: number;
  choose: (id: string, selected: boolean) => void;
  reveal: (item: CatalogItem) => void;
  preferences: CatalogPreferences;
  skills: ReadonlyMap<string, SkillInfo>;
  pending: ReadonlySet<string>;
  review?: ChangeRow;
  scopeName: string;
}) {
  const local = catalog.scope !== 'system' ? catalog : undefined;
  const selection = { allow, required, exclude };
  const skill = skills.get(item.id);
  const unavailable = skill?.status === 'blocked';
  const [running, openRun] = useState(false);
  const { selected, status, usage, issue, automatic, shadowed, canInherit, requiredConflict } =
    catalogState(catalog, item, preferences);
  const plan =
    skill && canRunSkill(item) && catalog.scope !== 'member' && !review && !pending.has(item.id)
      ? skillPlan(item)
      : null;
  const expanded = !!(local && extendedSkills(local.data.project));
  const guidance = unavailable && local ? employeeGuidance(local.data.project, item) : undefined;
  const withinScope =
    !local ||
    (!!local.project &&
      (item.projectId
        ? item.projectId === local.project.id
        : local.data.system.allow.includes(item.id)));
  const manual = plan && withinScope && unavailable;
  const direct = plan && selected && withinScope;
  const locked = catalog.locked || local?.dirty;
  const inherit = canInherit && !shadowed && !selected;
  const options = usage && skillUseOptions(selection, item.id, inherit);
  const children =
    item.kind === 'plugin' ? items.filter((entry) => entry.pluginId === item.id) : [];
  const plugin = item.pluginId ? items.find((i) => i.id === item.pluginId) : undefined;
  const needsSetup =
    item.kind === 'mcp' && item.id !== inboxId && (unsupportedMcp(item) || !item.verified);
  const members =
    item.kind === 'skill' && local?.scope === 'project'
      ? (local.project?.members.flatMap((member) => {
          const pref = local.data.members[member.role];
          if (!pref || !member.active) return [];
          if (pref.exclude?.includes(item.id)) return [member.name + ' (사용 안 함)'];
          if (pref.required.includes(item.id)) return [member.name + ' (항상 사용)'];
          return pref.allow.includes(item.id) ? [member.name] : [];
        }) ?? [])
      : [];
  if (catalog.scope === 'system' && skill)
    return (
      <GlobalSkillRow
        {...{
          catalog,
          item,
          skill,
          selected,
          plan,
          review,
          scopeName,
          choose,
          reveal,
          preferences,
          skills,
          pending,
          remaining,
        }}
        disabled={!selected && ((!manual && (unavailable || !!issue)) || !remaining)}
      />
    );
  return (
    <>
      <div className="ai-entry">
        <Source item={item} plugin={plugin} members={members} skill={skill} />
        <div className="catalog-choices">
          <span
            className={(issue && !manual) || review ? 'catalog-state warning' : 'catalog-state'}
          >
            {review
              ? '변경 검토 필요'
              : guidance && !issue
                ? status
                : plan && unavailable
                  ? !withinScope
                    ? '전역 허용 필요'
                    : !selected
                      ? '허용 필요'
                      : '직접 실행 허용'
                  : unavailable
                    ? selected
                      ? '허용됨 · 실행 제외'
                      : '신규 허용 불가'
                    : status}
          </span>
          {review ? (
            <ReviewButton
              ctx={catalog}
              change={catalog.change}
              row={review}
              scopeName={scopeName}
            />
          ) : options && unavailable ? (
            canInherit && !selected && !required.includes(item.id) ? (
              <label className="ai-check">
                <input
                  type="checkbox"
                  aria-label={item.name + ' · ' + catalogSource(item) + ' 자동 선택 제외'}
                  checked={exclude.includes(item.id)}
                  disabled={!options.off}
                  onChange={(e) =>
                    catalog.change(
                      setSkillUse(selection, item.id, e.target.checked ? 'off' : 'optional', true),
                    )
                  }
                />
                자동 선택 제외
              </label>
            ) : selected || required.includes(item.id) ? (
              <button type="button" className="link" onClick={() => choose(item.id, false)}>
                {usage === 'required' ? '항상 사용 해제' : '직원 지정 해제'}
              </button>
            ) : null
          ) : options ? (
            <select
              aria-label={item.name + ' · ' + catalogSource(item) + ' 사용 방식'}
              value={usage}
              disabled={!!issue && usage === 'off'}
              onChange={(e) =>
                catalog.change(setSkillUse(selection, item.id, e.target.value as SkillUse, inherit))
              }
            >
              <option value="off" disabled={!options.off}>
                사용 안 함
              </option>
              <option value="optional" disabled={!!issue || !options.optional}>
                {automatic || inherit ? '프로젝트 자동 선택' : '직원 지정 · 업무에 따라 사용'}
              </option>
              <option value="required" disabled={!!issue || !options.required || requiredConflict}>
                항상 사용
              </option>
            </select>
          ) : selected ||
            item.kind === 'skill' ||
            item.id === inboxId ||
            (item.kind === 'mcp' && !needsSetup) ? (
            <label className="ai-check">
              <input
                type="checkbox"
                aria-label={item.name + ' · ' + catalogSource(item) + ' 사용 허용'}
                checked={selected}
                disabled={!selected && ((!manual && (unavailable || !!issue)) || !remaining)}
                onChange={(e) => choose(item.id, e.target.checked)}
              />
              {manual
                ? expanded
                  ? '프로젝트 허용'
                  : '사용 허용'
                : selected && issue
                  ? '기존 선택 해제'
                  : item.kind === 'mcp'
                    ? '서버 허용'
                    : '사용 허용'}
            </label>
          ) : null}
          {options &&
            ((exclude.includes(item.id) && !(unavailable && canInherit)) ||
              (!unavailable && selected && (issue || !options.off || shadowed || canInherit))) && (
              <button type="button" className="link" onClick={() => choose(item.id, false)}>
                {exclude.includes(item.id)
                  ? inherit
                    ? '제외 해제 · 자동 선택 복원'
                    : '제외 해제'
                  : canInherit
                    ? '직접 지정 해제 · 프로젝트 설정 따름'
                    : '지정 해제'}
              </button>
            )}
          {direct && (
            <button
              type="button"
              className="outline"
              disabled={locked}
              aria-label={item.name + ' 직접 실행'}
              onClick={() => openRun(true)}
            >
              {locked ? '저장 후 직접 실행' : '직접 실행'}
            </button>
          )}
          {local?.apply && skill && !unavailable && !review && (
            <button
              type="button"
              className="outline"
              disabled={local.locked}
              aria-label={item.name + ' 직원에게 적용'}
              onClick={() => local.apply?.(item)}
            >
              직원에게 적용
            </button>
          )}
          {catalog.scope === 'system' && item.managed && (
            <div className="ai-manage">
              {item.endpoint && (
                <button
                  className="outline"
                  type="button"
                  disabled={catalog.locked}
                  onClick={() => catalog.manage('verify', item)}
                >
                  {item.verified ? '다시 확인' : '연결 확인'}
                </button>
              )}
              {!item.pluginId && (
                <button
                  className="link"
                  type="button"
                  aria-label={item.name + ' 삭제'}
                  disabled={catalog.locked}
                  onClick={() => catalog.manage('remove', item)}
                >
                  삭제
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {running && (
        <SkillRunDialog
          item={item}
          data={catalog.data}
          projectId={local?.project?.id}
          onClose={() => openRun(false)}
        />
      )}
      {skill && skill.status !== 'ready' && (
        <div className="skill-guidance" data-status={skill.status}>
          {guidance ? (
            <>
              <p>
                <strong>직원 자동 활용</strong> · {guidance}
              </p>
              <small>
                {issue ||
                  (shadowed
                    ? '같은 이름의 다른 출처가 우선합니다.'
                    : automatic
                      ? '업무에 맞으면 선택됩니다. 직원에게 직접 지정하거나 항상 사용하도록 고정할 수는 없습니다.'
                      : '프로젝트 허용과 직원별 제외 설정을 확인하세요.')}
                {plan && ' 직접 실행은 별도로 확인하고 한 번씩 진행합니다.'}
              </small>
            </>
          ) : plan && unavailable ? (
            <>
              <p>
                <strong>{plan.title}</strong> · {plan.description}
              </p>
              <small>직원 업무 제한 사유 · {skill.reason}</small>
            </>
          ) : (
            <>
              <p>{skill.reason}</p>
              <small>{skill.action}</small>
            </>
          )}
        </div>
      )}
      {requiredConflict && !unavailable && (
        <small className="ai-reason">
          같은 이름의 다른 출처가 ‘항상 사용’으로 지정되어 있습니다. 한 출처만 남기세요.
        </small>
      )}
      {skill && skill.peers.length > 1 && (
        <SourceComparison
          {...{ item, catalog, skills, preferences, pending, remaining, choose, reveal }}
        />
      )}
      {issue && !unavailable && (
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
      )}
      {item.kind === 'plugin' &&
        (children.length ? (
          <details className="catalog-plugin">
            <summary>포함된 기능 {children.length}개 확인</summary>
            <p>일괄 실행되지 않습니다. 각 기능의 출처와 권한을 검토하세요.</p>
            {children.map((child) => (
              <div key={child.id} className="catalog-tool-line">
                <span>
                  {kinds[child.kind].label} · {child.name}
                  {child.kind === 'skill' &&
                    ' · ' + skillLabels[skills.get(child.id)!.status]} ·{' '}
                  {catalogState(catalog, child, preferences).status}
                </span>
                {local ? (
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
        ))}
      {item.kind === 'mcp' && (
        <CatalogTools
          item={item}
          catalog={catalog}
          allow={allow}
          remaining={remaining}
          choose={choose}
        />
      )}
    </>
  );
}

export function AiCatalog(props: CatalogProps) {
  const { scope, change } = props;
  const local = props.scope !== 'system' ? props : undefined;
  const [tab, setKind] = useState<Kind | 'any'>('any');
  const kind = props.scope === 'system' ? props.kind : tab;
  const [query, setQuery] = useState('');
  const [mode, filter] = useState<Filter>(local ? 'recommended' : 'all');
  const [onlyExceptions, setOnlyExceptions] = useState(false);
  const [skillFilters, setSkillFilters] = useState<SkillFilters>({});
  const [toolFilter, setToolFilter] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const filterId = useId();
  const [page, setPage] = useState(0);
  const [focusId, focus] = useState('');
  const target = useRef<HTMLLIElement>(null);
  const { system, inventory } = props.data;
  const project = local?.data.project;
  const member = scope === 'member';
  const personal = props.scope === 'member' ? props.data.members[props.role] : undefined;
  const allow = member ? (personal?.allow ?? []) : (project ?? system).allow;
  const required = personal?.required ?? [];
  const exclude = personal?.exclude ?? [];
  const automatic = project?.autoSkills === true;
  const expanded = !!project && extendedSkills(project);
  const common = scope === 'system';
  const compact = common;
  const tools = props.scope === 'system' && props.kind !== 'skill' ? props : undefined;
  const options = tools ? toolFilters(tools.kind) : [];
  const condition = options.find((option) => option.label === toolFilter);
  const items = useMemo(
    () => (inventory?.items ?? []).filter((item) => !common || !item.projectId),
    [inventory?.items, common],
  );
  const skills = useMemo(() => inspectSkills(items), [items]);
  const preferences = catalogPreferences(props);
  const byId = new Map(items.map((item) => [item.id, item]));
  const changes = catalogUpdates(props);
  const reviews = new Map(
    changes.rows
      .filter(
        (row) =>
          row.status === 'review' &&
          row.kind === 'skill' &&
          row.after?.kind === 'skill' &&
          !changes.ids.has(row.after.id),
      )
      .map((row) => [row.after!.id, row]),
  );
  const pending = new Set(reviews.keys());
  const blocked =
    local?.project && (kind === 'skill' || kind === 'any')
      ? blockedSkills(
          local.data,
          local.project.members.filter(
            (person) => scope !== 'member' || person.role === local.role,
          ),
        )
      : [];
  const exceptions = member && automatic && kind === 'skill';
  const search = query.trim();
  const listing = items.filter((item) => {
    if (kind !== 'any' && item.kind !== kind) return false;
    if (exceptions && onlyExceptions && !changes.ids.has(item.id)) return false;
    if (tools) {
      const info = tools.info.get(item.id);
      if (!info || (mode === 'active' && !info.active) || (mode === 'inactive' && info.active))
        return false;
      return !search || matchesGlobalItem(item, search, byId, info.children);
    }
    if (mode === 'active' && !catalogState(props, item, preferences).chosen) return false;
    if (mode === 'inactive' && catalogState(props, item, preferences).chosen) return false;
    return (
      !search || matchesTool(item, search, item.pluginId ? byId.get(item.pluginId) : undefined)
    );
  });
  const scopedFilters: SkillFilters =
    kind === 'skill'
      ? {
          ...skillFilters,
          mode: member ? undefined : skillFilters.mode,
          access:
            (member && skillFilters.access === 'direct') ||
            (!member && skillFilters.access === 'excluded')
              ? undefined
              : skillFilters.access,
        }
      : {};
  const availability = skillAccess(props, items, preferences, pending);
  const {
    results: matching,
    counts,
    modes,
    permissions,
  } = filterSkills(listing, skills, allow, scopedFilters, availability);
  const recommended = mode === 'recommended';
  const results =
    tools && condition
      ? matching.filter((item) => condition.matches(item, tools.info.get(item.id)!))
      : recommended
        ? recommendedSkills(
            matching,
            skills,
            system.allow,
            expanded ? availability.automatic : undefined,
          )
        : matching;
  const filtering = !!(
    scopedFilters.status ||
    scopedFilters.duplicates ||
    scopedFilters.mode ||
    scopedFilters.access
  );
  const grantable =
    !member && kind === 'skill'
      ? grantableSkills(
          results.filter((item) => !changes.pending.has(item.id)),
          allow,
          scope === 'project' ? system.allow : undefined,
          items,
        )
      : [];
  function applyFilters(value: SkillFilters) {
    if (recommended || value.access === 'excluded') filter('all');
    if (value.access === 'automatic') setOnlyExceptions(false);
    setSkillFilters(value);
    setKind('skill');
    setPage(0);
  }
  const { limit, remaining, add } = catalogAllowance(allow, member);
  const bulkAllow = grantable.length ? add(grantable) : null;
  const pages = Math.ceil(results.length / pageSize);
  const current = Math.min(page, Math.max(0, pages - 1));
  const scopeName =
    local?.scope === 'member'
      ? (local.project?.members.find((m) => m.role === local.role)?.name ?? '선택한 직원')
      : local
        ? '이 프로젝트'
        : '모든 프로젝트';

  function reset(next: Filter, type: Kind | 'any' = tab) {
    filter(next);
    setSkillFilters({});
    setToolFilter('');
    setOnlyExceptions(false);
    setKind(type);
    setPage(0);
  }
  function reveal(item: CatalogItem) {
    reset('all', item.kind);
    setQuery('');
    const index = items.filter((entry) => entry.kind === item.kind).indexOf(item);
    setPage(Math.floor(Math.max(0, index) / pageSize));
    focus(item.id);
  }
  const revealId = props.revealId;
  useEffect(() => {
    if (!revealId) return;
    const added = byId.get(revealId);
    if (added) reveal(added);
  }, [revealId]);
  useEffect(() => {
    if (!focusId) return;
    target.current?.focus();
    if (common) target.current?.scrollIntoView({ block: 'center' });
    focus('');
  }, [focusId]);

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
      {!compact && (
        <h2>
          <Library size={17} />
          {kind === 'any' ? '도구 및 스킬' : kinds[kind].label}
          <span className="tag">{scopeName}</span>
        </h2>
      )}
      <div className="catalog-controls">
        <div className="ai-types" role="group" aria-label="도구 목록">
          {(
            (compact ? ['all', 'active', 'inactive'] : ['recommended', 'active', 'all']) as Filter[]
          ).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={mode === key}
              onClick={() => {
                if (compact) {
                  filter(key);
                  setPage(0);
                  return;
                }
                reset(key, key === 'recommended' ? 'any' : tab);
                if (key === 'recommended') setQuery('');
              }}
            >
              {tools?.kind === 'plugin' && key !== 'all'
                ? key === 'active'
                  ? '허용 포함'
                  : '허용 없음'
                : compact && key === 'active'
                  ? '허용'
                  : filters[key]}
            </button>
          ))}
        </div>
        <label className="catalog-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            aria-label="도구 검색"
            placeholder={
              tools?.kind === 'plugin'
                ? '플러그인, 포함된 스킬이나 서버 검색'
                : tools
                  ? '서버, 도구, 출처 검색'
                  : '이름, 설명, 출처 검색'
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (recommended) filter('all');
              setPage(0);
            }}
          />
        </label>
        {compact && (
          <button
            type="button"
            className="outline skill-filter-button"
            aria-expanded={showFilters}
            aria-controls={filterId}
            onClick={() => setShowFilters(!showFilters)}
          >
            <SlidersHorizontal size={15} aria-hidden="true" />
            필터
          </button>
        )}
        {local && (
          <select
            aria-label="도구 종류"
            value={kind}
            onChange={(e) => reset(recommended ? 'all' : mode, e.target.value as Kind | 'any')}
          >
            <option value="any">모든 종류</option>
            {kindsList.map((key) => (
              <option key={key} value={key}>
                {kinds[key].label} · {kinds[key].action}
              </option>
            ))}
          </select>
        )}
      </div>
      {tools && (
        <div
          className="catalog-refine"
          id={filterId}
          hidden={!showFilters}
          role="group"
          aria-label="목록 필터"
        >
          {options.map((option) => (
            <button
              type="button"
              key={option.label}
              aria-pressed={condition === option}
              onClick={() => {
                setToolFilter(condition === option ? '' : option.label);
                setPage(0);
              }}
            >
              {option.label}
              <span>
                {listing.filter((item) => option.matches(item, tools.info.get(item.id)!)).length}
              </span>
            </button>
          ))}
        </div>
      )}
      {(kind === 'skill' || kind === 'any') && (compact || counts.total > 0 || filtering) && (
        <div id={filterId} hidden={compact && !showFilters}>
          <SkillOverview
            counts={counts}
            modes={modes}
            permissions={permissions}
            global={common}
            expanded={expanded}
            filters={scopedFilters}
            member={member}
            recommended={recommended}
            setFilters={applyFilters}
          />
        </div>
      )}
      {compact && filtering && (
        <SelectedFilters filters={scopedFilters} setFilters={applyFilters} />
      )}
      {local && recommended && !filtering && (kind === 'any' || kind === 'skill') && local.add && (
        <Recommendations catalog={local} items={items} skills={skills} reveal={reveal} />
      )}
      {local &&
        (kind === 'any' ? (
          <details
            className="catalog-kinds"
            key={recommended ? 'recommended' : 'browse'}
            open={recommended}
          >
            <summary>기능별 안내와 추가</summary>
            {kindsList.map((key) => (
              <KindActions key={key} catalog={local} kind={key} />
            ))}
          </details>
        ) : (
          <KindActions catalog={local} kind={kind} />
        ))}
      {local?.dirty && (
        <p className="ai-note" role="status">
          추가, 직원에게 적용, 전역 관리를 열려면 프로젝트 설정을 먼저 저장하세요.
        </p>
      )}
      {local && kind === 'plugin' && (
        <p className="mg-text">
          포함된 스킬과 서버 설정은 각각 허용해야 합니다. 스크립트와 자동 실행 훅은 가져오지
          않습니다.
        </p>
      )}
      {local && kind === 'mcp' && (
        <p className="mg-text">
          신뢰하는 서버의 주소를 확인하고 연결한 다음 읽기 전용 도구, 조회값, 담당 직원을
          선택하세요. 인증 없는 Streamable HTTP만 지원합니다. 외부 조회 도구는 직원 한 명당 최대
          4개입니다.
        </p>
      )}
      {member && (kind === 'skill' || kind === 'any') && (
        <p className="mg-text">
          {expanded
            ? '이 프로젝트에서 허용한 지침과 이 직원에게 지정한 스킬'
            : automatic
              ? '프로젝트에서 허용한 ‘사용 가능’ 스킬과 이 직원에게 지정한 스킬'
              : '이 직원에게 지정한 스킬'}{' '}
          중 업무와 직무에 맞는 항목을 최대 2개 고릅니다.{' '}
          {!expanded && '‘제한적 사용’은 직접 지정해야 합니다. '}‘항상 사용’은 별도로 최대{' '}
          {catalogLimits.required}개까지 전달합니다. ‘사용 안 함’은 자동 선택에서도 제외합니다.
        </p>
      )}
      {kind === 'skill' && !compact && (
        <p className="mg-text">
          실제 선택된 스킬의 본문만 Codex에 보냅니다. 스크립트는 실행하지 않습니다.
        </p>
      )}
      {!!blocked.length && (
        <div className="ai-warn" role="alert">
          <strong>항상 사용 스킬 확인 필요 · 해당 직원이 배정되면 실행이 차단됩니다.</strong>
          {blocked.map(({ member: m, id, item, reason }) => (
            <div className="catalog-tool-line" key={m.id + id}>
              <div>
                {m.name} · {m.position} /{' '}
                {item?.name ?? changes.history.get(id)?.before.name ?? '목록에 없는 스킬'} ·{' '}
                {!item && changes.history.get(id)?.status === 'review'
                  ? '변경된 스킬을 직원 설정에서 다시 검토하세요.'
                  : !item && changes.history.get(id)?.status === 'ambiguous'
                    ? '같은 이름의 스킬이 있어 출처를 확인해야 합니다.'
                    : reason}
                {!item && (
                  <details>
                    <summary>스킬 식별자</summary>
                    {id}
                  </details>
                )}
              </div>
              {!item && local?.scope === 'member' && local.role === m.role ? (
                changes.ids.has(id) && inventory ? (
                  <small>아래 변경 기록에서 검토하거나 지정을 해제하세요.</small>
                ) : (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      if (
                        window.confirm(
                          '이 직원의 필수 스킬 지정을 해제할까요? 원본 파일은 삭제하지 않습니다.',
                        )
                      )
                        choose(id, false);
                    }}
                  >
                    항상 사용 해제
                  </button>
                )
              ) : (
                local?.editMember && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      local.editMember?.(m.role);
                      if (item) reveal(item);
                    }}
                  >
                    {m.name} 설정 확인
                  </button>
                )
              )}
            </div>
          ))}
        </div>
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
            onChange={(e) => {
              setOnlyExceptions(e.target.checked);
              if (e.target.checked) filter('all');
              setPage(0);
            }}
          />
          직접 지정·제외만
        </label>
      )}
      {member && exclude.length >= catalogLimits.exclude && (
        <p className="ai-warn">
          사용 안 함은 최대 {catalogLimits.exclude}개입니다. 기존 항목에서 지정을 해제하세요.
        </p>
      )}
      {!!grantable.length && !compact && (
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
      {compact && (
        <div className="skill-list-meta">
          <span role="status">
            {filtering || condition || search || mode !== 'all' ? '검색 결과' : '전체'}{' '}
            {results.length}개
          </span>
          {condition && (
            <button
              type="button"
              className="link"
              onClick={() => {
                setToolFilter('');
                setPage(0);
              }}
            >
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
            (local && tab !== 'any')) && (
            <button
              type="button"
              className="link"
              onClick={() => {
                setQuery('');
                reset('all', 'any');
              }}
            >
              전체 목록 보기
            </button>
          )}
        </div>
      ) : (
        <>
          {!compact && (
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
            {results.slice(current * pageSize, (current + 1) * pageSize).map((item) => (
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
                    {...{
                      catalog: props,
                      item,
                      items,
                      allow,
                      required,
                      exclude,
                      remaining,
                      choose,
                      reveal,
                      preferences,
                      skills,
                      pending,
                      review: reviews.get(item.id),
                      scopeName,
                    }}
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
