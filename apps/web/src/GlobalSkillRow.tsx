import { useId, useState, type ComponentProps } from 'react';
import { ChevronRight, Play, X } from 'lucide-react';
import { catalogSource } from '../../../packages/contracts/ai.ts';
import { skillLabels } from '../../../packages/contracts/skillAvailability.ts';
import type { skillPlan } from '../../../packages/contracts/skillRun.ts';
import type { CatalogProps } from './AiCatalog';
import type { SkillFilters, SkillInfo } from './skillCatalog';
import { origin } from './catalogModel';
import { ReviewButton } from './CatalogChanges';
import type { ChangeRow } from './catalogChangeModel';
import { SourceComparison, modeLabels } from './SkillOverview';
import { SkillRunDialog } from './SkillRunDialog';

export function SelectedFilters({
  filters,
  setFilters,
}: {
  filters: SkillFilters;
  setFilters: (next: SkillFilters) => void;
}) {
  const active = [
    ['status', filters.status && skillLabels[filters.status]],
    ['duplicates', filters.duplicates && '이름 중복'],
    ['access', filters.access === 'direct' && '직접 실행 허용'],
    ['mode', filters.mode && modeLabels[filters.mode]],
  ] as const;
  return (
    <div className="skill-conditions">
      {active.map(
        ([key, label]) =>
          label && (
            <button
              type="button"
              key={key}
              aria-label={label + ' 필터 해제'}
              onClick={() => setFilters({ ...filters, [key]: undefined })}
            >
              {label}
              <X size={13} aria-hidden="true" />
            </button>
          ),
      )}
      <button type="button" className="link" onClick={() => setFilters({})}>
        필터 초기화
      </button>
    </div>
  );
}

type Props = ComponentProps<typeof SourceComparison> & {
  catalog: Extract<CatalogProps, { scope: 'system' }>;
  skill: SkillInfo;
  selected: boolean;
  disabled: boolean;
  review?: ChangeRow;
  scopeName: string;
  plan: ReturnType<typeof skillPlan> | null;
};

export function GlobalSkillRow({
  skill,
  selected,
  disabled,
  review,
  scopeName,
  plan,
  ...comparison
}: Props) {
  const { catalog, item, choose } = comparison;
  const [show, setShow] = useState(false);
  const [running, openRun] = useState(false);
  const detailId = useId();
  const source = catalogSource(item);
  const provider = [skill.pluginName || origin(item), skill.version].filter(Boolean).join(' · ');
  const title = item.name + ' · ' + provider;
  const caption = plan?.title ?? (review ? '변경 검토 필요' : '');
  const hasDescription = item.description && item.description !== '로컬 SKILL.md 지침';
  // The PC inventory limits its description preview to 180 characters.
  let description = item.description;
  if (!item.managed && description?.length === 180 && !/[.!?。…]$/.test(description)) {
    const sentence = description.replace(/([.!?。])\s+[^.!?。]{1,62}$/u, '$1');
    description =
      sentence !== description ? sentence : description.replace(/\s+\S{1,24}$/u, '') + '…';
  }
  return (
    <>
      <div className="skill-line">
        <button
          className="catalog-toggle"
          type="button"
          aria-expanded={show}
          aria-controls={detailId}
          onClick={() => setShow(!show)}
        >
          <ChevronRight size={15} aria-hidden="true" />
          <span>
            <strong>{item.name}</strong>
            <small>
              {caption && caption + ' · '}
              {provider}
            </small>
          </span>
        </button>
        <span className="skill-assignment" data-status={skill.status} title={skill.reason}>
          {skill.status === 'ready' ? '직원 지정 가능' : skillLabels[skill.status]}
        </span>
        {review ? (
          <ReviewButton ctx={catalog} change={catalog.change} row={review} scopeName={scopeName} />
        ) : (
          <>
            {plan && selected ? (
              <button
                type="button"
                className="skill-launch"
                disabled={catalog.locked}
                aria-label={title + ' 직접 실행'}
                onClick={() => openRun(true)}
              >
                <Play size={13} aria-hidden="true" />
                직접 실행
              </button>
            ) : (
              <span className="skill-no-run">{!plan ? '실행 제한' : ''}</span>
            )}
            <label
              className="catalog-grant"
              title={disabled ? '사용 조건을 확인하세요' : '사용 허용'}
            >
              <input
                type="checkbox"
                aria-label={item.name + ' · ' + source + ' 사용 허용'}
                checked={selected}
                disabled={disabled}
                onChange={(e) => choose(item.id, e.target.checked)}
              />
              허용
            </label>
          </>
        )}
      </div>
      <div className="catalog-details" id={detailId} hidden={!show}>
        <dl>
          {hasDescription && (
            <>
              <dt>설명</dt>
              <dd>{description}</dd>
            </>
          )}
          <dt>직원 지정</dt>
          <dd>
            {skill.reason} {!plan && skill.action}
          </dd>
          {plan && (
            <>
              <dt>직접 실행</dt>
              <dd>{plan.description}</dd>
            </>
          )}
          {!!item.dependencies?.length && (
            <>
              <dt>필요한 MCP</dt>
              <dd>{item.dependencies.join(', ')}</dd>
            </>
          )}
          <dt>출처</dt>
          <dd>{source}</dd>
          {!item.managed && (
            <>
              <dt>PC 설정</dt>
              <dd>
                {item.enabled === undefined ? '활성 여부 미확인' : item.enabled ? '활성' : '비활성'}
              </dd>
            </>
          )}
        </dl>
        <SourceComparison {...comparison} />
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
      </div>
      {running && <SkillRunDialog item={item} data={catalog.data} onClose={() => openRun(false)} />}
    </>
  );
}
