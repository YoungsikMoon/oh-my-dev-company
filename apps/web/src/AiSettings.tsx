import { t } from './i18n.ts';
import { lazy, Suspense, useState, useEffect, useRef, type ReactNode } from 'react';
import {
  LockKeyhole,
  RefreshCw,
  Boxes,
  ChevronRight,
  ExternalLink,
  FolderSearch,
  Monitor,
  Rocket,
  Settings2,
  Users,
} from 'lucide-react';
import type { AiMember, AiSettingsData, CatalogItem } from '../../../packages/contracts/ai.ts';
import {
  defaultTurnBudget,
  maxTurnBudget,
  type Project,
  type Role,
} from '../../../packages/contracts/index.ts';
import { projectPath } from './ManagementForms';
import { ProjectTools } from './AiChecks';
import { CheckEnvironmentPanel } from './CheckEnvironmentPanel';
import { useAiSettings, WorkRules } from './useAiSettings';
import { AutonomySettings } from './AutonomySettings';
import { AiModelSettings } from './AiModelSettings';
import { Avatar } from './Avatar';
import { ToolAddDialog } from './ToolAddDialog';
import { TaskToolApply } from './TaskToolApply';
import { AiStart, SourceFiles, useCommonAi, type StartActions } from './AiStart';
import { ProjectSkillAutomation } from './ProjectSkillAutomation';
import { extendedSkills } from './skillOffer';
import {
  sourcesOf,
  connectionReady,
  staffSummary,
  type AiPage,
  type AiDrafts,
} from './aiWorkspace';
import type { GlobalPage } from './GlobalSettings';
import './aiSettings.css';
import { DailyTeamLimit, dailyProblem } from './DailyTeamLimit';
import './aiWorkspace.css';

const GlobalSettings = lazy(() => import('./GlobalSettings'));
const AiCatalog = lazy(() =>
  import('./AiCatalog').then(({ AiCatalog }) => ({ default: AiCatalog })),
);

const scopes = {
  get project() {
    return t('tools.thisProject');
  },
  get member() {
    return t('tools.perTeamMember');
  },
};
type Scope = keyof typeof scopes;

function sourceProblem(policy: AiSettingsData['project']) {
  const limitError = dailyProblem(policy.dailyTeamCalls);
  if (limitError) return limitError;
  const files = sourcesOf(policy.sources);
  const folders = sourcesOf(policy.discoveryFolders ?? []);
  if (folders.length > 8) return t('tools.chooseUpToEightFoldersForAutomatic');
  if (folders.includes('.') && folders.length > 1) return t('tools.enterJustAPeriodToSearchThe');
  if (files.length > 8) return t('tools.selectUpToEightFiles');
  if (
    files.some(
      (file) =>
        file.length > 300 ||
        /[:*?"<>|\x00-\x1f]/.test(file) ||
        file.split('/').some((s) => !s || s.startsWith('.')),
    )
  ) {
    return t('tools.enterRelativePathsToRegularNonHidden');
  }
  if (policy.enabled && !files.length && !folders.length && !extendedSkills(policy))
    return t('tools.chooseFilesOrFoldersToSearchTo');
  return '';
}

function SharedSources({
  data: { project, inventory, connection, teamUsage, version },
  projectInfo,
  demo,
  change,
}: {
  data: AiSettingsData;
  projectInfo: Project;
  demo: boolean;
  change: (patch: Partial<AiSettingsData['project']>) => void;
}) {
  const hasFolder = !!projectInfo.folder;
  const extended = extendedSkills(project);
  const fault = sourceProblem(project);
  return (
    <section>
      <h2>
        <LockKeyhole size={17} /> {t('tools.sharingWithCodex')}
      </h2>
      {!hasFolder && (
        <p className="ai-note">
          {extended
            ? t('tools.analyzeInstructionsAndAttachmentsWithoutAProject')
            : t('tools.toAnalyzeWithoutFilesEnableExtendedAutomatic')}
          {t('tools.developmentTasksRequireAProjectFolder')}
        </p>
      )}
      <p className="mg-text" id="ai-disclosure">
        {t('tools.startingATaskSendsInstructionsAttachedFrames')}
        {extended &&
          project.skillAutomation?.media &&
          t('tools.onlyThePrimaryAssigneeFrameAnalystAnd')}
        {extended &&
          project.skillAutomation?.web &&
          t('tools.researchMaySendPublicSearchTermsDerived')}
        {project.autonomy?.enabled && project.autonomy.apply
          ? t('ade.projectDisclosure')
          : t('tools.excludeSecretsAndPersonalInformationAllowedExternal')}
      </p>
      <fieldset>
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.directorEnabled === true}
            disabled={demo}
            aria-describedby="ai-director-info"
            onChange={(e) => change({ directorEnabled: e.target.checked })}
          />
          {t('tools.chatWithTheAiDirectorInThis')}
        </label>
        <p className="mg-text" id="ai-director-info">
          {t('tools.sendingAMessageSharesTheProjectName')}
        </p>
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.enabled}
            disabled={!hasFolder && !extended && !project.enabled}
            aria-describedby="ai-disclosure"
            onChange={(e) => change({ enabled: e.target.checked })}
          />
          {t('tools.allowThisProjectToSendReviewedMaterials')}
        </label>
        {project.enabled && !connection?.ready && (
          <p className="ai-warn">{t('tools.beforeStartingRealTasksCheckCodexUnder')}</p>
        )}
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.localChecks === true}
            disabled={!hasFolder}
            aria-describedby="ai-local-checks"
            onChange={(e) =>
              change({
                localChecks: e.target.checked,
                ...(!e.target.checked && { fullVitest: undefined }),
              })
            }
          />
          {t('tools.allowAutomaticVitestAndTypescriptChecksDuring')}
        </label>
        <p className="mg-text" id="ai-local-checks">
          <strong>{t('tools.onlyEnableThisForTrustedProjects')}</strong>{' '}
          {t('tools.aiSettingsRunsProjectTestsAndInstalledPackagesIn')}
        </p>
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.languageChecks === true}
            disabled={!hasFolder}
            aria-describedby="ai-language-checks"
            onChange={(e) => change({ languageChecks: e.target.checked })}
          />
          {t('tools.allowPythonAndRustTestsDuringDevelopment')}
        </label>
        <p id="ai-language-checks" className="mg-text">
          {t('tools.runsTrustedProjectTestsAndBuildCode')}
        </p>
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.browserChecks === true}
            disabled={!hasFolder}
            aria-describedby="browser-qa-info"
            onChange={(e) => change({ browserChecks: e.target.checked })}
          />
          {t('tools.testPagesInAnIsolatedBrowserWindows')}
        </label>
        {project.browserChecks && (
          <p className="mg-text" id="browser-qa-info">
            {t('tools.onlyAllowTrustedTestPagesSpecifyThe')}
          </p>
        )}
        {hasFolder && !demo && (
          <CheckEnvironmentPanel
            projectId={projectInfo.id}
            version={version}
            localChecks={project.localChecks}
            fullVitest={project.fullVitest}
            onChange={(fullVitest) => change({ fullVitest })}
          />
        )}
        <label>
          {t('tools.codexCallLimitPerTask')}
          <select
            value={project.turnBudget ?? defaultTurnBudget}
            aria-describedby="ai-budget-info"
            onChange={(event) => change({ turnBudget: Number(event.target.value) })}
          >
            {Array.from({ length: maxTurnBudget - 2 }, (_, i) => i + 3).map((limit) => (
              <option key={limit} value={limit}>
                {t('tools.upTo', { count: limit })}
                {limit === defaultTurnBudget ? t('tools.aiSettingsDefault') : ''}
              </option>
            ))}
          </select>
          <small id="ai-budget-info">{t('tools.eachTaskOrFollowUpNeedsAt')}</small>
        </label>
        <DailyTeamLimit
          value={project.dailyTeamCalls}
          usage={teamUsage}
          change={(dailyTeamCalls) => change({ dailyTeamCalls })}
        />
      </fieldset>
      <fieldset disabled={!hasFolder}>
        <label>
          {t('tools.foldersToSearchForTaskFilesOptional')}
          <textarea
            rows={2}
            value={(project.discoveryFolders ?? []).join('\n')}
            spellCheck={false}
            aria-describedby="ai-discover-info"
            maxLength={2500}
            placeholder={'src\ntests'}
            onChange={(e) => change({ discoveryFolders: e.target.value.split('\n') })}
          />
          <small id="ai-discover-info">{t('tools.findRelevantCodeAndTestsInGit')}</small>
        </label>
        {!!sourcesOf(project.discoveryFolders ?? []).length && (
          <label className="ai-check">
            <input
              type="checkbox"
              checked={!!project.createFiles}
              onChange={(e) =>
                change({
                  createFiles: e.target.checked,
                  ...(!e.target.checked && { fileOperations: false }),
                })
              }
            />
            {t('tools.allowUpToFourNewJsOr')}
          </label>
        )}
        {!!sourcesOf(project.discoveryFolders ?? []).length && project.createFiles && (
          <label className="ai-check">
            <input
              type="checkbox"
              checked={project.fileOperations === true}
              onChange={(e) => change({ fileOperations: e.target.checked })}
            />
            {t('tools.allowFileMovesDeletionsNewSubfoldersSchemas')}
          </label>
        )}
        <SourceFiles
          project={projectInfo}
          files={project.sources}
          change={(sources) => change({ sources })}
          disabled={demo || !hasFolder}
          manual
        />
        {fault && (
          <p className="ai-warn" role="alert">
            {fault}
          </p>
        )}
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.useGuides}
            onChange={(e) => change({ useGuides: e.target.checked })}
          />
          {t('tools.includeTheProjectInstructionsFileInRequests')}
        </label>
        <p className="mg-text">
          {t('tools.omdcChecksAgentsOverrideMdInThe')}
          <br />
          {inventory && !inventory.providers
            ? t('tools.aiSettingsLastScan') +
              (inventory.guides.join(' · ') || t('tools.noInstructionFileFound'))
            : t('tools.scanTheProjectFolderBelowToSee')}
        </p>
      </fieldset>
    </section>
  );
}

const pages = [
  {
    id: 'start',
    get label() {
      return t('tools.getStarted');
    },
    icon: Rocket,
  },
  {
    id: 'team',
    get label() {
      return t('tools.aiTeam');
    },
    icon: Users,
  },
  {
    id: 'tools',
    get label() {
      return t('tools.toolsAndSkills');
    },
    icon: Boxes,
  },
  {
    id: 'advanced',
    get label() {
      return t('tools.advanced');
    },
    icon: Settings2,
  },
] as const;

function Staff({
  data,
  project,
  role,
  select,
  tools,
  children,
}: {
  data: AiSettingsData;
  project: Project;
  role: Role;
  select: (r: Role) => void;
  tools: (r: Role) => void;
  children: ReactNode;
}) {
  const member = project.members.find((m) => m.role === role);
  const summary = staffSummary(data, role);
  return (
    <div className="aw-team">
      <div className="aw-roster">
        <div className="aw-heading">
          <h2>
            {t('tools.teamMembers')} <span>{project.members.length}</span>
          </h2>
          <small>{t('tools.chooseATeamMemberToViewTheir')}</small>
        </div>
        <div className="aw-people" role="group" aria-label={t('tools.selectTeamMember')}>
          {project.members.map((m) => {
            const stats = staffSummary(data, m.role);
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={role === m.role}
                onClick={() => select(m.role)}
              >
                <Avatar size={34} name={m.name} role={m.role} />
                <span>
                  <b>{m.name}</b>
                  <small>
                    {m.position}
                    {m.active ? '' : t('tools.inactive')}
                  </small>
                </span>
                <span className="aw-stats">
                  <b>{stats.model}</b>
                  <small>
                    {t('tools.skillsTools', {
                      skills: stats.skills.length,
                      tools: stats.tools.length,
                    })}
                  </small>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {member && (
        <div className="aw-card">
          <div className="aw-person">
            <Avatar size={42} name={member.name} role={member.role} />
            <div>
              <strong>{member.name}</strong>
              <p className="mg-text">
                {member.position}
                {member.active ? '' : t('tools.inactive')}
              </p>
            </div>
            <button className="outline" type="button" onClick={() => tools(role)}>
              <Boxes size={15} />
              {t('tools.manageTools')}
            </button>
          </div>
          <p>
            {member.responsibility || member.specialty || t('tools.noResponsibilitiesAssigned')}
          </p>
          <dl className="aw-scope">
            <dt>{t('tools.eligibleSkills')}</dt>
            <dd>
              {summary.skills.length > 8 ? (
                <details>
                  <summary>{t('tools.showCandidates', { count: summary.skills.length })}</summary>
                  {summary.skills.join(' · ')}
                </details>
              ) : (
                summary.skills.join(' · ') || t('tools.noSkillsAssigned')
              )}
            </dd>
            <dt>{t('tools.allowedTools')}</dt>
            <dd>{summary.tools.join(' · ') || t('tools.noToolsAssigned')}</dd>
          </dl>
          <p className="mg-text">{t('tools.basicTasksWorkWithoutSkillsOrExternal')}</p>
          {member.skills.length > 0 && (
            <details>
              <summary>{t('tools.skillsListedInTheOrgChart')}</summary>
              {member.skills.join(' · ')}
              <p className="mg-text">{t('tools.namesAddedToTheOrgChartAre')}</p>
            </details>
          )}
          {children}
        </div>
      )}
    </div>
  );
}
export default function AiSettings({
  active,
  project,
  initialRole,
  initialPage,
  actions,
  drafts,
}: {
  active: boolean;
  project: Project;
  initialRole?: Role;
  initialPage?: AiPage;
  actions: StartActions;
  drafts: AiDrafts;
}) {
  const { data, loading, busy, stale, dirty, run, edit, reload, footer, feedback } =
    useAiSettings<AiSettingsData>(
      projectPath(project) + '/ai',
      project.id,
      active,
      project.archived,
      ({ version, project: { defaultParallel: _legacy, ...local }, members }) => ({
        version,
        project: {
          ...local,
          turnBudget: local.turnBudget ?? defaultTurnBudget,
          sources: sourcesOf(local.sources),
          discoveryFolders: sourcesOf(local.discoveryFolders ?? []),
          fileOperations:
            !!local.fileOperations &&
            !!local.createFiles &&
            !!sourcesOf(local.discoveryFolders ?? []).length,
          createFiles: !!local.createFiles && !!sourcesOf(local.discoveryFolders ?? []).length,
        },
        members,
      }),
      drafts,
    );
  const incoming = initialRole ? 'team' : initialPage;
  const [page, setPage] = useState<AiPage>(incoming ?? 'start');
  const [role, setRole] = useState<Role>(initialRole ?? 'lead');
  const [scope, setScope] = useState<Scope>('project');
  const [global, setGlobal] = useState<GlobalPage>();
  const [adding, setAdding] = useState<{ kind: CatalogItem['kind']; sample?: string }>();
  const [applying, setApplying] = useState<{ item: CatalogItem; tool?: string; role?: Role }>();
  const [notice, notify] = useState('');
  const [addition, setAddition] = useState<{
    kind: CatalogItem['kind'];
    version: number;
    known: Set<string>;
  }>();
  const [visitedTools, setVisited] = useState(incoming === 'tools');
  const common = useCommonAi(active && (page === 'start' || page === 'tools'));
  useEffect(() => {
    if (incoming) {
      setPage(incoming);
      if (incoming === 'tools') setVisited(true);
      const scroller = heading.current?.closest('.desk-management');
      if (scroller) scroller.scrollTop = 0;
    }
    if (initialRole) setRole(initialRole);
  }, [incoming, initialRole]);
  const heading = useRef<HTMLDivElement>(null);
  function pickPage(next: AiPage) {
    setPage(next);
    actions.selectPage(next);
    if (next === 'tools') setVisited(true);
    const scroller = heading.current?.closest('.desk-management');
    if (scroller) scroller.scrollTop = 0;
  }
  if (!active) return null;
  if (!data) return loading;
  const member = data.members[role] ?? { model: '', effort: '', allow: [], required: [] };
  const setMember = (patch: Partial<AiMember>) =>
    edit({ ...data, members: { ...data.members, [role]: { ...member, ...patch } } });
  const patchProject = (patch: Partial<AiSettingsData['project']>) =>
    edit({ ...data, project: { ...data.project, ...patch } });
  const tools = (target?: Role) => {
    if (target) setRole(target);
    setScope(target ? 'member' : 'project');
    pickPage('tools');
  };
  const fault = sourceProblem(data.project);
  const locked = dirty || busy || stale || !!common.pending || project.archived;
  const openGlobal = (kind: GlobalPage) => {
    if (!locked) setGlobal(kind);
  };
  const overlay = adding || applying || global;
  // Project permissions are refreshed separately from the global add request.
  // Only highlight a unique addition in the new inventory. This never grants access.
  const additions =
    addition && data.version === addition.version + 1
      ? data.inventory?.items.filter(
          (item) => item.managed && item.kind === addition.kind && !addition.known.has(item.id),
        )
      : undefined;
  const selected = project.members.find((m) => m.role === role);
  return (
    <div className="ai-settings aw-workspace" ref={heading}>
      <div className="aw-bar">
        <div className="aw-pages" role="group" aria-label={t('tools.aiWorkspaceMenu')}>
          {pages.map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} aria-pressed={page === id} onClick={() => pickPage(id)}>
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="plain"
          disabled={busy || !!common.pending}
          onClick={() => void reload()}
        >
          <RefreshCw size={14} />
          {t('tools.reload')}
        </button>
      </div>
      {project.archived && <p className="ai-note">{t('tools.thisProjectIsArchivedRestoreItTo')}</p>}
      {page === 'team' && !actions.demo && connectionReady(data.connection) && (
        <div className="aw-connect">
          <span>
            {extendedSkills(data.project)
              ? t('tools.extendedSelectionChooseSkillsForEachTeam')
              : t('tools.applyRecommendedSettingsSoTeamMembersCan')}
          </span>
          <button type="button" className="link" onClick={() => pickPage('start')}>
            {t('tools.automaticSkillSelection')}
            <ChevronRight size={14} />
          </button>
        </div>
      )}
      {page !== 'start' && !actions.demo && !connectionReady(data.connection) && (
        <div className="aw-connect">
          <span>{t('tools.checkTheCodexConnectionBeforeAssigningYour')}</span>
          <button type="button" className="link" onClick={() => pickPage('start')}>
            {t('tools.getStarted')}
            <ChevronRight size={14} />
          </button>
        </div>
      )}
      <div
        role="region"
        aria-label={project.name + ' · ' + pages.find((p) => p.id === page)?.label}
        aria-busy={busy}
      >
        <fieldset disabled={busy || stale || project.archived || !!common.pending}>
          {page === 'start' && (
            <AiStart
              actions={actions}
              data={data}
              common={common}
              dirty={dirty}
              edit={patchProject}
              project={project}
              advanced={() => pickPage('advanced')}
              tools={() => tools()}
              fault={fault}
            />
          )}
          {page === 'team' && (
            <Staff project={project} data={data} role={role} select={setRole} tools={tools}>
              <AiModelSettings
                models={data.connection?.models ?? []}
                inherited={[data.project, data.system]}
                value={member}
                change={setMember}
              />
            </Staff>
          )}
          {(visitedTools || page === 'tools') && (
            <div hidden={page !== 'tools'}>
              <div className="aw-controls">
                <div className="ai-types" role="group" aria-label={t('tools.scope')}>
                  <button
                    type="button"
                    disabled={locked}
                    aria-haspopup="dialog"
                    onClick={() => openGlobal('skill')}
                  >
                    {t('tools.allProjects')}
                    <ExternalLink size={13} />
                  </button>
                  {(Object.keys(scopes) as Scope[]).map((v) => (
                    <button
                      type="button"
                      key={v}
                      aria-pressed={scope === v}
                      onClick={() => setScope(v)}
                    >
                      {scopes[v]}
                    </button>
                  ))}
                </div>
                {scope === 'member' && (
                  <select
                    aria-label={t('tools.assignee')}
                    value={role}
                    onChange={(e) => setRole(e.target.value as Role)}
                  >
                    {project.members.map((m) => (
                      <option key={m.id} value={m.role}>
                        {m.name} · {m.position}
                        {!m.active && t('tools.aiSettingsInactive')}
                      </option>
                    ))}
                  </select>
                )}
                <span className="aw-location">
                  {project.name} / {scope === 'project' ? t('tools.entireTeam') : selected?.name}
                </span>
              </div>
              <div className="aw-scans">
                <button
                  type="button"
                  className="outline"
                  onClick={() => void common.run('discover')}
                  disabled={locked || common.busy || actions.demo}
                >
                  <Monitor size={15} />
                  {t('tools.scanThisComputer')}
                </button>
                <button
                  type="button"
                  className="outline"
                  onClick={() => void run('discover')}
                  disabled={locked || !project.folder || actions.demo}
                >
                  <FolderSearch size={15} />
                  {t('tools.scanProjectInstructionsAndTools')}
                </button>
                <small>
                  {actions.demo
                    ? t('tools.testModeSkipsRealFileAndConnection')
                    : dirty
                      ? t('tools.saveOrDiscardChangesFirst')
                      : t('tools.reviewSkillsWithChangedInstructionsBeforeAllowing')}
                </small>
              </div>
              {common.pending && (
                <div role="status" className="ai-note">
                  {t('tools.checkingForChanges')}
                </div>
              )}
              {common.error && !adding && (
                <div role="alert" className="ai-warn">
                  {common.error}
                </div>
              )}
              {notice && (
                <div className="ai-note" role="status">
                  {notice}
                  <button className="link" type="button" onClick={() => notify('')}>
                    {t('tools.close')}
                  </button>
                </div>
              )}
              {scope === 'project' && (
                <ProjectSkillAutomation
                  data={data}
                  projectId={project.id}
                  dirty={dirty}
                  edit={patchProject}
                  advanced={() => pickPage('advanced')}
                />
              )}
              <Suspense fallback={<p className="wait">{t('tools.loadingTools')}</p>}>
                <AiCatalog
                  data={data}
                  revealId={additions?.length === 1 ? additions[0].id : undefined}
                  dirty={dirty}
                  project={project}
                  role={role}
                  scope={scope}
                  locked={locked || common.busy || !common.data}
                  editMember={tools}
                  editProject={() => tools()}
                  openGlobal={openGlobal}
                  add={(kind, sample) => {
                    setAddition(undefined);
                    common.clearError();
                    notify('');
                    setAdding({ kind, sample });
                  }}
                  apply={(item, tool) => {
                    notify('');
                    setApplying({ item, tool, role: scope === 'member' ? role : undefined });
                  }}
                  onValues={(mcpValues) => patchProject({ mcpValues })}
                  change={({ allow, required, exclude }) =>
                    scope === 'member'
                      ? setMember({ allow, required, exclude })
                      : patchProject({
                          allow,
                          mcpValues: Object.fromEntries(
                            Object.entries(data.project.mcpValues ?? {}).filter(([key]) =>
                              allow.includes(key),
                            ),
                          ),
                        })
                  }
                />
              </Suspense>
              <details className="aw-history">
                <summary>{t('tools.recentActivityAndScanDetails')}</summary>
                <ProjectTools
                  data={data}
                  hasFolder={!!project.folder && !actions.demo}
                  dirty={dirty}
                  scan={() => void run('discover')}
                />
              </details>
            </div>
          )}
          {page === 'advanced' && (
            <>
              {!actions.demo && (
                <AutonomySettings
                  project={{
                    data,
                    hasFolder: !!project.folder,
                    locked,
                    openGlobal: () => openGlobal('autonomy'),
                  }}
                  value={data.project.autonomy}
                  change={(autonomy) => patchProject({ autonomy })}
                />
              )}
              <SharedSources
                data={data}
                projectInfo={project}
                demo={actions.demo}
                change={patchProject}
              />
              <AiModelSettings
                models={data.connection?.models ?? []}
                inherited={[data.system]}
                value={data.project}
                change={patchProject}
                restriction={{
                  ids: data.project.models,
                  change: (models) => patchProject({ models }),
                }}
              />
              <WorkRules
                value={data.project.instructions}
                change={(instructions) => patchProject({ instructions })}
              />
              <div className="aw-scans">
                <button
                  type="button"
                  className="outline"
                  disabled={locked}
                  onClick={() => openGlobal('rules')}
                >
                  {t('tools.sharedInstructions')}
                  <ExternalLink size={14} />
                </button>
                <small>
                  {dirty
                    ? t('tools.saveProjectChangesFirst')
                    : t('tools.enterRulesThatApplyAcrossProjectsOnce')}
                </small>
              </div>
            </>
          )}
        </fieldset>
      </div>
      {!overlay &&
        (dirty || busy || stale || feedback) &&
        footer(() => {
          if (fault) pickPage('advanced');
          return fault;
        })}
      {adding && (
        <ToolAddDialog
          {...adding}
          busy={common.busy}
          error={common.error}
          onClose={() => {
            setAdding(undefined);
            common.clearError();
          }}
          onAdd={async (add) => {
            if (!(await common.run('save', { add }))) return false;
            setAddition({
              kind: add.kind,
              version: data.version,
              known: new Set(data.inventory?.items.map((entry) => entry.id)),
            });
            setAdding(undefined);
            notify(
              add.kind === 'skill'
                ? t('tools.skillAddedCheckAvailabilityAndRestrictionsBefore')
                : add.kind === 'plugin'
                  ? t('tools.reviewAndAllowEachIncludedSkillAnd')
                  : t('tools.serverRegisteredCheckItsGlobalConnectionBefore'),
            );
            return true;
          }}
        />
      )}
      {applying && (
        <TaskToolApply
          {...applying}
          data={data}
          project={project}
          close={() => setApplying(undefined)}
          onSaved={() => {
            setApplying(undefined);
            notify(t('tools.scopeSavedChangesApplyToTheNext'));
          }}
        />
      )}
      {global && (
        <Suspense fallback={<p className="wait">{t('tools.openingSettings')}</p>}>
          <GlobalSettings
            demo={actions.demo}
            initialPage={global}
            close={() => setGlobal(undefined)}
          />
        </Suspense>
      )}
    </div>
  );
}
