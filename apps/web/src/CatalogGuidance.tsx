import { t } from './i18n.ts';
import { ChevronRight, Plus } from 'lucide-react';
import { catalogLimits, type CatalogItem } from '../../../packages/contracts/ai.ts';
import type { CatalogProps } from './AiCatalog';
import type { catalogUpdates } from './catalogChangeModel';
import { blockedSkills, kinds, type Kind } from './catalogModel';
import type { SkillInfo } from './skillCatalog';
import { samples } from './ToolAddDialog';

const kindsList = Object.keys(kinds) as Kind[];
type LocalProps = Exclude<CatalogProps, { scope: 'system' }>;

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
      (i) => i.kind === 'skill' && i.managed && !i.pluginId && sample.matches(i.name),
    );
    return existing && skills.get(existing.id)?.status !== 'ready' ? [] : [{ sample, existing }];
  });
  if (!examples.length) return null;
  return (
    <div className="catalog-examples">
      <div>
        <strong>{t('tools.commonWorkflows')}</strong>
        <small>{t('tools.previewASampleBeforeAddingItBasic')}</small>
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
              <strong>{existing?.name ?? sample.name}</strong>
              <small>{existing?.description || sample.description}</small>
              <span>
                {existing ? t('tools.viewAddedSkill') : t('tools.previewSample')}{' '}
                <ChevronRight size={14} />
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
            aria-label={t('tools.manageGlobally', { name: label })}
            onClick={() => catalog.openGlobal?.(kind)}
          >
            {t('tools.catalogGuidanceManageGlobally')}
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
            {t('tools.add', { name: label })}
          </button>
        )}
      </div>
    </div>
  );
}

export function CatalogGuidance({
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
}: {
  local: LocalProps;
  kind: Kind | 'any';
  recommended: boolean;
  filtering: boolean;
  expanded: boolean;
  items: CatalogItem[];
  skills: ReadonlyMap<string, SkillInfo>;
  changes: ReturnType<typeof catalogUpdates>;
  choose: (id: string, selected: boolean) => void;
  reveal: (item: CatalogItem) => void;
}) {
  const {
    scope,
    data: { inventory, project },
  } = local;
  const member = scope === 'member';
  const automatic = project.autoSkills === true;
  const blocked =
    local.project && (kind === 'skill' || kind === 'any')
      ? blockedSkills(
          local.data,
          local.project.members.filter(
            (person) => scope !== 'member' || person.role === local.role,
          ),
        )
      : [];
  return (
    <>
      {recommended && !filtering && (kind === 'any' || kind === 'skill') && local.add && (
        <Recommendations catalog={local} items={items} skills={skills} reveal={reveal} />
      )}
      {kind === 'any' ? (
        <details
          className="catalog-kinds"
          key={recommended ? 'recommended' : 'browse'}
          open={recommended}
        >
          <summary>{t('tools.guidesAndSetup')}</summary>
          {kindsList.map((key) => (
            <KindActions key={key} catalog={local} kind={key} />
          ))}
        </details>
      ) : (
        <KindActions catalog={local} kind={kind} />
      )}
      {local.dirty && (
        <p className="ai-note" role="status">
          {t('tools.saveProjectSettingsBeforeAddingToolsAssigning')}
        </p>
      )}
      {kind === 'plugin' && (
        <p className="mg-text">{t('tools.allowIncludedSkillsAndServersSeparatelyScripts')}</p>
      )}
      {kind === 'mcp' && (
        <p className="mg-text">{t('tools.verifyAndConnectATrustedServerChoose')}</p>
      )}
      {member && (kind === 'skill' || kind === 'any') && (
        <p className="mg-text">
          {expanded
            ? t('tools.fromProjectInstructionsAndThisTeamMember')
            : automatic
              ? t('tools.fromAvailableProjectApprovedSkillsAndThis')
              : t('tools.fromThisTeamMemberSAssignedSkills')}{' '}
          {t('tools.selectUpToTwo')} {!expanded && t('tools.limitedSkillsRequireDirectAssignment')}
          {t('tools.upToAlwaysUseSkillsAreIncluded', { count: catalogLimits.required })}
        </p>
      )}
      {kind === 'skill' && (
        <p className="mg-text">{t('tools.onlySelectedSkillInstructionsGoToCodex')}</p>
      )}
      {!!blocked.length && (
        <div className="ai-warn" role="alert">
          <strong>{t('tools.reviewRequiredSkillsAssigningTheAffectedTeam')}</strong>
          {blocked.map(({ member: m, id, item, reason }) => (
            <div className="catalog-tool-line" key={m.id + id}>
              <div>
                {m.name} · {m.position} /{' '}
                {item?.name ??
                  changes.history.get(id)?.before.name ??
                  t('tools.skillMissingFromList')}{' '}
                ·{' '}
                {!item && changes.history.get(id)?.status === 'review'
                  ? t('tools.reviewTheChangedSkillInTeamMember')
                  : !item && changes.history.get(id)?.status === 'ambiguous'
                    ? t('tools.checkTheSourceOfSkillsWithMatching')
                    : reason}
                {!item && (
                  <details>
                    <summary>{t('tools.skillIdentifier')}</summary>
                    {id}
                  </details>
                )}
              </div>
              {!item && local.scope === 'member' && local.role === m.role ? (
                changes.ids.has(id) && inventory ? (
                  <small>{t('tools.reviewOrRemoveTheAssignmentInThe')}</small>
                ) : (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      if (window.confirm(t('tools.stopRequiringThisSkillForThisTeam')))
                        choose(id, false);
                    }}
                  >
                    {t('tools.stopRequiring')}
                  </button>
                )
              ) : (
                local.editMember && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      local.editMember?.(m.role);
                      if (item) reveal(item);
                    }}
                  >
                    {t('tools.checkSettings', { name: m.name })}
                  </button>
                )
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
