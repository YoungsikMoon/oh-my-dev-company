import { catalogName } from './skillCopy.ts';
import { t } from './i18n.ts';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { needsManualApplication } from '../../../packages/contracts/application.ts';
import {
  effectiveAutonomy,
  instructionOnly,
  type AiSettingsData,
} from '../../../packages/contracts/ai.ts';
import type { FolderInfo, LiveChoice, Mode, Project } from '../../../packages/contracts/index.ts';
import { api } from './api';
import {
  executionLabel,
  teamChoice,
  unavailableReason,
  type DraftFiles,
  type Execution,
} from './execution';
import { useSourcePreview } from './useSourcePreview';
import './aiSettings.css';
import { dailyStatus } from './dailyStatus';

export function useAiChoice(
  execution: Execution,
  project: Project | undefined,
  mode: Mode,
  title: string,
  instruction: string,
  files: DraftFiles,
  boardId?: string,
  limits?: string,
  manualReview = false,
) {
  const canCheck = execution === 'codex' && !!project && (mode === 'analysis' || !!project.folder);
  const query = useQuery({
    queryKey: ['ai', project?.id],
    queryFn: ({ signal }) =>
      api<AiSettingsData>('/projects/' + encodeURIComponent(project!.id) + '/ai', { signal }),
    enabled: canCheck,
    staleTime: 0,
  });
  const data = canCheck ? query.data : undefined;
  const lookups =
    data?.inventory?.items.flatMap(
      (item) =>
        item.verified?.tools.flatMap((tool) => {
          const id = item.id + '#' + tool.name;
          const staff = project?.members.filter(
            (member) =>
              member.active &&
              [data.system, data.project, data.members[member.role]].every(
                (policy) => policy?.allow.includes(item.id) && policy.allow.includes(id),
              ),
          );
          return staff?.length
            ? [
                {
                  id,
                  server: catalogName(item),
                  tool: tool.name,
                  staff: staff.map((m) => m.name).join(', '),
                },
              ]
            : [];
        }) ?? [],
    ) ?? [];
  const development = mode === 'development';
  // The project record stores Git metadata from registration, not the current checkout.
  const path = project?.folder?.path;
  const checkGit = canCheck && development;
  const git = useQuery({
    queryKey: ['development-folder', project?.id, path],
    queryFn: ({ signal }) =>
      api<FolderInfo>('/folders/inspect', { signal, key: crypto.randomUUID(), body: { path } }),
    enabled: checkGit,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const currentFolder = git.isSuccess && git.fetchStatus === 'idle' ? git.data : undefined;
  const team = teamChoice(data?.project.turnBudget);
  const [scope, setScope] = useState<{
    projectId: string;
    version: number;
    projectVersion?: number;
  }>();
  const daily = data?.project.dailyTeamCalls
    ? dailyStatus(data.teamUsage, data.project.dailyTeamCalls, team.turns)
    : undefined;
  const autonomy = data && effectiveAutonomy(data);
  const [manual, setManual] = useState(false);
  const mayApply =
    development &&
    !manualReview &&
    !!autonomy?.apply &&
    !needsManualApplication(title, instruction, limits);
  const applyLocal = mayApply && !manual;
  const reason =
    development && data?.project.autonomy?.enabled && (!autonomy?.review || !autonomy.commit)
      ? t('tasks.requireDevelopmentPolicy')
      : canCheck && query.isError
        ? t('tools.unableToCheckTheAiWorkspace')
        : checkGit && git.isError
          ? t('tools.unableToCheckTheGitWorkspace')
          : daily?.blocked
            ? t('tools.checkTheDailyTeamLimitAndTry')
            : unavailableReason(execution, project, mode, data, currentFolder);
  const projectId = project?.id;
  const projectVersion = project?.version;
  const domainId = project?.boards.find((board) => board.id === boardId)?.domainId;
  const domain = project?.domains?.find((d) => d.id === domainId && d.share && !d.archived);
  const version = data?.version;
  // A background refresh may change which files will leave the machine.
  useEffect(() => {
    if (projectId && version !== undefined && !reason && !query.isFetching)
      setScope((previous) =>
        previous?.projectId === projectId ? previous : { projectId, version, projectVersion },
      );
  }, [projectId, projectVersion, version, reason, query.isFetching]);
  const stale =
    scope &&
    scope.projectId === projectId &&
    (scope.version !== version || scope.projectVersion !== projectVersion);
  const preview = useSourcePreview(
    projectId,
    data,
    title,
    instruction,
    !reason && !stale && !query.isFetching,
    files,
    boardId,
    projectVersion,
  );
  const live: LiveChoice | undefined =
    data &&
    !reason &&
    !preview.blocked &&
    !query.isFetching &&
    scope?.projectId === projectId &&
    !stale
      ? {
          version: data.version,
          projectVersion,
          ...team,
          ...(applyLocal && { applyLocal: true as const }),
          ...(preview.stamp && { sourceStamp: preview.stamp }),
          ...(preview.excluded?.length && { excluded: preview.excluded }),
        }
      : undefined;
  const demo = execution === 'demo';
  return {
    live,
    autonomy,
    application: mayApply && !demo && !reason && (
      <label className="goal-toggle">
        <input
          type="checkbox"
          checked={applyLocal}
          onChange={(event) => setManual(!event.target.checked)}
        />
        {t('tasks.applyCleanOriginal')}
      </label>
    ),
    dailyWarning: daily?.warning ? daily.text : undefined,
    sharedFiles: data && instructionOnly(data.project) ? 0 : preview.count,
    externalTools: lookups.length,
    mediaVersion:
      data?.project.enabled && data.project.autoSkills && data.project.skillAutomation?.media
        ? data.version
        : undefined,
    invalid: !demo && !live,
    action: demo
      ? t('tools.startDemo')
      : development
        ? t('tools.startDevelopment')
        : t('tools.startAnalysis'),
    control: demo ? (
      <div className="ai-choice">
        <strong>{t('tools.simulatedTestRun')}</strong>{' '}
        {t('tools.generateSampleResultsWithoutAiCallsOr')}
      </div>
    ) : (
      <div className="ai-choice">
        <strong>{executionLabel(true, mode)}</strong>
        {daily && (
          <div role={daily.warning ? 'alert' : 'status'}>
            {t('tools.dailyReset', { usage: daily.text })}
            <button
              disabled={query.isFetching}
              type="button"
              className="link"
              onClick={() => void query.refetch()}
            >
              {t('tools.refreshUsage')}
            </button>
          </div>
        )}
        {reason ? (
          <div role="status">{reason}</div>
        ) : (
          data && (
            <>
              <div>
                {t('tools.theDirectorDelegatesWorkAndQaReviews')}{' '}
                <strong>{t('tools.upToCodexCalls', { count: team.turns })}</strong>{' '}
                {t('tools.asNeeded')}
              </div>
              <div>
                {development
                  ? applyLocal
                    ? t('tasks.safeApplyDetail')
                    : t('tools.workInAnIsolatedCopyOfThe')
                  : instructionOnly(data.project)
                    ? t('tools.analyzeTheInstructionsAndAttachmentsWithoutReading')
                    : t('tools.analyzeSelectedMaterialsWithoutModifyingTheOriginals')}
              </div>
              {development && data.project.localChecks === true && (
                <div>
                  <strong>{t('tools.automaticVitestAndTypescriptChecksOn')}</strong>{' '}
                  {t('tools.runsProjectTestsAndInstalledPackagesIn')}
                </div>
              )}
              {development && data.project.browserChecks && (
                <div>
                  <strong>{t('tools.browserQaOn')}</strong>{' '}
                  {t('tools.testsSelectedStaticPagesWithATemporary')}
                </div>
              )}
              {development && data.project.languageChecks && (
                <div>
                  <strong>{t('tools.languageSpecificTestsOn')}</strong>{' '}
                  {t('tools.pythonAndRustChangesRunProjectTests')}
                </div>
              )}
              {development && data.project.fileOperations && (
                <div>
                  <strong>{t('tools.fileMovesAndDeletionsAllowed')}</strong>{' '}
                  {t('tools.alsoAllowsNewSubfoldersSourceSchemaAnd')}
                </div>
              )}
              {development && data.project.createFiles && !data.project.fileOperations && (
                <div>{t('tools.addUpToFourNewJsOr')}</div>
              )}
              <div className="ai-files">
                {t('tools.instructionsApplicableRulesAndSkillsAndThe')}
                {domain && (
                  <div>
                    {t('tools.includesInstructionsAndUpToThreeRelevant', { domain: domain.name })}
                  </div>
                )}
                <div>
                  {!!lookups.length && (
                    <details>
                      <summary>
                        {t('tools.externalQueriesMcpTools', { count: lookups.length })}
                      </summary>
                      {t('tools.queryWhenAssigned')}
                      {lookups.map(({ id, server, tool, staff }) => (
                        <div key={id}>
                          {server} · {tool} · {staff}
                        </div>
                      ))}
                    </details>
                  )}
                  {preview.control}
                  {data.project.useGuides &&
                    !instructionOnly(data.project) &&
                    t('tools.includesProjectInstructions')}
                  {data.project.autoSkills &&
                    (data.project.skillAutomation ? (
                      <>
                        <div>{t('tools.upToTwoSkillsSelectedAutomaticallyPer')}</div>
                        {data.project.skillAutomation.web &&
                          data.project.skillAutomation.extraCalls > 0 && (
                            <div>{t('tools.webResearchSendsPublicSearchTermsExternally')}</div>
                          )}
                        {data.project.skillAutomation.documents && (
                          <div>{t('tools.requestedDocumentsAreSavedInTheExports')}</div>
                        )}
                      </>
                    ) : (
                      t('tools.upToTwoSkillsPerTeamMember')
                    ))}
                </div>
              </div>
              {query.isFetching ? (
                <div role="status">{t('tools.checkingTheLatestSettings')}</div>
              ) : (
                stale &&
                projectId && (
                  <div role="alert">
                    {t('tools.aiSettingsChangedReviewWhatWillBe')}
                    <button
                      type="button"
                      className="link"
                      onClick={() => setScope({ projectId, version: data.version, projectVersion })}
                    >
                      {t('tools.reviewUpdatedSettings')}
                    </button>
                  </div>
                )
              )}
            </>
          )
        )}
        {checkGit && git.fetchStatus === 'idle' && !query.isError && (
          <div>
            {!reason && (
              <>
                {t('tools.currentBranch')} <code>{currentFolder?.branch}</code> ·{' '}
              </>
            )}
            <button type="button" className="link" onClick={() => void git.refetch()}>
              {t('tools.recheckGitStatus')}
            </button>
          </div>
        )}
        {canCheck && query.isError && (
          <button type="button" className="link" onClick={() => void query.refetch()}>
            {t('tools.checkAgain')}
          </button>
        )}
      </div>
    ),
  };
}
