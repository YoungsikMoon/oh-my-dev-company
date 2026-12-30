import { catalogSource, skillPlan, catalogName } from './skillCopy.ts';
import { t } from './i18n.ts';
import { useState } from 'react';
import { inboxId, type CatalogItem } from '../../../packages/contracts/ai.ts';
import { canRunSkill } from '../../../packages/contracts/skillRun.ts';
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
          if (pref.exclude?.includes(item.id)) return [t('tools.donTUse', { name: member.name })];
          if (pref.required.includes(item.id)) return [t('tools.alwaysUse', { name: member.name })];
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
              ? t('tools.reviewChanges')
              : guidance && !issue
                ? status
                : plan && unavailable
                  ? !withinScope
                    ? t('tools.globalPermissionRequired')
                    : !selected
                      ? t('tools.permissionRequired')
                      : t('tools.allowDirectRuns')
                  : unavailable
                    ? selected
                      ? t('tools.allowedRunsExcluded')
                      : t('tools.cannotGrantAccess')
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
                  aria-label={t('tools.excludeFromAutomaticSelection', {
                    name: catalogName(item),
                    source: catalogSource(item),
                  })}
                  checked={exclude.includes(item.id)}
                  disabled={!options.off}
                  onChange={(e) =>
                    catalog.change(
                      setSkillUse(selection, item.id, e.target.checked ? 'off' : 'optional', true),
                    )
                  }
                />
                {t('tools.catalogEntryExcludeFromAutomaticSelection')}
              </label>
            ) : selected || required.includes(item.id) ? (
              <button type="button" className="link" onClick={() => choose(item.id, false)}>
                {usage === 'required' ? t('tools.stopRequiring') : t('tools.unassign')}
              </button>
            ) : null
          ) : options ? (
            <select
              aria-label={t('tools.usageFor', {
                name: catalogName(item),
                source: catalogSource(item),
              })}
              value={usage}
              disabled={!!issue && usage === 'off'}
              onChange={(e) =>
                catalog.change(setSkillUse(selection, item.id, e.target.value as SkillUse, inherit))
              }
            >
              <option value="off" disabled={!options.off}>
                {t('tools.catalogEntryDonTUse')}
              </option>
              <option value="optional" disabled={!!issue || !options.optional}>
                {automatic || inherit
                  ? t('tools.projectAutomaticSelection')
                  : t('tools.assignedUseAsNeeded')}
              </option>
              <option value="required" disabled={!!issue || !options.required || requiredConflict}>
                {t('tools.catalogEntryAlwaysUse')}
              </option>
            </select>
          ) : selected ||
            item.kind === 'skill' ||
            item.id === inboxId ||
            (item.kind === 'mcp' && !needsSetup) ? (
            <label className="ai-check">
              <input
                type="checkbox"
                aria-label={t('tools.catalogEntryAllow', {
                  name: catalogName(item),
                  source: catalogSource(item),
                })}
                checked={selected}
                disabled={!selected && ((!manual && (unavailable || !!issue)) || !remaining)}
                onChange={(e) => choose(item.id, e.target.checked)}
              />
              {manual
                ? expanded
                  ? t('tools.allowInProject')
                  : t('tools.allowUse')
                : selected && issue
                  ? t('tools.clearSelection')
                  : item.kind === 'mcp'
                    ? t('tools.allowServer')
                    : t('tools.allowUse')}
            </label>
          ) : null}
          {options &&
            ((exclude.includes(item.id) && !(unavailable && canInherit)) ||
              (!unavailable && selected && (issue || !options.off || shadowed || canInherit))) && (
              <button type="button" className="link" onClick={() => choose(item.id, false)}>
                {exclude.includes(item.id)
                  ? inherit
                    ? t('tools.clearExclusionRestoreAutomaticSelection')
                    : t('tools.clearExclusion')
                  : canInherit
                    ? t('tools.unassignFollowProjectSettings')
                    : t('tools.removeAssignment')}
              </button>
            )}
          {direct && (
            <button
              type="button"
              className="outline"
              disabled={locked}
              aria-label={t('tools.runDirectly', { name: catalogName(item) })}
              onClick={() => openRun(true)}
            >
              {locked ? t('tools.saveToRun') : t('tools.catalogEntryRunDirectly')}
            </button>
          )}
          {local?.apply && skill && !unavailable && !review && (
            <button
              type="button"
              className="outline"
              disabled={local.locked}
              aria-label={t('tools.applyToTeam', { name: catalogName(item) })}
              onClick={() => local.apply?.(item)}
            >
              {t('tools.catalogEntryApplyToTeam')}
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
                  {item.verified ? t('tools.checkAgain') : t('tools.checkConnection')}
                </button>
              )}
              {!item.pluginId && (
                <button
                  className="link"
                  type="button"
                  aria-label={t('tools.delete', { name: catalogName(item) })}
                  disabled={catalog.locked}
                  onClick={() => catalog.manage('remove', item)}
                >
                  {t('tools.catalogEntryDelete')}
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
                <strong>{t('tools.automaticTeamUse')}</strong> · {guidance}
              </p>
              <small>
                {issue ||
                  (shadowed
                    ? t('tools.anotherSourceWithThisNameTakesPriority')
                    : automatic
                      ? t('tools.availableForRelevantTasksThroughAutomaticSelection')
                      : t('tools.checkProjectPermissionsAndIndividualExclusions'))}
                {plan && t('tools.directRunsRequireConfirmationEachTime')}
              </small>
            </>
          ) : plan && unavailable ? (
            <>
              <p>
                <strong>{plan.title}</strong> · {plan.description}
              </p>
              <small>{t('tools.teamRestriction', { reason: skill.reason })}</small>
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
        <small className="ai-reason">{t('tools.anotherSourceWithTheSameNameIs')}</small>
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
