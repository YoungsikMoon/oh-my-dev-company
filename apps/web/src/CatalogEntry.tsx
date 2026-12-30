import { useState } from 'react';
import { catalogSource, inboxId, type CatalogItem } from '../../../packages/contracts/ai.ts';
import { canRunSkill, skillPlan } from '../../../packages/contracts/skillRun.ts';
import { SkillRunDialog } from './SkillRunDialog';
import type { CatalogProps } from './AiCatalog';
import { CatalogIssue, CatalogSource, PluginContents } from './CatalogEntryDetails';
import { setSkillUse, skillUseOptions, type SkillUse } from './skillChoices';
import { catalogState, unsupportedMcp, type CatalogPreferences } from './catalogModel';
import { CatalogTools } from './CatalogTools';
import type { ChangeRow } from './catalogChangeModel';
import { ReviewButton } from './CatalogChanges';
import { employeeGuidance, type SkillInfo } from './skillCatalog';
import { SourceComparison } from './SkillOverview';
import { extendedSkills } from './skillOffer';
import { GlobalSkillRow } from './GlobalSkillRow';

export function CatalogEntry({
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
        <CatalogSource item={item} plugin={plugin} members={members} skill={skill} />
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
      {issue && !unavailable && <CatalogIssue {...{ item, local, issue, needsSetup }} />}
      {item.kind === 'plugin' && (
        <PluginContents {...{ item, items, catalog, skills, preferences, reveal }} />
      )}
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
