import { t, language } from './i18n.ts';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Check,
  ChevronRight,
  FilePlus2,
  FolderPlus,
  Rocket,
  Play,
  FileText,
  X,
} from 'lucide-react';
import {
  inheritedAutonomy,
  type AiGlobalSettings,
  type AiSettingsData,
} from '../../../packages/contracts/ai.ts';
import type { ListResult, Project } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import { CodexSetup, useCodexReadiness } from './CodexConnection';
import { accountName } from './codexSetup';
import { hasFiles, hasSources, instructionExample, sourcesOf, type AiPage } from './aiWorkspace';
import { extendedSkills } from './skillOffer';
import { CheckEnvironmentPanel } from './CheckEnvironmentPanel';
import { ProjectSkillAutomation } from './ProjectSkillAutomation';
import { useAiSettings } from './useAiSettings';
import { projectPath } from './ManagementForms';
import { activeBoards } from './domainView';
import { reviewState, stateLabel } from './inboxModel';
import { NewTask } from './NewTask';
import { newDiscussion, practiceProject, type TaskEditor } from './taskPlanning';
import './aiSettings.css';
import './aiWorkspace.css';

export function useCommonAi(active: boolean) {
  return useAiSettings<AiGlobalSettings>('/ai', null, active, false, ({ version, system }) => ({
    version,
    system,
  }));
}
type Common = ReturnType<typeof useCommonAi>;

function Connection({ common, dirty }: { common: Common; dirty: boolean }) {
  if (!common.data) return common.loading;
  return (
    <>
      <CodexSetup
        version={common.data.version}
        connection={common.data.connection}
        dirty={dirty}
        busy={common.busy}
        connect={() => common.run('connect')}
        account={common.account}
      />
      {common.error && (
        <p role="alert" className="ai-warn">
          {common.error}
        </p>
      )}
      {dirty && <p className="mg-text">{t('tools.saveOrDiscardProjectSettingsBelowBefore')}</p>}
    </>
  );
}

export function Welcome({
  add,
  blocked,
  demo = false,
}: {
  add: () => void;
  blocked: boolean;
  demo?: boolean;
}) {
  const common = useCommonAi(!demo);
  const ready = useCodexReadiness(common.data?.connection, !demo);
  const [sample] = useState(practiceProject);
  const [practice, setPractice] = useState<TaskEditor>();
  const desktopSample =
    !demo && '__omdcCanOpenSample' in window && window.__omdcCanOpenSample === true;
  const [opening, setOpening] = useState(false);
  useLayoutEffect(() => {
    if (!opening) return;
    const timer = setTimeout(() => setOpening(false), 3000);
    return () => clearTimeout(timer);
  }, [opening]);
  return (
    <div className="mg ai-settings aw-welcome">
      <div className="aw-kicker">
        <Rocket size={18} /> {t('tools.getStarted')}
      </div>
      <h1>{t('tools.startYourFirstTaskWithTheAi')}</h1>
      <p className="aw-sub">
        {demo ? t('tools.createATaskInTheTestProject') : t('tools.addAProjectOrExploreASample')}
      </p>
      <div className="aw-grid">
        <div className="aw-box">
          <div className="aw-kicker">
            <FolderPlus size={17} /> {t('tools.myProject')}
          </div>
          <h2>
            {demo
              ? t('tools.addTestProject')
              : ready
                ? t('tools.chooseAProjectFolder')
                : t('tools.getStartedWithChatgpt')}
          </h2>
          {demo ? (
            <p className="mg-text">{t('tools.demoModeCannotConnectToCodexOr')}</p>
          ) : (
            <Connection common={common} dirty={false} />
          )}
          <p className="mg-text">
            {demo
              ? t('tools.addTheTestFolderShownWhenThe')
              : inheritedAutonomy(common.data?.system.autonomy)
                ? t('ade.registration')
                : t('tools.chooseALocalFolderSharingMaterialsWith')}
          </p>
          <button
            type="button"
            disabled={blocked || !!common.pending}
            onClick={add}
            className={ready ? 'primary' : 'outline'}
          >
            <FolderPlus size={16} />
            {t('tools.addProject')}
          </button>
        </div>
        <div className="aw-box">
          <div className="aw-kicker">
            <Play size={17} /> {t('tools.tryAnExample')}
          </div>
          <h2>{t('tools.startWithoutSigningIn')}</h2>
          <p className="mg-text">{t('tools.practiceAssigningATaskAboutAnOrder')}</p>
          <button
            type="button"
            className="outline"
            disabled={!!common.pending}
            onClick={() => {
              const form = newDiscussion([sample]);
              setPractice({
                ...form,
                discussion: {
                  ...form.discussion!,
                  input: t('tools.whyAreCanceledOrdersIncludedInSales'),
                },
              });
            }}
          >
            <Play size={16} /> {t('tools.practiceAssigningATask')}
          </button>
          {desktopSample ? (
            <div className="aw-sample">
              <h3>{t('tools.exploreASampleProject')}</h3>
              <p className="mg-text">{t('tools.openASeparateWindowToSeeHow')}</p>
              <button
                type="button"
                className="outline"
                disabled={opening}
                onClick={() => {
                  setOpening(true);
                  window.open(
                    '/board?example=demo&language=' + language(),
                    '_blank',
                    'noopener,noreferrer',
                  );
                }}
              >
                {opening ? t('tools.openingSample') : t('tools.openSampleProject')}{' '}
                <ChevronRight size={16} />
              </button>
              <small role="status">{opening && t('tools.ifTheSampleIsAlreadyOpenSelect')}</small>
            </div>
          ) : (
            <details>
              <summary>{t('tools.exploreACompleteSampleWorkflow')}</summary>
              <p>
                <strong>Windows ZIP</strong>
                {t('tools.fromWindowsZip')} <code>.\omdc.exe --demo</code>
                {t('tools.endCommand')}
              </p>
              <p>
                <strong>{t('tools.fromSource')}</strong> {t('tools.fromSourceFolder')}{' '}
                <code>npm.cmd run demo</code>
                {t('tools.runAndOpen')}
              </p>
              <p>{t('tools.openKeepOrderSearchFiltersToReview')}</p>
            </details>
          )}
        </div>
      </div>
      {practice && (
        <NewTask
          practice
          execution="demo"
          form={practice}
          projects={[sample]}
          edit={setPractice}
          blocked={false}
          busy={false}
          close={() => setPractice(undefined)}
        />
      )}
    </div>
  );
}

export function SourceFiles({
  project,
  files,
  change,
  disabled,
  manual = false,
}: {
  project: Project;
  files: string[];
  change: (files: string[]) => void;
  disabled: boolean;
  manual?: boolean;
}) {
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState('');
  const list = sourcesOf(files);
  // The Windows picker can stay open while another setting is edited or the user leaves.
  const current = useRef<{ list: string[]; change: typeof change } | null>(null);
  useLayoutEffect(() => {
    current.current = disabled ? null : { list, change };
    return () => {
      current.current = null;
    };
  });
  async function pick() {
    if (choosing || disabled) return;
    setChoosing(true);
    setError('');
    try {
      const { path } = await api<{ path: string | null }>(projectPath(project) + '/choose-source', {
        key: crypto.randomUUID(),
        body: {},
        timeoutMs: 115000,
      });
      if (!path || !current.current) return;
      const latest = current.current;
      if (latest.list.some((x) => x.toLowerCase() === path.toLowerCase())) {
        setError(t('tools.thisFileIsAlreadyOnTheList'));
        return;
      }
      latest.change([...latest.list, path]);
    } catch (e) {
      setError(explain(e));
    } finally {
      setChoosing(false);
    }
  }
  return (
    <div className="aw-files">
      <div className="ai-row">
        <strong>{t('tools.alwaysShare8Files', { count: list.length })}</strong>
        <button
          type="button"
          disabled={disabled || choosing || list.length >= 8}
          className="outline"
          onClick={() => void pick()}
        >
          <FilePlus2 size={15} />
          {choosing ? t('tools.choosingFiles') : t('tools.chooseFiles')}
        </button>
      </div>
      {!manual &&
        list.map((f) => (
          <div className="aw-file" key={f}>
            <FileText size={15} />
            <code>{f}</code>
            <button
              type="button"
              className="icon"
              disabled={choosing}
              aria-label={t('tools.stopSharing', { file: f })}
              onClick={() => {
                change(list.filter((x) => x !== f));
                setError('');
              }}
            >
              <X size={15} />
            </button>
          </div>
        ))}
      <details open={manual || undefined}>
        <summary>{t('tools.enterRelativePaths')}</summary>
        <label>
          {t('tools.oneFilePerLineRelativeToThe')}
          <textarea
            rows={3}
            disabled={choosing}
            value={files.join('\n')}
            spellCheck={false}
            maxLength={2500}
            placeholder={'README.md\nsrc/orders.ts'}
            onChange={(e) => {
              change(e.target.value.split('\n'));
              setError('');
            }}
          />
        </label>
      </details>
      <small>{t('tools.shareUpTo48KibOfUtf')}</small>
      {!!error && (
        <span className="ai-warn" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
export type StartActions = {
  demo: boolean;
  selectPage: (next: AiPage) => void;
  blocked: boolean;
  add: () => void;
  compose: (p: Project, withoutFiles?: boolean) => void;
  report: (id: string) => void;
};
function Stage({
  number,
  title,
  done,
  children,
  subtitle,
  keepMounted = false,
}: {
  number: number;
  title: string;
  done: boolean;
  children: ReactNode;
  subtitle: string;
  keepMounted?: boolean;
}) {
  const [show, toggle] = useState<boolean>();
  return (
    <div className={'aw-step' + (done ? ' done' : '')}>
      <span className="aw-count">{done ? <Check size={16} /> : number}</span>
      <div>
        <h2>{title}</h2>
        <p className="mg-text">{subtitle}</p>
        {done && (
          <button
            className="link"
            type="button"
            aria-expanded={!!show}
            onClick={() => toggle(!show)}
          >
            {show
              ? t('tools.collapse')
              : keepMounted
                ? t('tools.manageAccount')
                : t('tools.checkAgain')}
          </button>
        )}
        {(keepMounted || !done || show) && (
          <div className="aw-step-body" hidden={done && !show}>
            {children}
          </div>
        )}
      </div>
    </div>
  );
}
export function AiStart({
  project,
  data,
  actions,
  common,
  dirty,
  edit,
  advanced,
  tools,
  fault,
}: {
  project: Project;
  data: AiSettingsData;
  actions: StartActions;
  common: Common;
  dirty: boolean;
  edit: (p: Partial<AiSettingsData['project']>) => void;
  advanced: () => void;
  tools: () => void;
  fault: string;
}) {
  const { demo, blocked, add, compose, report } = actions;
  const done = useQuery({
    queryKey: ['list', 'ai-start', project.id],
    queryFn: ({ signal }) =>
      api<ListResult>(
        '/posts?projectId=' + encodeURIComponent(project.id) + '&status=done&limit=1',
        { signal },
      ),
    enabled: !!project.total,
  });
  const recent = done.data?.items[0];
  const channels = activeBoards(project).length;
  const ready = useCodexReadiness(common.data?.connection, !demo);
  const extended = extendedSkills(data.project);
  const withoutFiles = extended && !hasFiles(data.project);
  const sourceReady =
    (!!project.folder || withoutFiles) && hasSources(data.project) && !fault && !dirty;
  const auto = sourcesOf(data.project.discoveryFolders ?? []);
  const canStart = demo || (!dirty && ready && sourceReady);
  return (
    <div className="aw-start">
      <div className="aw-intro">
        <Rocket size={20} />
        <div>
          <h2>{demo ? t('tools.tryAnExample') : t('tools.prepareYourFirstAnalysis')}</h2>
          <p className="mg-text">
            {demo
              ? t('tools.practiceWithoutConnectingToCodexOrChanging')
              : t('tools.selectMaterialsOrApplyRecommendedSkillSettings')}
          </p>
        </div>
      </div>
      {!demo && (
        <>
          {data.system.autonomy?.enabled && (
            <div className="aw-connect">
              <span>
                {data.project.autonomy?.enabled ? t('ade.reviewScope') : t('ade.manualProject')}
              </span>
              <button type="button" className="link" onClick={advanced}>
                {t('ade.projectSettings')}
                <ChevronRight size={14} />
              </button>
            </div>
          )}
          <details className="mg-registration-options">
            <summary>
              {t('projects.reviewParticipants')} · {project.members.filter((m) => m.active).length}
            </summary>
            <ul>
              {project.members
                .filter((m) => m.active)
                .map((m) => (
                  <li key={m.id}>
                    {m.name} · {m.position}
                  </li>
                ))}
            </ul>
          </details>
          <Stage
            number={1}
            keepMounted
            title={t('tools.codexConnection')}
            done={ready && !common.pending && !common.error}
            subtitle={
              ready
                ? t('tools.chatgptConnected', { account: accountName(common.data?.connection) })
                : t('tools.checkWhichChatgptAccountAndModelsThis')
            }
          >
            <Connection common={common} dirty={dirty} />
          </Stage>
          {project.folder && (
            <CheckEnvironmentPanel projectId={project.id} version={project.version} />
          )}
          <ProjectSkillAutomation
            data={data}
            projectId={project.id}
            dirty={dirty}
            edit={edit}
            openTools={tools}
          />
          <Stage
            number={2}
            title={t('tools.taskMaterialsAndSharing')}
            done={sourceReady}
            subtitle={
              project.name +
              ' · ' +
              (sourceReady
                ? withoutFiles
                  ? t('tools.analysisCanRunWithoutProjectFiles')
                  : t('tools.aSharingScopeIsAlreadySaved')
                : extended
                  ? t('tools.analysisResearchAndWritingWorkWithoutFiles')
                  : t('tools.selectDocumentsOrApplyTheRecommendedSettings'))
            }
          >
            {!project.folder && !extended && !data.project.enabled ? (
              <button type="button" className="outline" onClick={add}>
                {t('tools.addLocalProject')}
              </button>
            ) : (
              <>
                {project.folder && (
                  <p className="mg-text">
                    {data.project.autonomy?.enabled && data.project.autonomy.apply
                      ? t('ade.applyHint')
                      : t('projects.reviewPermission')}
                  </p>
                )}
                {project.folder && (
                  <SourceFiles
                    project={project}
                    files={data.project.sources}
                    change={(sources) => edit({ sources })}
                    disabled={false}
                  />
                )}
                {!!auto.length && (
                  <div className="ai-note">
                    {t('tools.automaticDiscoveryIsAlsoOn', { folders: auto.join(' · ') })}
                    <button type="button" className="link" onClick={advanced}>
                      {t('tools.changeSearchScope')}
                    </button>
                  </div>
                )}
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={data.project.enabled}
                    aria-describedby="aw-start-disclosure"
                    onChange={(e) => edit({ enabled: e.target.checked })}
                  />
                  {t('tools.allowThisProjectToSendReviewedMaterials')}
                </label>
                <small id="aw-start-disclosure">
                  {t('tools.runningATaskSendsInstructionsSelectedMaterials')}
                  {data.project.skillAutomation?.media &&
                    extended &&
                    t('tools.aiStartOnlyThePrimaryAssigneeFrameAnalystAnd')}
                  {data.project.skillAutomation?.web &&
                    extended &&
                    t('tools.researchMaySendPublicSearchTermsDerived')}
                  {t('tools.excludePasswordsAndPersonalInformation')}
                </small>
                {fault && (
                  <span role="alert" className="ai-warn">
                    {fault}
                  </span>
                )}
              </>
            )}
          </Stage>
        </>
      )}
      <Stage
        number={demo ? 1 : 3}
        title={project.total ? t('tools.assignAnAnalysisTask') : t('tools.assignYourFirstTask')}
        done={false}
        subtitle={t('tools.editTheSampleTitleAndInstructionsReview')}
      >
        <div className="aw-example">
          {withoutFiles ? instructionExample() : t('tools.readTheSelectedDocumentsAndSummarizeThe')}
        </div>
        <button
          disabled={blocked || !canStart || dirty || !channels}
          type="button"
          className="primary"
          onClick={() => compose(project, withoutFiles)}
        >
          {t('tools.draftAnalysisRequest')}
          <ChevronRight size={16} />
        </button>
        {!channels ? (
          <small>{t('tools.addOrRestoreAChannelInA')}</small>
        ) : (
          !canStart && (
            <small>
              {dirty
                ? t('tools.saveYourChangesFirst')
                : !ready
                  ? t('tools.connectCodexToStartDrafting')
                  : extended
                    ? t('tools.allowSharingAboveAndSaveTheSettings')
                    : t('tools.selectMaterialsAndAllowSharingFirst')}
            </small>
          )
        )}
      </Stage>
      <div className="aw-step">
        <span className="aw-count">{demo ? 2 : 4}</span>
        <div>
          <h2>{t('tools.reviewReport')}</h2>
          {done.isError ? (
            <p role="alert" className="mg-text">
              {t('tools.couldnTLoadTheReport')}
              <button type="button" className="link" onClick={() => void done.refetch()}>
                {t('tools.checkAgain')}
              </button>
            </p>
          ) : recent ? (
            <>
              <button type="button" className="link" onClick={() => report(recent.id)}>
                {stateLabel(recent)} · {recent.title}
                <ChevronRight size={15} />
              </button>
              {reviewState(recent) === 'pendingReview' && (
                <p className="mg-text">{t('tools.reviewTheFinalReportThenMarkThe')}</p>
              )}
            </>
          ) : done.isFetching ? (
            <p role="status" className="mg-text">
              {t('tools.checkingRecentReports')}
            </p>
          ) : (
            <p className="mg-text">{t('tools.followProgressInChatTheOwnerCloses')}</p>
          )}
        </div>
      </div>
    </div>
  );
}
