import { t as tr } from './i18n.ts';
import type {
  Project,
  Domain,
  DomainDraft,
  DomainFields,
} from '../../../packages/contracts/index.ts';
import { presets } from './channelPresets.ts';
import { toggleChannel, workflowOptions } from './channelPresets';
import { IconPicker } from './ManagementForms';
import { OfficeIcon } from './OfficeIcon';

export function initialDomain(domain?: Domain): DomainDraft {
  if (domain) {
    const {
      name,
      icon,
      description,
      color,
      roles,
      paths,
      tables,
      skills,
      instructions,
      share,
      relatedIds,
    } = domain;
    return {
      name,
      icon,
      description,
      color,
      roles,
      paths,
      tables,
      skills,
      instructions,
      share,
      relatedIds,
      presets: [],
    };
  }
  return {
    name: '',
    icon: 'folder',
    description: '',
    color: '#6556da',
    paths: [],
    tables: [],
    skills: [],
    instructions: '',
    roles: [],
    relatedIds: [],
    share: false,
    presets: ['general'],
  };
}

export function updateFields(d: DomainDraft): DomainFields {
  const { presets: _, relatedNames: __, ...fields } = d;
  return fields;
}
function toggle<T>(entries: T[], key: T) {
  return entries.includes(key) ? entries.filter((x) => x !== key) : [...entries, key];
}
export function DomainForm({
  project,
  domain,
  d,
  change,
  peers = [],
  review = false,
}: {
  project: Project;
  domain?: Domain;
  d: DomainDraft;
  change: (patch: Partial<DomainDraft>) => void;
  peers?: string[];
  review?: boolean;
}) {
  const related = (project.domains ?? []).filter(
    (a) => a.id !== domain?.id && (!a.archived || d.relatedIds.includes(a.id)),
  );
  function entries(key: 'paths' | 'tables' | 'skills', label: string, placeholder: string) {
    return (
      <label>
        {label}
        <textarea
          rows={2}
          defaultValue={d[key].join('\n')}
          placeholder={placeholder}
          onChange={(e) =>
            change({
              [key]: e.target.value
                .split(key === 'paths' ? /\n/ : /[,\n]/)
                .map((x) => x.trim())
                .filter(Boolean),
            })
          }
        />
      </label>
    );
  }
  return (
    <>
      <div className="mg-name-color">
        <label>
          {tr('projects.domainName')}
          <input
            autoFocus={!review}
            required
            maxLength={60}
            value={d.name}
            placeholder={tr('projects.eGSurveys')}
            onChange={(e) => change({ name: e.target.value })}
          />
        </label>
        <label>
          {tr('projects.color')}
          <input type="color" value={d.color} onChange={(e) => change({ color: e.target.value })} />
        </label>
      </div>
      <label>
        {tr('projects.description')}
        <textarea
          rows={2}
          maxLength={500}
          value={d.description}
          placeholder={tr('projects.describeTheWorkThisDomainCovers')}
          onChange={(e) => change({ description: e.target.value })}
        />
      </label>
      {!domain && (
        <fieldset>
          <legend>{tr('projects.defaultChannels')}</legend>
          <div className="dm-checks">
            {workflowOptions.map((key) => (
              <label key={key} className="mg-toggle" title={presets[key].collaboration}>
                <input
                  type="checkbox"
                  checked={d.presets.includes(key)}
                  onChange={() => change({ presets: toggleChannel(d.presets, key) })}
                />
                <OfficeIcon icon={presets[key].icon} />
                {presets[key].name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <details className="dm-extra">
        <summary>{tr('projects.icon')}</summary>
        <IconPicker value={d.icon} change={(icon) => change({ icon })} />
      </details>
      <details className="dm-extra">
        <summary>
          {tr('projects.aiWorkspace')}{' '}
          {d.share ? tr('projects.sharingContext') : tr('projects.contextSharingOff')}
        </summary>
        <div className="mg-fields">
          <p className="mg-text">{tr('projects.projectRulesAndPermissionsApplyListingPathsOr')}</p>
          <label>
            {tr('projects.domainInstructions')}
            <textarea
              rows={3}
              maxLength={2000}
              value={d.instructions}
              onChange={(e) => change({ instructions: e.target.value })}
              placeholder={tr('projects.keepExistingResponsesCompatible')}
            />
          </label>
          {entries(
            'paths',
            tr('projects.relatedSourcePaths'),
            tr('projects.oneProjectRelativePathPerLineEG'),
          )}
          {entries(
            'tables',
            tr('projects.relatedDatabaseTables'),
            tr('projects.eGSurveysSurveyAnswers'),
          )}
          {entries('skills', tr('projects.skillKeywords'), tr('projects.eGReactApiDesignTesting'))}
          <fieldset>
            <legend>{tr('projects.assignedAiTeam')}</legend>
            <div className="dm-checks">
              {project.members
                .filter((m) => m.active || d.roles.includes(m.role))
                .map((m) => (
                  <label className="mg-toggle" key={m.role} title={m.name}>
                    <input
                      type="checkbox"
                      checked={d.roles.includes(m.role)}
                      onChange={() => change({ roles: toggle(d.roles, m.role) })}
                    />
                    {m.position}
                    {!m.active && tr('projects.inactive')}
                  </label>
                ))}
            </div>
          </fieldset>
          {!!(related.length + peers.length) && (
            <fieldset>
              <legend>{tr('projects.relatedDomains')}</legend>
              <div className="dm-checks">
                {related.map((a) => (
                  <label className="mg-toggle" key={a.id}>
                    <input
                      type="checkbox"
                      checked={d.relatedIds.includes(a.id)}
                      onChange={() => change({ relatedIds: toggle(d.relatedIds, a.id) })}
                    />
                    {a.name}
                    {a.archived && tr('projects.archived')}
                  </label>
                ))}
                {peers.map((name, i) => (
                  <label className="mg-toggle" key={i}>
                    <input
                      type="checkbox"
                      checked={d.relatedNames?.includes(name) ?? false}
                      onChange={() => change({ relatedNames: toggle(d.relatedNames ?? [], name) })}
                    />
                    {name} {tr('projects.new')}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="dm-consent">
            <label className="mg-toggle">
              <input
                type="checkbox"
                checked={d.share}
                onChange={(e) => change({ share: e.target.checked })}
              />
              {tr('projects.shareContextWithAi')}
            </label>
            <small>{tr('projects.theDirectorMaySendDomainAndChannelNames')}</small>
          </div>
        </div>
      </details>
    </>
  );
}
