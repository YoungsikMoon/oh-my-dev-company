import { counter, t as tr, locale } from './i18n.ts';
import { executionLabel } from './execution';
import { ExecutionUsage } from './UsageReport';
import { executionMetrics, usageTotals } from './runMetrics';
import { executionLog } from './executionLog';
import { activityLabel } from './activityLabel.ts';
import { checkTone } from './reviewDiff';
import { useId, useState, type ReactNode } from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock3,
  FileCheck2,
  FileText,
  GitCommitHorizontal,
  History,
  Inbox,
  Maximize2,
  MessageSquare,
  Minimize2,
  Paperclip,
  Settings2,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import { workflows } from './channelPresets.ts';
import { type Run } from '../../../packages/contracts/index.ts';
import { routeName, taskTitle, taskProgress, type Snapshot, type TaskView } from './graphLayout';
import { CommitId } from './CommitId';
import { ReviewChecks } from './DeliveryReview';
import { Markdown } from './Markdown';
import { clock, person, Status } from './FlowIdentity';
import { GitHubLink } from './GitHubRun';
import { GoalChecks, GoalEvidence } from './GoalResults';

const effortNames: Record<string, string> = {
  get minimal() {
    return tr('workflow.minimal');
  },
  get low() {
    return tr('workflow.low');
  },
  get medium() {
    return tr('workflow.medium');
  },
  get high() {
    return tr('workflow.high');
  },
  get xhigh() {
    return tr('workflow.veryHigh');
  },
  get none() {
    return tr('workflow.none');
  },
};

function Fold({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <details className="fd-fold">
      <summary>
        <Icon size={16} />
        {title}
        <ChevronDown size={16} />
      </summary>
      <div>{children}</div>
    </details>
  );
}

// Quotes are stored as path:line · digest. Keep each original reference available
// without interleaving long paths with the contributor's conclusions.
function RecordText({
  text,
  showRefs = false,
  reportAuthors,
}: {
  text: string;
  showRefs?: boolean;
  reportAuthors?: string[];
}) {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  const isRef = (line: string) => /:\d+ · [a-f0-9]{10}$/.test(line);
  for (let i = 0; i < lines.length;) {
    const start = i;
    const refs = isRef(lines[i]);
    while (i < lines.length && isRef(lines[i]) === refs) i++;
    const group = lines.slice(start, i);
    if (reportAuthors && !refs && lines.length > 1) {
      group.forEach((line, offset) => {
        const author = reportAuthors.find((name) => line.startsWith(name + ' · '));
        const index = start + offset;
        blocks.push(
          <p key={index} className={index === 0 ? 'fd-report-title' : undefined}>
            {author ? (
              <>
                <strong>{author}</strong>
                {line.slice(author.length)}
              </>
            ) : (
              line || '\n'
            )}
          </p>,
        );
      });
      continue;
    }
    blocks.push(
      refs ? (
        <details key={start} className="fd-refs" open={showRefs}>
          <summary>
            <Paperclip size={14} />
            {tr('workflow.references')} {group.length}
            {tr('workflow.locations')}
            <ChevronDown size={14} />
          </summary>
          {group.map((line, index) => (
            <code key={index}>{line}</code>
          ))}
        </details>
      ) : (
        <p key={start}>{group.join('\n')}</p>
      ),
    );
  }
  return <div className="fd-text">{blocks}</div>;
}

function Brief({ run }: { run: Run }) {
  const s = run.settings;
  const type = s && workflows[s.workflow];
  return (
    <>
      <h3>{run.title}</h3>
      <p>{run.instruction}</p>
      {s?.external ? (
        <p>{tr('tasks.externalNotRun')}</p>
      ) : (
        s && (
          <>
            <h4>{tr('chat.acceptanceCriteria')}</h4>
            <p>{s.criteria || tr('workflow.unassigned')}</p>
            <h4>{tr('workflow.constraints')}</h4>
            <p>{s.restrictions || tr('workflow.unassigned')}</p>
            <h4>{tr('workflow.taskType')}</h4>
            <p>
              {s.boardName !== type && s.boardName + ' / '}
              {type} · {executionLabel(!!s.live, run.mode)}
            </p>
            {s.collaboration && (
              <>
                <h4>{tr('workflow.defaultChannelWorkflow')}</h4>
                <p>{s.collaboration}</p>
              </>
            )}
          </>
        )
      )}
    </>
  );
}

const tabs = () => [tr('workflow.overview'), tr('workflow.evidence'), tr('workflow.chat2')];
export function FlowDetail({
  run,
  view,
  task,
  open,
  close,
  wide,
  toggleWidth,
  onReview,
}: {
  run: Run;
  view: Snapshot;
  task: TaskView;
  open: (id: string) => void;
  close: () => void;
  wide: boolean;
  toggleWidth: () => void;
  onReview?: () => void;
}) {
  const [tab, setTab] = useState(0);
  const prefix = useId();
  const [role, name, Icon] = person(task);
  const final = task.id === 'F',
    start = task.id === 'S';
  const member = task.member;
  const events = run.events.filter((e) => e.seq <= (view.last?.seq ?? 0));
  const attempt = executionMetrics(events).rows.findLast((row) => row.node === task.id);
  const details =
    attempt?.detail ?? events.findLast((e) => e.execution?.node === task.id)?.execution;
  const evaluation = events.findLast((e) => e.goalStep?.node === task.id)?.goalStep;
  const goal = run.settings?.goal;
  const activity = events.flatMap((e) => (e.activity?.node === task.id ? [e.activity] : []));
  const tokens = attempt
    ? usageTotals([attempt]).tokens
    : (details?.tokens ?? activity.findLast((a) => a.tokens !== undefined)?.tokens);
  const { sentAt, calls } = executionLog(events, task.id);
  const find = (id: string) => view.nodes.find((n) => n.id === id);
  const previous = view.edges.filter((edge) => edge.target === task.id);
  const next = view.edges.filter((edge) => edge.source === task.id && !edge.temporary);
  const incoming = task.messages.findLast((m) => m.to === task.id);
  const currentActivity = activity.findLast((a) => a.tokens === undefined);
  const inspection = task.id === 'I' && task.role === 'system';
  const checks = inspection ? (currentActivity?.names ?? []) : [];
  const stage = task.delivery;
  const commit =
    final || inspection || (task.verifiedTree && task.verifiedTree === view.commit?.tree)
      ? view.commit
      : undefined;
  const readFiles = sentAt ? details?.readFiles : undefined;
  const changes = details?.changedFiles;
  const counts = [
    0,
    task.evidence.length +
      checks.length +
      (commit?.changedFiles?.length ?? 0) +
      (readFiles?.length ?? 0) +
      (changes?.length ?? 0) +
      (stage ? 1 : 0),
    task.messages.length,
  ];
  const remoteEvidence = stage && (
    <>
      <h4>{tr('workflow.recorded')}</h4>
      <p>
        <time dateTime={stage.time}>{new Date(stage.time).toLocaleString(locale())}</time>
      </p>
      {stage.commit && (
        <>
          <h4>{tr('workflow.targetCommit')}</h4>
          <p>
            <CommitId id={stage.commit} />
          </p>
        </>
      )}
      {stage.url && (
        <GitHubLink runId={run.id} url={stage.url}>
          {stage.kind === 'ci' ? tr('workflow.viewCiRun') : tr('workflow.viewOnGithub')}
        </GitHubLink>
      )}
    </>
  );
  const checkList = !!checks.length && (
    <>
      <ul className="fd-checks">
        {checks.map((check, i) => (
          <li key={i} data-tone={checkTone(check, currentActivity?.checkStatuses?.[i])}>
            {check}
          </li>
        ))}
      </ul>
      {checks.length === 16 && <small>{tr('workflow.upTo16ChecksShown')}</small>}
    </>
  );
  const pending =
    taskProgress(task) ||
    task.waitReason ||
    (task.state === 'running'
      ? currentActivity
        ? activityLabel(currentActivity.state)
        : tr('workflow.theAssigneeStartedWork')
      : task.state === 'queued'
        ? task.automatic
          ? tr('workflow.queuedUntilLocalResourcesAndCodexLimitsAllow')
          : tr('workflow.theAssigneeHasntStartedYet')
        : task.state === 'waiting'
          ? task.automatic
            ? tr('workflow.workWillResumeAfterATeammateReplies')
            : tr('workflow.waitingForDependencies')
          : tr('workflow.noResultsSubmittedAtThisPoint'));
  const resultTitle =
    task.role === 'lead'
      ? /^P\d+$/.test(task.id)
        ? tr('workflow.revisionPlan')
        : tr('workflow.assignment')
      : task.role === 'qa'
        ? tr('workflow.reviewResults')
        : tr('workflow.results');

  function related(id: string, label: string, back = false) {
    const node = find(id);
    if (!node) return null;
    const Arrow = back ? ChevronLeft : ChevronRight;
    return (
      <button type="button" className="fd-link" key={label + id} onClick={() => open(id)}>
        {back && <Arrow size={16} />}
        <span>
          <small>
            {label}
            {task.route &&
              node.route &&
              task.route.boardId !== node.route.boardId &&
              tr('workflow.channelTransfer')}
          </small>
          <b>{taskTitle(node)}</b>
          {node.route && <span>{routeName(node)}</span>}
          {node.member && <span>{node.member.name}</span>}
        </span>
        {!back && <Arrow size={16} />}
      </button>
    );
  }
  const evidence = (full: boolean) =>
    task.evidence.map((id, i) => {
      const author = view.nodes.find((n) => n.id !== 'F' && n.evidence.includes(id));
      return (
        <div className="fd-entry" key={id}>
          {(full || task.evidence.length > 1) && (
            <h4>
              {author
                ? taskTitle(author) + ' · ' + person(author)[1]
                : tr('workflow.evidence2') + (i + 1)}
              {full && <small>{id}</small>}
            </h4>
          )}
          <RecordText
            text={run.evidence[id] ?? tr('workflow.evidenceUnavailable')}
            showRefs={full}
          />
        </div>
      );
    });
  return (
    <aside className="flow-detail" aria-label={tr('workflow.stepDetails')} data-wide={wide}>
      <header className="fd-header">
        <span className="fd-identity">
          <Icon size={21} />
        </span>
        <div className="fd-heading">
          <div>
            <h2>{taskTitle(task)}</h2>
            <Status state={task.state} task={task} />
          </div>
          <span>
            {name} · {role}
          </span>
          {task.route && <span className="fd-route">{routeName(task)}</span>}
        </div>
        <button
          type="button"
          title={wide ? tr('workflow.defaultSize') : tr('workflow.widenPanel')}
          aria-pressed={wide}
          onClick={toggleWidth}
        >
          {wide ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button type="button" title={tr('workflow.closeStepDetails')} onClick={close}>
          <X />
        </button>
      </header>
      <div className="fd-tabs" role="tablist" aria-label={tr('workflow.stepSections')}>
        {tabs().map((label, i) => (
          <button
            type="button"
            role="tab"
            key={label}
            id={prefix + i}
            aria-controls={prefix + 'panel'}
            aria-selected={tab === i}
            tabIndex={tab === i ? 0 : -1}
            onClick={() => setTab(i)}
            onKeyDown={(e) => {
              const nextTab = (
                {
                  ArrowRight: (i + 1) % tabs().length,
                  ArrowLeft: (i + tabs().length - 1) % tabs().length,
                  Home: 0,
                  End: tabs().length - 1,
                } as Record<string, number>
              )[e.key];
              if (nextTab === undefined) return;
              e.preventDefault();
              setTab(nextTab);
              document.getElementById(prefix + nextTab)?.focus();
            }}
          >
            {label}
            {i > 0 && <span>{counts[i]}</span>}
          </button>
        ))}
      </div>
      <div
        className="fd-scroll"
        key={tab}
        role="tabpanel"
        tabIndex={0}
        id={prefix + 'panel'}
        aria-labelledby={prefix + tab}
      >
        {tab === 0 && (
          <>
            {details && (
              <Fold icon={Settings2} title={tr('workflow.executionDetails')}>
                <dl className="fd-stats">
                  <div>
                    <dt>
                      {details.confirmed ? tr('workflow.modelUsed') : tr('workflow.requestedModel')}
                    </dt>
                    <dd>
                      {details.model}
                      <small>
                        {tr('workflow.reasoning')} {effortNames[details.effort] ?? details.effort}
                      </small>
                    </dd>
                  </div>
                  <div>
                    <dt>{tr('workflow.tokensUsed')}</dt>
                    <dd>{tokens?.toLocaleString(locale()) ?? tr('workflow.unknown')}</dd>
                  </div>
                  <div>
                    <dt>{tr('workflow.duration')}</dt>
                    <dd>
                      {details.elapsedMs !== undefined
                        ? (details.elapsedMs / 1000).toFixed(1) + tr('workflow.s')
                        : task.state === 'running'
                          ? tr('projects.inProgress2')
                          : tr('workflow.unknown')}
                    </dd>
                  </div>
                </dl>
                {attempt && <ExecutionUsage attempt={attempt} />}
              </Fold>
            )}
            {evaluation && (
              <section className="fd-assignment">
                <h4>
                  {evaluation.attempt
                    ? tr('workflow.revisionNumber', { round: evaluation.attempt })
                    : tr('workflow.initialGoalCheck')}
                </h4>
                <GoalEvidence step={evaluation} runId={run.id} />
                {evaluation.review && goal?.criteria && evaluation.review.id === goal.id && (
                  <GoalChecks
                    criteria={goal.criteria}
                    review={evaluation.review}
                    waiting={evaluation.outcome === 'decision' ? 'decision' : 'unknown'}
                  />
                )}
              </section>
            )}
            {task.assignment || task.reworkNumber || task.files?.length ? (
              <section className="fd-assignment">
                <h4>
                  {task.reworkNumber
                    ? tr('workflow.revision') + task.reworkNumber + tr('chat.run')
                    : tr('workflow.assignment')}
                </h4>
                {task.assignment && <p>{task.assignment}</p>}
                {task.reworkNumber && incoming && <RecordText text={incoming.text} />}
                {!!task.files?.length && (
                  <Fold
                    title={tr('workflow.allowedEdits') + task.files.length + counter('items')}
                    icon={FileText}
                  >
                    <p>{task.files.join('\n')}</p>
                  </Fold>
                )}
              </section>
            ) : null}
            <section className="fd-main">
              {stage ? (
                <>
                  <h3>
                    <GitCommitHorizontal size={16} />
                    {stage.automaticLocal
                      ? tr('workflow.automaticLocal')
                      : stage.kind === 'ci'
                        ? tr('workflow.ciRun')
                        : stage.kind === 'push'
                          ? tr('workflow.remotePush')
                          : stage.kind === 'decision'
                            ? tr('workflow.ownerDecision')
                            : tr('workflow.approvalHistory')}
                  </h3>
                  {taskProgress(task) && <p>{taskProgress(task)}</p>}
                  <RecordText text={stage.detail} />
                  {onReview && stage.local && stage.status === 'waiting' && !task.historical && (
                    <button className="link" onClick={onReview}>
                      {tr('workflow.reviewInCodeChanges')} <ArrowRight size={15} />
                    </button>
                  )}
                </>
              ) : start ? (
                <>
                  <h4>
                    {run.round}
                    {tr('workflow.taskBrief')}
                  </h4>
                  <Brief run={run} />
                </>
              ) : final ? (
                <>
                  <h3>
                    <FileCheck2 size={16} />
                    {view.step?.local
                      ? tr('workflow.applyToSource')
                      : view.step
                        ? tr('workflow.githubAndCiResults')
                        : tr('workflow.report')}
                  </h3>
                  {view.step && (
                    <>
                      <RecordText
                        text={view.deliveryReport || task.waitReason || view.step.detail}
                      />
                      <h4>{tr('workflow.localReport')}</h4>
                    </>
                  )}
                  {view.report?.summary && !run.settings?.external ? (
                    <Markdown
                      text={view.report.summary}
                      runId={run.id}
                      report={{ title: run.title, run }}
                    />
                  ) : (
                    <RecordText
                      reportAuthors={view.nodes.flatMap((n) => (n.member ? [n.member.name] : []))}
                      text={
                        view.report?.summary ?? tr('workflow.theReportWillBePreparedAfterTheTeam')
                      }
                    />
                  )}
                </>
              ) : inspection ? (
                <>
                  <h3>
                    <FileCheck2 size={16} />
                    {task.state === 'cancelled'
                      ? tr('workflow.checkStopped')
                      : task.state === 'failed'
                        ? tr('workflow.checkFailed')
                        : currentActivity
                          ? activityLabel(currentActivity.state)
                          : tr('workflow.integrationChecks2')}
                  </h3>
                  <p>{tr('workflow.theSystemChecksCombinedChangesInIsolationThis')}</p>
                  {!!checks.length && (
                    <>
                      <ReviewChecks checks={checks} statuses={currentActivity?.checkStatuses} />
                      {checks.length === 16 && <small>{tr('workflow.upTo16ChecksShown')}</small>}
                    </>
                  )}
                </>
              ) : task.evidence.length ? (
                <>
                  <h3>
                    <FileText size={16} />
                    {resultTitle}
                  </h3>
                  {task.role === 'lead' &&
                    task.state === 'passed' &&
                    !!view.team?.workers.length && (
                      <p>
                        {tr('workflow.assignee')}{' '}
                        {view.team.workers.map((worker) => worker.name).join(', ')}
                      </p>
                    )}
                  {evidence(false)}
                </>
              ) : (
                <>
                  <h3>
                    <Clock3 size={16} />
                    {task.state === 'running'
                      ? tr('workflow.currentStep')
                      : tr('workflow.stepStatus')}
                  </h3>
                  <p>
                    {task.state === 'passed' && changes?.length
                      ? tr('workflow.changesSubmittedSeeTheFinalReportForCommitted')
                      : pending}
                  </p>
                  {incoming && !task.reworkNumber && (
                    <>
                      <h4>{tr('workflow.inputsReceived')}</h4>
                      <RecordText text={incoming.text} />
                    </>
                  )}
                </>
              )}
            </section>
            {!!commit?.changedFiles?.length && (
              <Fold
                title={
                  tr('workflow.committedFiles') + commit.changedFiles.length + counter('items')
                }
                icon={GitCommitHorizontal}
              >
                <p>{commit.changedFiles.join('\n')}</p>
                <p>{commit.commit && <CommitId id={commit.commit} />}</p>
              </Fold>
            )}
            {!!changes?.length && (
              <Fold
                title={tr('workflow.proposedChanges') + changes.length + counter('items')}
                icon={FileText}
              >
                <p>{changes.join('\n')}</p>
              </Fold>
            )}
            {(task.reworkOf || previous.length > 0 || next.length > 0) && (
              <nav className="fd-links" aria-label={tr('workflow.relatedSteps')}>
                {task.reworkOf && related(task.reworkOf, tr('workflow.revisionTarget'), true)}
                {previous
                  .filter((e) => e.source !== task.reworkOf)
                  .map((e) =>
                    related(
                      e.source,
                      e.temporary ? tr('workflow.latestStep') : tr('workflow.prerequisites'),
                      true,
                    ),
                  )}
                {next.map((e) => related(e.target, tr('workflow.nextStep')))}
              </nav>
            )}
            <div className="fd-sections">
              {!start && (
                <Fold icon={ClipboardList} title={run.round + tr('workflow.taskBrief')}>
                  <Brief run={run} />
                </Fold>
              )}
              {details && (
                <Fold icon={Settings2} title={tr('workflow.runSettingsAndTools')}>
                  <h4>
                    {details.confirmed
                      ? tr('workflow.confirmedSettings')
                      : tr('workflow.requestedSettings')}
                  </h4>
                  <p>
                    {details.model} {tr('workflow.reasoningEffort')}{' '}
                    {effortNames[details.effort] ?? details.effort}
                  </p>
                  <p>{details.why}</p>
                  <h4>
                    {sentAt ? tr('workflow.skillsSentToCodex') : tr('workflow.selectedSkills')} ·{' '}
                    {details.skills.length}
                    {counter('items')}
                  </h4>
                  <p>{details.skills.join('\n') || tr('workflow.noSkillsSelected')}</p>
                  {!!details.skillReasons?.length && (
                    <>
                      <h4>{tr('workflow.whyAndHowSkillsWereSelected')}</h4>
                      <p>{details.skillReasons.join('\n')}</p>
                    </>
                  )}
                  {!!details.guides.length && (
                    <>
                      <h4>
                        {sentAt
                          ? tr('workflow.rulesAndInstructionsSent')
                          : tr('workflow.selectedRulesAndInstructions')}
                      </h4>
                      <p>{details.guides.join('\n')}</p>
                    </>
                  )}
                  {(!!details.skills.length || !!details.guides.length) && (
                    <p className="quiet">
                      {sentAt
                        ? clock(sentAt) +
                          tr('workflow.receivedTheInstructionsModelComplianceCannotBeVerified')
                        : tr('workflow.noRecordOfSharingWithCodexAtThis')}
                    </p>
                  )}
                  {!!details.skipped.length && (
                    <>
                      <h4>{tr('workflow.exclusionsAndReasons')}</h4>
                      <p>{details.skipped.join('\n')}</p>
                    </>
                  )}
                  <h4>
                    {tr('workflow.toolHistory')} {calls.length}
                    {counter('entries')}
                  </h4>
                  {calls.length ? (
                    calls.map((call, index) => (
                      <p key={index}>
                        <time dateTime={call.at}>{clock(call.at)}</time> ·{' '}
                        <strong>{activityLabel(call.state)}</strong>
                        <br />
                        {call.name}
                      </p>
                    ))
                  ) : (
                    <p>{tr('workflow.noToolCallsRecordedForThisMember')}</p>
                  )}
                </Fold>
              )}
              {member &&
                (member.responsibility || member.instructions || member.skills.length > 0) && (
                  <Fold icon={UserRound} title={tr('workflow.responsibilitiesAndInstructions')}>
                    {member.responsibility && (
                      <>
                        <h4>{tr('workflow.responsibilities')}</h4>
                        <p>{member.responsibility}</p>
                      </>
                    )}
                    {member.instructions && (
                      <>
                        <h4>{tr('workflow.instructionsAtAssignment')}</h4>
                        <p>{member.instructions}</p>
                      </>
                    )}
                    {member.skills.length > 0 && (
                      <>
                        <h4>
                          {tr('workflow.skillsAtAssignment')}
                          {run.settings?.live && tr('workflow.executionTrackedSeparately')}
                        </h4>
                        <p>{member.skills.join(' · ')}</p>
                      </>
                    )}
                  </Fold>
                )}
            </div>
            <section className="fd-history">
              <h3>
                <History size={16} />
                {tr('workflow.stepHistory')}
              </h3>
              <ol>
                {task.history.map(({ state, createdAt }, i) => (
                  <li key={i}>
                    {final &&
                    view.step &&
                    (state === 'passed' || state === 'succeeded') &&
                    i < task.history.length - 1 ? (
                      <span>{tr('workflow.localReportSubmitted')}</span>
                    ) : (
                      <Status state={state} task={task} />
                    )}
                    <time dateTime={createdAt}>{clock(createdAt)}</time>
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
        {tab === 1 && (
          <>
            {remoteEvidence}
            {commit && (
              <p>
                {tr('workflow.recordedCommit')} {commit.commit && <CommitId id={commit.commit} />}
                <br />
                {tr('workflow.target')} {commit.tree}
              </p>
            )}
            {!!commit?.changedFiles?.length && (
              <>
                <h4>{tr('workflow.committedFiles2')}</h4>
                <p>{commit.changedFiles.join('\n')}</p>
              </>
            )}
            {!!readFiles?.length && (
              <>
                <h4>{tr('workflow.sourceShared')}</h4>
                <p>{readFiles.join('\n')}</p>
              </>
            )}
            {!!changes?.length && (
              <>
                <h4>{tr('workflow.proposedChanges2')}</h4>
                <p>{changes.join('\n')}</p>
              </>
            )}
            {task.verifiedTree && (
              <p>
                {tr('workflow.verificationTarget')} {task.verifiedTree}
              </p>
            )}
            {checkList}
            {evidence(true)}
            {!counts[1] && !task.verifiedTree && !commit && (
              <div className="fd-empty">
                <Inbox />
                {tr('workflow.noEvidenceSubmittedAtThisPoint')}
              </div>
            )}
          </>
        )}
        {tab === 2 && (
          <>
            {!task.messages.length && (
              <div className="fd-empty">
                <MessageSquare />
                {tr('workflow.noMessagesExchangedAtThisPoint')}
              </div>
            )}
            {task.messages.map(({ from, to, kind, text, createdAt }, i) => {
              const other = find(from === task.id ? to : from);
              const received = to === task.id;
              const Direction = received ? ArrowDownLeft : ArrowUpRight;
              return (
                <article key={i} className="fd-entry">
                  <div className="fd-direction" data-incoming={received}>
                    <Direction size={16} />
                    {received ? tr('workflow.incoming') : tr('workflow.outgoing')}{' '}
                    {kind === 'handoff'
                      ? tr('chat.handoff')
                      : kind === 'question'
                        ? tr('chat.question')
                        : kind === 'answer'
                          ? tr('chat.answer')
                          : tr('chat.feedbackRequest')}
                    <time dateTime={createdAt}>{clock(createdAt)}</time>
                  </div>
                  <h3>
                    {received && other ? person(other)[1] : name}
                    <ArrowRight size={14} />
                    {!received && other ? person(other)[1] : name}
                  </h3>
                  <RecordText text={text} />
                  {other && (
                    <button type="button" className="fd-open" onClick={() => open(other.id)}>
                      {other.route && routeName(other) + ' · '}
                      {taskTitle(other)} {tr('workflow.view')}
                      <ArrowRight size={14} />
                    </button>
                  )}
                </article>
              );
            })}
          </>
        )}
      </div>
    </aside>
  );
}
