import { counter, t as tr } from './i18n.ts';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { inheritedAutonomy, type AiGlobalSettings } from '../../../packages/contracts/ai.ts';
import { ProjectKnowledge } from './ProjectKnowledge';
import { GitHubSettings } from './GitHubSettings';
import { Tab, Tabs } from '@mui/material';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  FolderOpen,
  LockKeyhole,
  Pencil,
  Trash2,
} from 'lucide-react';
import { type FolderInfo, type Project, type Workflow } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import { OfficeIcon } from './OfficeIcon';
import { Editor, IconPicker, projectPath, type Actions, type Area } from './ManagementForms';
import {
  presets,
  channelExamples,
  channelPresets,
  toggleChannel,
  workflowOptions,
} from './channelPresets';
import ManageBoards from './ManageBoards';
import ManageMembers from './ManageMembers';
import { managementSection } from './Navigation';
import AiSettings from './AiSettings';
import type { AiDrafts } from './aiWorkspace';
import type { StartActions } from './AiStart';

export type SettingsTab = 'settings' | 'ai' | 'knowledge';
export type Panel = {
  kind: 'new' | 'organization' | 'boards' | SettingsTab;
  projectId?: string;
  boardId?: string;
};

interface Props extends Actions {
  aiDrafts: AiDrafts;
  startActions: StartActions;
  selectSettingsTab: (tab: SettingsTab) => void;
  panel: Panel;
  closeBoardEditor?: () => void;
  openEditor?: (edit: string) => void;
  openPost?: (postId: string, runId?: string) => void;
  requestArchive: (project: Project) => void;
  requestDelete: (project: Project) => void;
  projects: Project[];
  close: () => void;
}

const headings = {
  get settings() {
    return tr('projects.projectSettings');
  },
  get organization() {
    return tr('projects.teamRoles');
  },
  get boards() {
    return tr('projects.domainsChannels');
  },
};

export default function Management({
  panel,
  aiDrafts,
  startActions,
  projects,
  close,
  closeBoardEditor,
  openEditor,
  openPost,
  selectSettingsTab,
  requestArchive,
  requestDelete,
  ...actions
}: Props) {
  if (panel.kind === 'new') return <ProjectEditor close={close} {...actions} />;
  const project = projects.find((p) => p.id === panel.projectId);
  return (
    <div className="mg">
      <div className="mg-heading">
        <button type="button" className="plain" onClick={close} disabled={actions.busy}>
          <ArrowLeft size={16} />
          {tr('workflow.backToTask')}
        </button>
        {project && (
          <span>
            <i className="dot" style={{ background: project.color }} />
            {project.name}
          </span>
        )}
      </div>
      {(panel.kind === 'organization' || panel.kind === 'boards' || !project) && (
        <h1>{headings[managementSection(panel.kind)]}</h1>
      )}
      {!project ? (
        <p className="problem" role="alert">
          {tr('projects.projectNotFound')}
        </p>
      ) : panel.kind === 'organization' ? (
        <ManageMembers key={project.id} project={project} {...actions} />
      ) : panel.kind === 'boards' ? (
        <ManageBoards
          key={project.id + '-' + panel.boardId}
          project={project}
          boardId={panel.boardId}
          closeBoardEditor={closeBoardEditor}
          openEditor={openEditor}
          openPost={openPost}
          finishSetup={close}
          openAi={() => selectSettingsTab('ai')}
          {...actions}
        />
      ) : (
        <>
          <div className="mg-title-tabs">
            <h1>{headings.settings}</h1>
            <Tabs
              className="mg-settings-tabs"
              value={panel.kind}
              onChange={(_, tab: SettingsTab) => selectSettingsTab(tab)}
              variant="scrollable"
              aria-label={tr('projects.projectSettings')}
            >
              <Tab
                label={tr('projects.general')}
                value="settings"
                id="general-tab"
                aria-controls="general-panel"
              />
              <Tab
                label={tr('projects.aiWorkspace')}
                value="ai"
                id="ai-tab"
                aria-controls="ai-panel"
              />
              <Tab
                label={tr('projects.projectKnowledge')}
                value="knowledge"
                id="knowledge-tab"
                aria-controls="knowledge-panel"
              />
            </Tabs>
          </div>
          <div
            role="tabpanel"
            id="general-panel"
            aria-labelledby="general-tab"
            hidden={panel.kind !== 'settings'}
          >
            {panel.kind === 'settings' && (
              <Settings
                project={project}
                requestArchive={requestArchive}
                requestDelete={requestDelete}
                {...actions}
              />
            )}
          </div>
          <div
            role="tabpanel"
            id="knowledge-panel"
            aria-labelledby="knowledge-tab"
            hidden={panel.kind !== 'knowledge'}
          >
            {panel.kind === 'knowledge' && (
              <ProjectKnowledge
                key={project.id}
                project={project}
                blocked={startActions.blocked}
                demo={startActions.demo}
                openPost={openPost}
                openEditor={openEditor}
                openAi={() => selectSettingsTab('ai')}
              />
            )}
          </div>
          <div role="tabpanel" id="ai-panel" aria-labelledby="ai-tab" hidden={panel.kind !== 'ai'}>
            {openEditor && !project.archived && (
              <details className="dm-settings">
                <summary>{tr('projects.domainInstructionsAndKnowledge')}</summary>
                <div className="dm-actions">
                  {project.domains
                    ?.filter((d) => !d.archived)
                    .map((d) => (
                      <button
                        className="outline"
                        key={d.id}
                        onClick={() => openEditor('domain:' + d.id)}
                      >
                        <OfficeIcon icon={d.icon} />
                        {d.name}
                      </button>
                    ))}
                  <button className="link" onClick={() => openEditor('new-domain')}>
                    {tr('projects.addDomain')}
                  </button>
                  <button className="link" onClick={() => openEditor('suggest-domains')}>
                    {tr('projects.setUpWithAi')}
                  </button>
                </div>
              </details>
            )}
            <AiSettings
              drafts={aiDrafts}
              actions={startActions}
              initialPage={
                panel.boardId === 'team' ||
                panel.boardId === 'start' ||
                panel.boardId === 'tools' ||
                panel.boardId === 'advanced'
                  ? panel.boardId
                  : undefined
              }
              active={panel.kind === 'ai'}
              project={project}
              initialRole={project.members.find((m) => m.role === panel.boardId)?.role}
            />
          </div>
        </>
      )}
    </div>
  );
}

function StackSuggestion({
  folder,
  selected,
  change,
}: {
  folder: FolderInfo;
  selected: readonly Workflow[];
  change: (channels: Workflow[]) => void;
}) {
  const has = (...names: string[]) => folder.markers?.some((m) => names.includes(m));
  const stack = [
    has('package.json', 'pnpm-workspace.yaml') && 'Node.js',
    has('tsconfig.json') && 'TypeScript',
    has('pyproject.toml', 'requirements.txt') && 'Python',
    has('Cargo.toml') && 'Rust',
  ].filter(Boolean);
  const recommended: Workflow[] = ['development', 'analysis', 'bug'];
  return (
    <div className="mg-stack-hint">
      {!!stack.length && (
        <>
          <strong>{tr('projects.stackHint', { stack: stack.join(' · ') })}</strong>
          {recommended.some((w) => !selected.includes(w)) && (
            <>
              <p>{tr('projects.recommendedGroup')}</p>
              <button
                type="button"
                className="outline"
                onClick={() => change([...new Set([...selected, ...recommended])])}
              >
                {tr('projects.adoptSuggestion')}
              </button>
            </>
          )}
        </>
      )}
      <p>{tr('projects.scopeNote')}</p>
    </div>
  );
}

function FolderDetails({ info }: { info: FolderInfo }) {
  return (
    <div className="mg-folder">
      <div className="mg-folder-title">
        <LockKeyhole size={15} />
        {tr('ade.folderPolicy')}
      </div>
      <dl>
        <dt>{tr('projects.projectPath')}</dt>
        <dd>{info.path}</dd>
        {!!info.markers?.length && (
          <>
            <dt>{tr('projects.rootSettings')}</dt>
            <dd>{info.markers.join(' · ')}</dd>
          </>
        )}
        <dt>{tr('projects.gitRepository')}</dt>
        <dd>{info.gitRoot || tr('projects.unconfirmed')}</dd>
        {info.branch && (
          <>
            <dt>{tr('projects.branch')}</dt>
            <dd>{info.branch}</dd>
          </>
        )}
        {info.gitCommon && (
          <>
            <dt>{tr('projects.sharedGitDirectory')}</dt>
            <dd>{info.gitCommon}</dd>
          </>
        )}
      </dl>
      {(
        [
          [tr('projects.instructionFiles'), info.guides],
          [tr('desk.skills'), info.skills],
        ] as const
      ).map(([label, items]) =>
        items.length ? (
          <details key={label}>
            <summary>
              {label} {items.length}
              {counter('items')}
            </summary>
            <ul>
              {items.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
          </details>
        ) : (
          <small key={label}>
            {label} {tr('workflow.none')}
          </small>
        ),
      )}
    </div>
  );
}

function ChannelPresets({
  selected,
  change,
}: {
  selected: readonly Workflow[];
  change: (channels: readonly Workflow[]) => void;
}) {
  const match = channelPresets.find(
    (p) =>
      p.channels.length === selected.length && p.channels.every((key, i) => key === selected[i]),
  );
  return (
    <fieldset className="mg-presets">
      <legend>{tr('projects.channelsInTheDefaultDomain')}</legend>
      <small className="mg-hint">
        {tr('projects.selectedChannelsStartInTheDefaultDomainRename')}
      </small>
      <div className="mg-bundles">
        {channelPresets.map((p) => (
          <button
            key={p.label}
            type="button"
            aria-pressed={match === p}
            onClick={() => change(p.channels)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <small className="mg-hint">
        {match?.hint ?? tr('projects.pickYourOwnChannelsOrChooseAPreset')}
      </small>
      <div className="mg-preset-count">
        {tr('projects.channelsToCreate')}
        <span role="status">
          {selected.length ? (
            <>
              {!match && tr('projects.custom')}
              {selected.length}
              {tr('projects.selected')}
            </>
          ) : (
            tr('projects.selectAtLeastOne')
          )}
        </span>
      </div>
      {workflowOptions.map((key) => {
        const preset = presets[key];
        return (
          <label key={key}>
            <input
              type="checkbox"
              checked={selected.includes(key)}
              onChange={() => change(toggleChannel(selected, key))}
            />
            <OfficeIcon icon={preset.icon} />
            <span>
              <span className="mg-example">
                {preset.name}
                <small>{channelExamples[key]}</small>
              </span>
              <small>{preset.collaboration}</small>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

function ProjectEditor({
  project,
  close,
  busy,
  save,
}: Actions & { project?: Project; close: () => void }) {
  const [initial] = useState(project);
  const settings = useQuery({
    queryKey: ['ai', null],
    queryFn: ({ signal }) => api<AiGlobalSettings>('/ai', { signal }),
    enabled: !initial,
    staleTime: 0,
  });
  const inherited = inheritedAutonomy(settings.data?.system.autonomy);
  const [name, setName] = useState(initial?.name ?? '');
  const [suggestion, suggest] = useState('');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [color, setColor] = useState(initial?.color ?? '#5045d5');
  const [icon, setIcon] = useState(initial?.icon ?? 'folder');
  const [selected, setSelected] = useState<readonly Workflow[]>(channelPresets[0].channels);
  const [path, setPath] = useState('');
  const [folder, setFolder] = useState<FolderInfo | null>(null);
  const [checking, setChecking] = useState<'choose' | 'inspect' | null>(null);
  const [error, setError] = useState('');

  async function inspect(choose: boolean) {
    if (checking || busy) return;
    setError('');
    try {
      let target = path.trim();
      if (choose) {
        setChecking('choose');
        const result = await api<{ path: string | null }>('/folders/choose', {
          key: crypto.randomUUID(),
          body: {},
          timeoutMs: 130000,
        });
        if (!result.path) return;
        target = result.path;
        setPath(target);
      }
      setChecking('inspect');
      setFolder(null);
      const info = await api<FolderInfo>('/folders/inspect', {
        key: crypto.randomUUID(),
        body: { path: target },
      });
      setFolder(info);
      setPath(info.path);
      const suggested = info.path.split(/[\\/]/).filter(Boolean).at(-1);
      if (suggested) {
        const nextName = suggested.slice(0, 60);
        if (!name.trim() || name === suggestion) setName(nextName);
        suggest(nextName);
      }
    } catch (err) {
      setError(explain(err));
    } finally {
      setChecking(null);
    }
  }

  function submit() {
    const fields = { name: name.trim(), description: description.trim(), color, icon };
    if (initial)
      return save(projectPath(initial) + '/settings', {
        ...fields,
        version: initial.version,
        archived: initial.archived,
      });
    return save('/projects', { ...fields, path: folder!.path, presets: selected });
  }

  return (
    <Editor
      title={initial ? tr('projects.editProject') : tr('projects.addProject')}
      label={initial ? tr('projects.save') : tr('projects.addProject2')}
      width={initial ? 'sm' : 'md'}
      close={close}
      closeOnSave={!!initial}
      busy={busy || !!checking}
      submit={submit}
      stale={initial?.version !== project?.version}
      disabled={!name.trim() || (!initial && (!folder || !selected.length))}
    >
      {!initial && (
        <div className="mg-path">
          <label htmlFor="mg-path">{tr('projects.projectFolder')}</label>
          <div>
            <input
              id="mg-path"
              required
              placeholder={tr('projects.selectAFolderOrPasteAPath')}
              value={path}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (path.trim()) void inspect(false);
                }
              }}
              onChange={(e) => {
                setPath(e.target.value);
                setFolder(null);
                setError('');
              }}
            />
            <button type="button" className="outline" onClick={() => void inspect(true)}>
              <FolderOpen size={16} />
              {tr('projects.browse')}
            </button>
            <button
              type="button"
              className="outline"
              disabled={!path.trim()}
              onClick={() => void inspect(false)}
            >
              {tr('projects.checkPath')}
            </button>
          </div>
          {checking && (
            <small role="status">
              {checking === 'choose'
                ? tr('projects.selectAFolderOrCancel')
                : tr('projects.checkingFolder')}
            </small>
          )}
          {error && (
            <div className="problem" role="alert">
              {error}
            </div>
          )}
          {folder ? (
            <FolderDetails info={folder} />
          ) : (
            <small>{tr('projects.choosingAFolderFillsTheNameAndPath')}</small>
          )}
        </div>
      )}
      <label>
        {tr('projects.projectName')}
        <input
          required
          autoFocus={!!initial}
          maxLength={60}
          placeholder={tr('projects.projectName')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {!initial && (
        <div className="mg-registration-summary">
          <strong>{tr('projects.defaultDomain')}</strong>
          <span role="status">
            {selected.length
              ? selected.map((key) => presets[key].name).join(' · ')
              : tr('projects.selectAtLeastOneChannel')}
          </span>
        </div>
      )}
      {!initial && folder && (
        <StackSuggestion folder={folder} selected={selected} change={setSelected} />
      )}
      <details className="mg-registration-options" open={!!initial || undefined}>
        <summary>
          {initial ? tr('projects.projectAppearance') : tr('projects.channelsAndAppearance')}
        </summary>
        <div className={initial ? 'mg-fields' : 'mg-columns'}>
          <div className="mg-fields">
            <div className="mg-name-color">
              <label>
                {tr('projects.color')}
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
              </label>
            </div>
            <label>
              {tr('projects.description')}
              <textarea
                rows={3}
                placeholder={tr('projects.projectGoalsAndScope')}
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <IconPicker value={icon} change={setIcon} />
          </div>
          {!initial && <ChannelPresets selected={selected} change={setSelected} />}
        </div>
      </details>
      {!initial && (
        <div className="project-note" role="status">
          {!settings.data
            ? tr('ade.checkInheritance')
            : inherited
              ? tr('ade.registration')
              : tr('projects.adds10AiTeamMembersSourceFilesStay')}
          {inherited?.apply && ' ' + tr('ade.applyHint')}
        </div>
      )}
    </Editor>
  );
}

function Settings({
  project,
  busy,
  save,
  requestArchive,
  requestDelete,
}: Area & Pick<Props, 'requestArchive' | 'requestDelete'>) {
  const [editing, setEditing] = useState(false);
  const locked = !project.archived && project.running > 0;
  const ArchiveIcon = project.archived ? ArchiveRestore : Archive;
  return (
    <>
      <div className="mg-settings">
        <section>
          <div className="mg-line">
            <h2>
              <span style={{ color: project.color }}>
                <OfficeIcon icon={project.icon} size={20} />
              </span>
              {project.name}
            </h2>
            <button className="outline" disabled={busy} onClick={() => setEditing(true)}>
              <Pencil size={14} />
              {tr('delivery.edit')}
            </button>
          </div>
          <p className="mg-text">{project.description || tr('projects.noDescriptionYet')}</p>
          <dl>
            <dt>{tr('projects.projectStatus')}</dt>
            <dd>{project.archived ? tr('projects.archived2') : tr('projects.enabled')}</dd>
            <dt>{tr('projects.activeTeamMembers')}</dt>
            <dd>
              {project.members.filter((m) => m.active).length}
              {counter('people')}
            </dd>
            <dt>{tr('projects.activeChannels')}</dt>
            <dd>
              {
                project.boards.filter(
                  (b) =>
                    b.active &&
                    !b.archived &&
                    !project.domains?.some((d) => d.id === b.domainId && d.archived),
                ).length
              }
              {counter('items')}
            </dd>
            <dt>{tr('projects.activeTasks')}</dt>
            <dd>
              {project.running}
              {counter('entries')}
            </dd>
          </dl>
        </section>
        <section>
          <h2>
            <FolderOpen size={18} />
            {tr('projects.projectFolder')}
          </h2>
          {project.folder ? (
            <>
              <FolderDetails info={project.folder} />
              <small className="mg-text">
                {tr('projects.changingFolderDetailsRemovesAllUnsentInstructionsComments')}
              </small>
            </>
          ) : (
            <p className="mg-text">{tr('projects.thisSampleProjectHasNoLocalFolder')}</p>
          )}
        </section>
      </div>
      {!project.archived && project.folder && <GitHubSettings id={project.id} key={project.id} />}
      <section className="mg-line mg-archive">
        <p className="mg-text">
          {project.archived
            ? tr('projects.restoreThisProjectToStartNewTasks')
            : locked
              ? tr('projects.waitForAllTasksToFinishBeforeArchiving')
              : tr('projects.archivingKeepsExistingTasksAndReports')}
        </p>
        <button
          className="outline"
          disabled={busy || locked}
          onClick={() => requestArchive(project)}
        >
          <ArchiveIcon size={15} />
          {project.archived ? tr('projects.restoreProject') : tr('projects.archiveProject')}
        </button>
      </section>
      {project.archived && (
        <section className="mg-line mg-archive mg-delete-row">
          <p className="mg-text">
            {tr('projects.permanentDeletionRemovesTasksAndReportsTheOriginal')}
          </p>
          <button
            className="outline mg-delete"
            disabled={busy || project.running > 0}
            onClick={() => requestDelete(project)}
          >
            <Trash2 size={15} />
            {tr('projects.deleteProjectPermanently')}
          </button>
        </section>
      )}
      {editing && (
        <ProjectEditor project={project} close={() => setEditing(false)} save={save} busy={busy} />
      )}
    </>
  );
}
