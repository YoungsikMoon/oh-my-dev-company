import { t } from './i18n.ts';
import type { CatalogItem } from '../../../packages/contracts/ai.ts';
import { inboxId } from '../../../packages/contracts/ai.ts';
import type { CatalogProps } from './AiCatalog';
import { missingFields, permissionIssue, supportsTool } from './catalogModel';
import { ToolInputs } from './ToolInputs';

export function CatalogTools({
  item,
  catalog,
  allow,
  remaining,
  choose,
  inline,
}: {
  item: CatalogItem;
  catalog: CatalogProps;
  allow: string[];
  remaining: number;
  choose: (id: string, selected: boolean) => void;
  inline?: { canGrant: boolean };
}) {
  const internal = item.id === inboxId;
  const tools = item.tools ?? item.verified?.tools.map((tool) => tool.name) ?? [];
  const project = catalog.scope !== 'system' ? catalog.data.project : undefined;
  const selected = allow.includes(item.id);
  const count = tools.filter((name) => allow.includes(item.id + '#' + name)).length;
  if (!tools.length) return null;
  const limitReached =
    catalog.scope === 'member' &&
    !internal &&
    (catalog.data.inventory?.items.flatMap(
      (entry) =>
        entry.verified?.tools.filter((tool) => allow.includes(entry.id + '#' + tool.name)) ?? [],
    ).length ?? 0) >= 4;
  const controls = (
    <div className="ai-mcp-tools">
      {internal ? (
        <p>{t('tools.theNextTeamMemberCanReadOne')}</p>
      ) : item.verified && item.managed && item.endpoint ? (
        <p>{t('tools.checkingTheConnectionOnlyFetchesTheTool')}</p>
      ) : null}
      {limitReached && <p className="ai-warn">{t('tools.assignUpToFourExternalQueryTools')}</p>}
      {tools.map((name) => {
        const id = item.id + '#' + name;
        const checked = allow.includes(id);
        const supported = (!inline || inline.canGrant) && supportsTool(item, name);
        const schema = supported && item.verified?.tools.find((tool) => tool.name === name);
        const blocked = !supported
          ? t('tools.unsupportedTool')
          : permissionIssue(catalog, item) ||
            permissionIssue(catalog, item, id) ||
            (!selected ? t('tools.allowTheServerFirst') : '');
        const values = project?.mcpValues?.[id] ?? {};
        const missing = schema && project?.allow.includes(id) ? missingFields(schema, values) : [];
        const assignees =
          catalog.scope !== 'system' && catalog.project
            ? catalog.project.members.filter((m) => {
                const permissions = catalog.data.members[m.role]?.allow;
                return (
                  m.active &&
                  (!internal || m.role !== 'lead') &&
                  permissions?.includes(item.id) &&
                  permissions.includes(id)
                );
              })
            : [];
        return (
          <div key={id} className="catalog-tool">
            <div className="catalog-tool-line">
              <label className="ai-check">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && (!!blocked || !remaining || limitReached)}
                  onChange={(e) => choose(id, e.target.checked)}
                />
                <span>{name}</span>
              </label>
              {catalog.scope !== 'system' &&
                supported &&
                catalog.apply &&
                !(internal && catalog.scope === 'member' && catalog.role === 'lead') && (
                  <button
                    className="outline"
                    type="button"
                    disabled={catalog.locked}
                    aria-label={t('tools.applyToTeam', { name })}
                    onClick={() => catalog.apply?.(item, name)}
                  >
                    {t('tools.catalogEntryApplyToTeam')}
                  </button>
                )}
            </div>
            {schema && schema.description && <small>{schema.description}</small>}
            {blocked && (!inline || supported) && <small className="ai-reason">{blocked}</small>}
            {catalog.scope !== 'system' && supported && (
              <small>
                {t('tools.catalogToolsAssignedTo')}{' '}
                {assignees.map((m) => m.name).join(', ') || t('tools.none')}
                {assignees.length > 0 &&
                (!catalog.data.system.allow.includes(item.id) ||
                  !catalog.data.system.allow.includes(id) ||
                  !project?.allow.includes(item.id) ||
                  !project.allow.includes(id) ||
                  missing.length > 0)
                  ? t('tools.checkPermissionsAndQueryValues')
                  : ''}
              </small>
            )}
            {!!missing.length && (
              <small className="ai-reason">
                {t('tools.requiredQueryValues', { missing: missing.join(', ') })}
              </small>
            )}
            {schema && !!schema.fields.length && catalog.scope === 'project' && checked && (
              <ToolInputs
                tool={schema}
                values={values}
                update={(next) =>
                  catalog.onValues({ ...catalog.data.project.mcpValues, [id]: next })
                }
              />
            )}
            {schema &&
              !!schema.fields.length &&
              catalog.scope === 'member' &&
              project?.allow.includes(id) && (
                <details>
                  <summary>{t('tools.checkProjectQueryValues')}</summary>
                  {schema.fields.map((f) => (
                    <small key={f.name}>
                      {f.name} ·{' '}
                      {(Object.hasOwn(values, f.name) && values[f.name]) || t('tools.notSet')}
                    </small>
                  ))}
                  {catalog.editProject && (
                    <button type="button" className="link" onClick={catalog.editProject}>
                      {t('tools.editInProject')}
                    </button>
                  )}
                </details>
              )}
          </div>
        );
      })}
    </div>
  );
  if (inline) return controls;
  return (
    <details className="catalog-tools">
      <summary>
        {internal
          ? t('tools.teamHandoffInbox')
          : item.verified
            ? t('tools.readOnlyTools')
            : t('tools.discoveredTools')}{' '}
        {t('tools.serversCount', { count: tools.length })}{' '}
        {selected ? t('tools.allow') : t('tools.notAllowed')} {t('tools.toolsSelected', { count })}
      </summary>
      {controls}
    </details>
  );
}
