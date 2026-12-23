import { CircleCheck, CircleMinus, CircleSlash, Copy } from 'lucide-react';
import { catalogSource, type CatalogItem } from '../../../packages/contracts/ai.ts';
import { skillLabels } from '../../../packages/contracts/skillAvailability.ts';
import { catalogState, origin, permissionIssue, type CatalogPreferences } from './catalogModel';
import { canRunSkill } from '../../../packages/contracts/skillRun.ts';
import type { CatalogProps } from './AiCatalog';
import type { Availability, SkillInfo, SkillFilters, filterSkills } from './skillCatalog';

const marks = { ready: CircleCheck, limited: CircleMinus, blocked: CircleSlash };
const statuses = Object.keys(marks) as Availability[];
export const modeLabels = {
  research: '웹으로 조사',
  document: '문서 만들기',
  media: '영상 장면 분석',
  agents: '여러 관점으로 검토',
  assist: '자료로 보조 작업',
  general: '지침으로 작업',
};

export function SkillOverview({
  counts,
  modes,
  permissions,
  global,
  expanded,
  filters,
  member,
  recommended,
  setFilters,
}: {
  counts: ReturnType<typeof filterSkills>['counts'];
  modes: ReturnType<typeof filterSkills>['modes'];
  permissions: ReturnType<typeof filterSkills>['permissions'];
  global: boolean;
  expanded: boolean;
  filters: SkillFilters;
  member: boolean;
  recommended: boolean;
  setFilters: (next: SkillFilters) => void;
}) {
  return (
    <div className="skill-overview">
      {!global && (
        <div className="skill-totals">
          <strong>
            {recommended ? '전체 스킬' : '목록의 스킬'} {counts.total}개
          </strong>
          <small>
            이 중 {member ? '직원에게 직접 지정' : '현재 범위에서 허용'} {counts.allowed}개
            {!filters.access && !filters.status && !filters.duplicates && (
              <>
                {' · 직원 자동 후보 ' + permissions.automatic + '개'}
                {!member && ' · 직접 실행 허용 ' + permissions.direct + '개'}
              </>
            )}
          </small>
          {(filters.status || filters.duplicates || filters.mode || filters.access) && (
            <button type="button" className="link" onClick={() => setFilters({})}>
              스킬 필터 초기화
            </button>
          )}
        </div>
      )}
      <div className="skill-filters" role="group" aria-label="스킬 사용 가능 여부와 중복">
        {statuses.map((status) => {
          const Icon = marks[status];
          const selected = filters.status === status;
          return (
            <button
              key={status}
              type="button"
              data-status={status}
              aria-pressed={selected}
              onClick={() => setFilters({ ...filters, status: selected ? undefined : status })}
            >
              <Icon aria-hidden="true" size={15} />
              {skillLabels[status]}
              <b>{counts[status]}</b>
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={!!filters.duplicates}
          onClick={() => setFilters({ ...filters, duplicates: !filters.duplicates })}
        >
          <Copy size={15} aria-hidden="true" />
          이름 중복
          <b>{counts.duplicates}</b>
        </button>
      </div>
      <div className="skill-access">
        <label className="manual-filter">
          권한과 사용 방식
          <select
            value={filters.access ?? ''}
            onChange={(e) =>
              setFilters({
                ...filters,
                access: (e.target.value || undefined) as SkillFilters['access'],
              })
            }
          >
            <option value="">전체</option>
            {!global && (
              <option value="allowed">
                {member ? '직접 지정' : '허용'} · {permissions.allowed}개
              </option>
            )}
            {!global && (
              <option value="automatic">직원 자동 선택 후보 · {permissions.automatic}개</option>
            )}
            {member ? (
              <option value="excluded">직원별 제외 · {permissions.excluded}개</option>
            ) : (
              <option value="direct">직접 실행 허용 · {permissions.direct}개</option>
            )}
          </select>
        </label>
        {!member && (
          <label className="manual-filter">
            직접 실행 방법
            <select
              value={filters.mode ?? ''}
              onChange={(e) =>
                setFilters({
                  ...filters,
                  mode: (e.target.value || undefined) as SkillFilters['mode'],
                })
              }
            >
              <option value="">전체</option>
              {(Object.keys(modeLabels) as (keyof typeof modeLabels)[]).map((key) => (
                <option key={key} value={key}>
                  {modeLabels[key]} · {modes[key]}개
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <small>
        {global
          ? '직원 지정 가능 여부는 지침을 기준으로 판단합니다. 확장 자동 선택에서는 지정이 어려운 스킬도 보조 작업에 쓸 수 있습니다.'
          : '직원에게 직접 지정할 수 있는 범위를 지침으로 추정합니다.'}
        {expanded
          ? ' 확장 자동 선택에서는 직접 지정이 어려운 스킬도 지침과 지원 기능을 활용합니다.'
          : !member && !global && ' 허용한 스킬은 ‘직접 실행’으로 한 번씩 사용할 수 있습니다.'}
        {filters.duplicates && ' 같은 이름의 스킬은 출처별로 셉니다.'}
      </small>
    </div>
  );
}

export function SkillBadge({ status }: { status: Availability }) {
  const Icon = marks[status];
  return (
    <span className="skill-badge" data-status={status}>
      <Icon aria-hidden="true" size={14} />
      {skillLabels[status]}
    </span>
  );
}

export function SourceComparison({
  item,
  catalog,
  skills,
  preferences,
  pending,
  remaining,
  choose,
  reveal,
}: {
  item: CatalogItem;
  catalog: CatalogProps;
  skills: ReadonlyMap<string, SkillInfo>;
  preferences: CatalogPreferences;
  pending: ReadonlySet<string>;
  remaining: number;
  choose: (id: string, selected: boolean) => void;
  reveal: (item: CatalogItem) => void;
}) {
  const peers = skills.get(item.id)?.peers;
  if (!peers || peers.length < 2) return null;
  return (
    <details className="skill-compare">
      <summary>이름 중복 {peers.length}개 · 출처와 버전 비교</summary>
      <div>
        <p>
          같은 이름을 여러 개 허용해도 직원마다 한 출처만 사용합니다. 직원 직접 지정, 프로젝트 전용,
          먼저 허용한 스킬 순입니다. 한 출처로 고정하려면 프로젝트에서 다른 출처를 해제하세요.
        </p>
        {peers.map((other) => {
          const info = skills.get(other.id)!;
          const state = catalogState(catalog, other, preferences);
          const current = item.id === other.id;
          const needsReview = pending.has(other.id) && !state.selected;
          const source = catalogSource(other);
          return (
            <div className="skill-variant" key={other.id}>
              <div>
                <strong>{other.name}</strong>
                {info.pluginName && ' · ' + info.pluginName}
                {info.version && ' · ' + info.version}
                {current && <span className="tag">현재 항목</span>}
                <small>
                  {origin(other)} · {source}
                </small>
                <small>
                  {skillLabels[info.status]} · {needsReview ? '변경 검토 필요' : state.status}
                </small>
              </div>
              {catalog.scope === 'project' && (
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={state.selected}
                    aria-label={other.name + ' · ' + source + ' 프로젝트 허용'}
                    disabled={
                      !state.selected &&
                      (!canRunSkill(other) ||
                        !!permissionIssue(catalog, other) ||
                        needsReview ||
                        !remaining)
                    }
                    onChange={(e) => choose(other.id, e.target.checked)}
                  />
                  프로젝트 허용
                </label>
              )}
              {!current && (
                <button
                  type="button"
                  className="link"
                  aria-label={source + ' 항목 보기'}
                  onClick={() => reveal(other)}
                >
                  항목 보기
                </button>
              )}
            </div>
          );
        })}
        {catalog.scope === 'member' && catalog.editProject && (
          <button
            type="button"
            className="link"
            onClick={() => {
              catalog.editProject?.();
              reveal(item);
            }}
          >
            프로젝트에서 선택
          </button>
        )}
      </div>
    </details>
  );
}
