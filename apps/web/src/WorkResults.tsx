import { counter, t as tr, locale } from './i18n.ts';
import { useMemo } from 'react';
import {
  ArrowRight,
  BookPlus,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  FileCode2,
  FileText,
  Folders,
  GitCompareArrows,
  ListChecks,
  MessageSquarePlus,
  RotateCcw,
} from 'lucide-react';
import type { Comment } from '../../../packages/contracts/index.ts';
import { BrowserReview } from './BrowserReview';
import { Avatar } from './Avatar';
import { domainOf } from './domainView';
import { Seen } from './Conversation';
import {
  DeliveryReview,
  CommitHistory,
  LineStats,
  ReviewChecks,
  useDelivery,
  type DeliveryState,
} from './DeliveryReview';
import { Markdown } from './Markdown';
import { quotePreview } from './chatMarkdown';
import { ReportAddenda } from './ReportAddenda';
import {
  canComplete,
  isCurrent,
  matchesRound,
  resultData,
  type ResultData,
  type WorkScope,
} from './resultData';
import './workResults.css';
import { GitHubDelivery } from './GitHubDelivery';
import { useGitHubRun } from './GitHubRun';
import { UsageReport } from './UsageReport';
import { GoalReport } from './GoalResults';
import { ChangeList } from './ChatChanges';
import { ExternalEvidence } from './ReportEvidence';

type Tab = 'artifacts' | 'changes' | 'report';
type Props = WorkScope & {
  tab: Tab;
  visible: boolean;
  blocked: boolean;
  send: (path: string, body: Record<string, unknown>) => void;
  navigate: (tab: Tab) => void;
  openEditor?: (edit: string) => void;
  follow: (report: Comment, intent: 'follow' | 'revise', seed?: string) => void;
  onComplete?: () => void;
};

type Context = { props: Props; data: ResultData; delivery: DeliveryState };

function documentTitle({ id, task }: ResultData['documents'][number]) {
  // Simulated archive runs can attach both a deliverable and its checks to one task.
  if (/^test-\d+$/.test(id)) return task.title + tr('delivery.checkHistory2');
  if (/^basis-\d+$/.test(id)) return task.title + tr('delivery.analysisEvidence');
  return task.title;
}

function RecordedFiles({ props, delivery }: Context) {
  const { review, parsed } = delivery;
  if (!review) return null;
  return (
    <section className="wr-section">
      <div className="rd-toolbar">
        <h3>
          {tr('delivery.changedFiles')} {parsed && parsed.files.length + counter('items')}
        </h3>
        {parsed && <LineStats counts={parsed} />}
        <button type="button" className="link" onClick={() => props.navigate('changes')}>
          {tr('delivery.viewCodeChanges')} <ArrowRight size={14} />
        </button>
      </div>
      {parsed ? (
        <ChangeList files={parsed.files} runId={props.run.id} applied={review.applied} />
      ) : (
        <p>{tr('delivery.couldntSeparateFilesOpenCodeChangesForThe')}</p>
      )}
    </section>
  );
}

function Checks({ data, delivery }: Context) {
  const checks = delivery.review?.checks ?? data.checks;
  if (!checks) return null;
  return (
    <>
      <ReviewChecks
        checks={checks}
        statuses={delivery.review?.checkStatuses ?? data.checkStatuses}
      />
      {!delivery.review && checks.length === 16 && (
        <small>{tr('delivery.upTo16ChecksAreRecordedInThe')}</small>
      )}
    </>
  );
}

function Results({ props, data, delivery }: Context) {
  const { report, run, navigate } = props;
  const context = { props, data, delivery };
  const actual = !!(report?.actual ?? run.settings?.live);
  return (
    <>
      <div className="rd-toolbar">
        <h2>{tr('tasks.artifacts')}</h2>
        <span className="wr-secondary">
          {run.round}
          {tr('chat.roundSeparator')}{' '}
          {actual ? tr('delivery.submissions') : tr('delivery.simulation')}
        </span>
        {report && (
          <button type="button" className="link" onClick={() => navigate('report')}>
            {tr('chat.finalReport')} <ArrowRight size={14} />
          </button>
        )}
      </div>
      {!actual && (
        <p className="rd-note">{tr('delivery.exampleFromASimulationNoRealProjectFiles')}</p>
      )}
      {props.visible &&
        props.execution === 'codex' &&
        matchesRound(props) &&
        actual &&
        (run.mode ?? report?.mode) === 'development' &&
        ['succeeded', 'failed', 'cancelled'].includes(run.status) && (
          <BrowserReview key={run.id + '-' + props.project?.version} run={run} />
        )}
      <RecordedFiles {...context} />
      {data.documents.length > 0 && (
        <section className="wr-section">
          <h3>
            {tr('delivery.teamSubmissions')} {data.documents.length}
            {counter('entries')}
          </h3>
          {data.documents.map((doc) => {
            const { id, task, text } = doc;
            const Icon =
              task.role === 'qa'
                ? ListChecks
                : task.role === 'lead'
                  ? ClipboardList
                  : task.role === 'dev' || task.role === 'front'
                    ? FileCode2
                    : FileText;
            return (
              <details key={id} className="wr-document">
                <summary>
                  <Icon size={18} />
                  <span>
                    <strong>{documentTitle(doc)}</strong>
                    <span className="wr-secondary">
                      {task.member?.name ?? tr('delivery.noAssigneeDetails')}
                      {task.member?.position && ' · ' + task.member.position}
                    </span>
                  </span>
                  {task.state === 'changes_requested' && (
                    <span className="wr-issue">{tr('chat.revisionRequest')}</span>
                  )}
                  <ChevronRight size={16} />
                </summary>
                <Markdown text={text} collapsible={false} />
              </details>
            );
          })}
        </section>
      )}
      <Checks {...context} />
      {!data.documents.length && !data.checks && !delivery.review && (
        <div className="wr-empty">
          <Folders size={28} />
          <h3>{tr('delivery.noSubmissionsYet')}</h3>
          <p>
            {report
              ? tr('delivery.seeTheFinalReportForThisRun')
              : tr('delivery.teamSubmissionsWillAppearHere')}
          </p>
        </div>
      )}
      {actual && (run.mode ?? report?.mode) === 'development' && delivery.notice}
    </>
  );
}

function Attention({ props, data, delivery }: Context) {
  const { run, report } = props;
  if (!report) return null;
  const previous = !isCurrent(props);
  const dev = !!report.actual && report.mode === 'development';
  const github = !previous && props.post.githubState;
  const remoteFailed = github && ['failed', 'cancelled', 'unknown', 'incomplete'].includes(github);
  const incomplete = run.status !== 'succeeded';
  const pending =
    dev &&
    !incomplete &&
    props.post.approvalPending &&
    !report.appliedAt &&
    !delivery.review?.applied;
  const next = previous
    ? tr('delivery.checkTheLatestReport')
    : github === 'incomplete' || github === 'unknown'
      ? tr('delivery.checkAgain')
      : remoteFailed
        ? tr('delivery.openGithubDeliveryToReviewFailedTargetsAnd')
        : github && github !== 'succeeded'
          ? tr('delivery.waitingForRemoteConfirmation')
          : incomplete
            ? tr('delivery.reviewTheStopReasonAndRemainingWorkThen')
            : pending
              ? tr('delivery.reviewChecksAndFileDiffsBeforeApplyingChanges')
              : props.post.completedAt
                ? tr('delivery.theOwnerCompletedThisTaskReopenOrAdd')
                : tr('delivery.reviewTheResultsThenCompleteTheTaskOr');
  return (
    <section className="wr-section">
      <h3>{tr('delivery.reviewItems')}</h3>
      <dl className="wr-recap">
        <dt>{tr('delivery.issuesFound')}</dt>
        <dd>
          {data.issues.length
            ? data.issues.map((task) => {
                const docs = data.documents.filter((doc) => doc.task === task);
                return (
                  <details key={task.id}>
                    <summary>
                      {task.title} ·{' '}
                      {task.state === 'failed' ? tr('delivery.failed') : tr('chat.revisionRequest')}
                    </summary>
                    {docs.length
                      ? docs.map((doc) => <Markdown key={doc.id} text={doc.text} />)
                      : tr('delivery.checkResultsAndTheStopReason')}
                  </details>
                );
              })
            : remoteFailed
              ? tr('delivery.githubDeliveryOrCiIsIncomplete')
              : run.status === 'failed'
                ? tr('delivery.taskFailedSeeTheReportAboveForDetails')
                : tr('delivery.noSeparateFailuresOrRevisionRequests')}
        </dd>
        <dt>{tr('delivery.unresolvedItems')}</dt>
        <dd>
          {remoteFailed
            ? tr('delivery.ownerReviewNeededSeeGithubHistoryBelow')
            : incomplete
              ? tr('delivery.thisRunDidNotFinishSeeTheStop')
              : tr('delivery.noSeparateSummaryCheckReviewsAndReports')}
        </dd>
        <dt>{tr('delivery.important')}</dt>
        <dd>
          {run.settings?.restrictions && <p>{run.settings.restrictions}</p>}
          {delivery.notice}
          {!previous && pending && (
            <p className="wr-issue">
              {tr('delivery.requestingChangesOrSendingNewInstructionsPreventsApproval')}
            </p>
          )}
        </dd>
        <dt>{tr('delivery.nextSteps')}</dt>
        <dd>{next}</dd>
      </dl>
    </section>
  );
}

function Duration({ elapsed }: { elapsed?: number }) {
  if (elapsed === undefined) return tr('workflow.unknown');
  const seconds = Math.floor(elapsed / 1000);
  if (!seconds) return tr('delivery.under1Second');
  return (
    (seconds >= 60 ? Math.floor(seconds / 60) + tr('delivery.min2') : '') +
    (seconds % 60) +
    tr('workflow.s')
  );
}

function DecisionBar({ props, delivery }: Context) {
  const { report, navigate, follow, blocked, onComplete, visible } = props;
  const completedAt = props.post.completedAt;
  const disabled = blocked || !visible;
  const current = isCurrent(props);
  const complete = canComplete(props, delivery.review);
  const domain = domainOf(props.project, props.post.boardId);
  const recorded = domain?.memories.some((m) => m.runId === props.run.id);
  const suggestReview = !completedAt && !!report?.external && !!props.post.externalCheck;
  return (
    <footer className="wr-footer">
      {!current && <p>{tr('delivery.pastRunOpenTheLatestReportToRequest')}</p>}
      <div className="rd-actions">
        {delivery.approvalButton()}
        {onComplete && (
          <button
            type="button"
            className={completedAt || suggestReview ? 'outline' : 'primary'}
            disabled={disabled}
            onClick={onComplete}
          >
            <CheckCheck size={15} />
            {completedAt ? tr('chat.reopen') : tr('chat.markComplete')}
          </button>
        )}
        {current && report && (
          <>
            <button
              type="button"
              className={suggestReview ? 'primary' : 'outline'}
              disabled={disabled}
              onClick={() => follow(report, 'revise')}
            >
              <RotateCcw size={15} />
              {tr('chat.revisionRequest')}
            </button>
            <button
              type="button"
              className="outline"
              disabled={disabled}
              onClick={() => follow(report, 'follow')}
            >
              <MessageSquarePlus size={15} />
              {tr('chat.additionalInstructions')}
            </button>
          </>
        )}
        {current && complete && report && domain && !domain.archived && props.openEditor && (
          <button
            type="button"
            className="link"
            title={domain.name + tr('delivery.reviewWhatToSaveInThisDomainFirst')}
            disabled={disabled}
            onClick={() => props.openEditor?.('memory:' + domain.id + ':' + props.post.id)}
          >
            <BookPlus size={15} />
            {recorded ? tr('delivery.reviewDomainKnowledge') : tr('delivery.addToDomainKnowledge')}
          </button>
        )}
        <button type="button" className="link" onClick={() => navigate('artifacts')}>
          <Folders size={15} />
          {tr('delivery.viewArtifacts')}
        </button>
      </div>
      {current && props.run.status === 'succeeded' && (
        <small>
          {props.post.githubState && props.post.githubState !== 'succeeded'
            ? tr('delivery.completeTheTaskAfterGithubDeliveryAndCi')
            : props.post.approvalPending
              ? tr('delivery.applyChangesToTheSourceBeforeCompletingThis')
              : completedAt
                ? tr('delivery.completedByOwner') + new Date(completedAt).toLocaleString(locale())
                : tr('delivery.readingThisReportLeavesTheTaskAwaitingReview')}
        </small>
      )}
    </footer>
  );
}

function FinalReport({
  props,
  data,
  delivery,
  github,
}: Context & { github?: ReturnType<typeof useGitHubRun> }) {
  const { report, run, post, navigate, visible } = props;
  if (!report)
    return (
      <div className="wr-empty">
        <ClipboardList size={28} />
        <h2>{tr('delivery.waitingForTheFinalReport')}</h2>
        <p>{tr('delivery.teamActivityAndReviewResultsWillAppearAfter')}</p>
        <button type="button" className="link" onClick={() => navigate('artifacts')}>
          {tr('delivery.viewArtifacts')} <ArrowRight size={15} />
        </button>
      </div>
    );
  const context = { props, data, delivery };
  const { usage } = data;
  const lead = data.people.find((m) => m.role === 'lead');
  const reviewer = !report.external && (report.leadName || lead?.name);
  const reviews = data.documents.filter(({ task }) => task.role === 'qa');
  const routes = [
    ...new Set(
      [...run.events.flatMap((e) => e.add ?? []), ...(github?.stages ?? [])].flatMap((n) =>
        n.route ? [n.route.domainName + ' / ' + n.route.boardName] : [],
      ),
    ),
  ];
  const end = github?.report && github.updatedAt ? Date.parse(github.updatedAt) : NaN;
  const elapsed = end - Date.parse(post.createdAt);
  const work = data.documents.filter(({ task }) => task.role !== 'qa');
  return (
    <>
      <div className="rd-toolbar">
        <h2>
          {run.round}
          {tr('delivery.finalReport')}
        </h2>
        {report.external === 1 && <span className="wr-secondary">{tr('tasks.externalWork')}</span>}
        {data.report?.source === 'team_records' && (
          <span className="wr-secondary">{tr('delivery.generatedFromTeamHistory')}</span>
        )}
        <Seen comment={report} visible={visible} />
      </div>
      <div className="wr-author">
        {reviewer && (
          <>
            <Avatar name={reviewer} role="lead" size={26} />
            <b>{reviewer}</b>
            <span>{report.leadPosition || lead?.position}</span>
          </>
        )}
        <time dateTime={report.createdAt}>
          {new Date(report.createdAt).toLocaleString(locale(), {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}
        </time>
      </div>
      <ReportAddenda
        post={post}
        report={report}
        run={run}
        scope={props}
        delivery={delivery}
        disabled={props.blocked || !visible}
        verify={isCurrent(props) ? (seed) => props.follow(report, 'follow', seed) : undefined}
      />
      {!report.external && <CommitHistory delivery={delivery} github={github} />}
      {!report.external && (
        <details className="report-records">
          <summary>
            {tr('tasks.reviewDetails')}
            {report.actual ? tr('delivery.usage') : ''}
          </summary>
          <GoalReport run={run} />
          <dl className="wr-recap">
            <dt>{tr('delivery.originalRequest')}</dt>
            <dd>
              <Markdown text={post.instruction} />
            </dd>
            {run.round > 1 && (
              <>
                <dt>
                  {run.round}
                  {tr('delivery.additionalInstructions')}
                </dt>
                <dd>
                  <Markdown text={run.instruction} />
                </dd>
              </>
            )}
            {run.settings?.criteria &&
              run.settings.criteria !== run.settings.goal?.criteria?.join('\n') && (
                <>
                  <dt>{tr('chat.acceptanceCriteria')}</dt>
                  <dd>{run.settings.criteria}</dd>
                </>
              )}
            {routes.length > 0 && (
              <>
                <dt>{tr('delivery.channelsInvolved')}</dt>
                <dd>{routes.join(' · ')}</dd>
              </>
            )}
            <dt>{tr('delivery.teamMembers')}</dt>
            <dd className="wr-staff">
              {data.people.length
                ? data.people.map((m) => (
                    <span key={m.role}>
                      <Avatar name={m.name} role={m.role} size={23} />
                      {m.name}
                      <span className="wr-secondary">{m.position}</span>
                    </span>
                  ))
                : tr('delivery.noParticipationRecorded')}
            </dd>
            <dt>{tr('delivery.duration')}</dt>
            <dd>
              <Duration elapsed={usage.elapsed} />{' '}
              {usage.elapsed !== undefined && (
                <span className="wr-secondary">{tr('delivery.localStartToReport')}</span>
              )}
              {elapsed >= 0 && (
                <p>
                  {tr('delivery.firstRequestToRemoteResult')} <Duration elapsed={elapsed} />{' '}
                  {tr('delivery.includesApprovalWait')}
                </p>
              )}
            </dd>
            <dt>{tr('delivery.usage2')}</dt>
            <dd>
              {report.actual ? (
                <UsageReport metrics={data.metrics} />
              ) : (
                tr('delivery.simulationNoActualUsage')
              )}
            </dd>
          </dl>
          {!!work.length && (
            <section className="wr-section">
              <h3>{tr('delivery.mainSteps')}</h3>
              <ul className="wr-work">
                {work.map((doc) => (
                  <li key={doc.id}>
                    <b>{documentTitle(doc)}</b>
                    <span>{quotePreview(doc.text)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <RecordedFiles {...context} />
          <section className="wr-section">
            <h3>{tr('workflow.checks')}</h3>
            {reviews.map(({ id, task, text }) => (
              <div className="wr-qa" key={id}>
                <b>{task.title}</b>
                <Markdown text={text} prose />
              </div>
            ))}
            <Checks {...context} />
            {!delivery.review && !data.checks && (
              <p className="rd-note">{tr('delivery.noSeparateAutomatedChecksAvailable')}</p>
            )}
          </section>
          <Attention {...context} />
        </details>
      )}
      {!!report.actual && report.mode === 'development' && (
        <GitHubDelivery
          key={run.id}
          id={run.id}
          postId={post.id}
          delivery={delivery}
          eligible={isCurrent(props) && !props.blocked && visible}
          fix={(seed) => props.follow(report, 'revise', seed)}
        />
      )}
      <DecisionBar {...context} />
    </>
  );
}

function RoundResults(props: Props) {
  const { tab, run, project, navigate } = props;
  const github = useGitHubRun(
    props.report?.actual && props.report.mode === 'development' ? run.id : undefined,
  );
  if (
    github &&
    (github.status === 'running' ||
      github.status === 'unknown' ||
      github.repair?.state === 'queued' ||
      github.repair?.state === 'started')
  )
    props = { ...props, blocked: true };
  const delivery = useDelivery(props);
  const data = useMemo(() => resultData(run), [run, locale()]);
  const context = { props, data, delivery };
  return (
    <div className="wr-scroll" key={tab} tabIndex={0}>
      <div className="wr-content">
        {run.settings?.external && tab !== 'report' ? (
          <div className="wr-empty">
            <h2>{tr('tasks.externalWork')}</h2>
            <p>{tr('tasks.externalNotRun')}</p>
            {run.settings.externalReport && (
              <ExternalEvidence details={run.settings.externalReport} />
            )}
            <button type="button" className="link" onClick={() => navigate('report')}>
              {tr('chat.finalReport')}
            </button>
          </div>
        ) : tab === 'artifacts' ? (
          <Results {...context} />
        ) : tab === 'report' ? (
          <FinalReport {...context} github={github} />
        ) : delivery.review && project ? (
          <DeliveryReview delivery={delivery} project={project} />
        ) : (
          <>
            <div className="wr-empty">
              <GitCompareArrows size={28} />
              <h2>{tr('delivery.codeChanges')}</h2>
              {delivery.notice}
              <button type="button" className="link" onClick={() => navigate('artifacts')}>
                {tr('delivery.viewArtifacts')} <ArrowRight size={15} />
              </button>
            </div>
            <Checks {...context} />
          </>
        )}
      </div>
    </div>
  );
}

export function WorkResults(props: Props) {
  if (!matchesRound(props))
    return (
      <p role="alert" className="rd-error">
        <CircleAlert size={15} />
        {tr('delivery.selectedTaskAndRunDontMatch')}
      </p>
    );
  return <RoundResults key={props.run.id} {...props} />;
}
