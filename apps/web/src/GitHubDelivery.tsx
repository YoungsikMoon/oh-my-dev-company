import { activityLabel } from './activityLabel.ts';
import { t as tr } from './i18n.ts';
import { useEffect, useState, useRef } from 'react';
import { GitBranch, RefreshCw } from 'lucide-react';
import { api, client, explain, refresh } from './api';
import { deployment } from './GitHubSettings';
import {
  GitHubLink,
  runUrl,
  useDeliveryQuery,
  type TargetReview,
  type TargetResult,
  type GitHubRun,
} from './GitHubRun';
import type { Delivery } from '../../../packages/contracts/index.ts';
import type { DeliveryState } from './DeliveryReview';
import { LineStats, RemovedFiles } from './DeliveryReview';
import { ChangeList } from './ChatChanges';
import { CommitId } from './CommitId';
import { githubStatus, recordedCommitUrl } from './githubStatus';
import './github.css';

type Preview = {
  repairOffer?: { turns: number; paths: string[] };
  approval: string;
  project: string;
  targets: TargetReview[];
  delivery: Omit<Delivery, 'diff'>;
};
const labels: Record<string, string> = {
  get succeeded() {
    return tr('delivery.passed');
  },
  get success() {
    return tr('delivery.success');
  },
  get failure() {
    return tr('delivery.failed');
  },
  get failed() {
    return tr('delivery.failed');
  },
  get cancelled() {
    return tr('delivery.stopped');
  },
  get unknown() {
    return tr('delivery.checkRemoteState');
  },
  get waiting() {
    return tr('workflow.waiting');
  },
  get running() {
    return tr('projects.inProgress2');
  },
  get in_progress() {
    return tr('workflow.running');
  },
  get skipped() {
    return tr('delivery.skipped');
  },
  get queued() {
    return tr('delivery.queued');
  },
};
function Remote({ t, i, preview }: { t: TargetReview; i: number; preview?: boolean }) {
  return (
    <div className="gh-target">
      <b>
        {i + 1}. {t.repo} / {t.branch}
      </b>
      <small>
        {t.remote} · @{t.login} ·{' '}
        {preview && (
          <>{t.already ? tr('delivery.sameShaPushSkipped') : tr('delivery.pushOneCommit')} · </>
        )}
        {deployment(t.deployment)}
      </small>
      <span>
        {tr('delivery.remoteChecks')} · {t.workflowName} ·{' '}
        {t.checks.join(', ') || tr('delivery.overallResult')}
      </span>
      <details>
        <summary>{tr('delivery.targetDetails')}</summary>
        <div>
          {tr('delivery.remoteAtApproval')} <CommitId id={t.head} />
        </div>
        <code>{t.workflow}</code>
      </details>
    </div>
  );
}
function Outcome({
  r,
  i,
  id,
  commit,
}: {
  r: TargetResult;
  i: number;
  id: string;
  commit?: string;
}) {
  const commitUrl = recordedCommitUrl(r, commit);
  return (
    <div className="gh-result">
      <b>
        {i + 1}. {r.target.repo} / {r.target.branch}
      </b>
      <p>
        <b>{commitUrl ? tr('delivery.remoteMatched') : tr('delivery.remoteUnconfirmed')}</b>
        {' · '}
        {commitUrl ? tr('delivery.remoteChecks') : tr('delivery.githubDelivery')} ·{' '}
        {labels[r.status] ?? r.status}
        {r.category && <strong> · {activityLabel(r.category)}</strong>}
      </p>
      {['failed', 'cancelled', 'unknown'].includes(r.status) && (
        <p className="rd-partial">{r.detail}</p>
      )}
      {r.jobs
        ?.filter((j) => j.status === 'failure' || j.status === 'failed')
        .map((j, n) => (
          <strong key={n}>
            {j.name}
            {j.step && ' · ' + j.step}
          </strong>
        ))}
      <details>
        <summary>{tr('delivery.ciRecords')}</summary>
        <Remote t={r.target} i={i} />
        {!['failed', 'cancelled', 'unknown'].includes(r.status) && <p>{r.detail}</p>}
        <div className="rd-actions">
          {commitUrl && (
            <GitHubLink runId={id} url={commitUrl}>
              {tr('delivery.viewCommit')}
            </GitHubLink>
          )}
          {r.url && (
            <GitHubLink runId={id} url={r.url}>
              Actions #{r.run} · {r.attempt}
              {tr('chat.run')}
            </GitHubLink>
          )}
        </div>
        {r.jobs?.map((j, n) => (
          <div key={n} className="gh-job">
            <span>
              {j.url ? (
                <GitHubLink runId={id} url={j.url}>
                  {j.name}
                </GitHubLink>
              ) : (
                j.name
              )}{' '}
              {j.step && (
                <strong>
                  {' '}
                  {tr('delivery.failedStep')} {j.step}
                </strong>
              )}
            </span>
            <span>
              {labels[j.status] ?? j.status} ·{' '}
              {j.seconds == null ? tr('delivery.durationUnknown') : j.seconds + tr('workflow.s')}
            </span>
          </div>
        ))}
        {r.minutes != null && (
          <small>
            {tr('delivery.totalJobMinutesRoundedUpIndividually')} {r.minutes}
            {tr('delivery.min')}{' '}
            {r.cost != null
              ? tr('delivery.estimatedUsd') +
                r.cost.toFixed(4) +
                tr('delivery.perMinute') +
                r.target.rate +
                ' USD)'
              : tr('delivery.rateNotSet')}{' '}
            {tr('delivery.actualChargeUnknown')}
          </small>
        )}
      </details>
    </div>
  );
}

export function GitHubDelivery({
  id,
  postId,
  delivery,
  eligible,
  fix,
}: {
  id: string;
  postId: string;
  delivery: DeliveryState;
  eligible: boolean;
  fix: (text: string) => void;
}) {
  const query = useDeliveryQuery(id);
  const run = query.data;
  const guard = useRef(false);
  const [preview, show] = useState<Preview>();
  const [pending, busy] = useState(false);
  const [deploy, confirm] = useState(false);
  const [repair, allowRepair] = useState(false);
  const [error, notice] = useState('');
  const { review, parsed } = delivery;
  const status = run?.status;
  useEffect(() => {
    if (!status || status === 'idle') return;
    refresh(postId);
    void client.invalidateQueries({ queryKey: ['delivery', id] });
  }, [id, postId, status]);
  if (query.isError)
    return (
      <p role="alert">
        {tr('delivery.couldntLoadGithubStatus')}{' '}
        <button className="link" onClick={() => void query.refetch()}>
          {tr('delivery.refresh')}
        </button>
      </p>
    );
  if (!run || (!run.enabled && run.status === 'idle')) return null;
  const automatic = run.repair?.state === 'queued' || run.repair?.state === 'started';
  const canReview =
    eligible &&
    !automatic &&
    review &&
    run.enabled &&
    ['idle', 'failed', 'cancelled'].includes(run.status);
  const valid =
    preview &&
    review &&
    preview.delivery.runId === review.runId &&
    preview.delivery.postId === review.postId &&
    preview.delivery.projectId === review.projectId &&
    preview.delivery.branch === review.branch &&
    preview.delivery.commit === review.commit &&
    preview.delivery.tree === review.tree &&
    preview.delivery.applied === review.applied &&
    preview.delivery.reportId === review.reportId &&
    preview.delivery.approvalScope === review.approvalScope &&
    preview.delivery.base === review.base;
  const risk = preview?.targets.some((t) => !t.already && t.deployment !== 'none');
  async function send(
    action: 'preview' | 'approve' | 'reconcile',
    body: Record<string, unknown> = {},
  ) {
    if (guard.current) return;
    guard.current = true;
    busy(true);
    notice('');
    const opts = { key: crypto.randomUUID(), body, timeoutMs: 480000 };
    try {
      const path = runUrl(id) + '/' + action;
      if (action === 'preview') {
        confirm(false);
        allowRepair(false);
        show(await api<Preview>(path, opts));
      } else {
        const result = await api<GitHubRun>(path, opts);
        client.setQueryData(['github-run', id], result);
        show(undefined);
        refresh(postId);
      }
    } catch (e) {
      notice(explain(e));
      show(undefined);
      void client.invalidateQueries({ queryKey: ['github-run', id] });
    } finally {
      guard.current = false;
      busy(false);
    }
  }
  const failed = run.results.find((r) => r.status === 'failed');
  const remediation =
    failed?.category === '권한 오류'
      ? tr('delivery.checkRepositoryPermissionsAndActionsSettings')
      : failed && ['러너·인프라 장애', '외부 서비스 장애'].includes(failed.category ?? '')
        ? tr('delivery.checkTheRunAgainWhenTheRunnerOr')
        : tr('delivery.reviewTheFailedStepAndCauseBeforeDeciding');
  return (
    <section className="gh-panel" aria-label={tr('delivery.githubDelivery')}>
      <h3>
        <GitBranch size={16} /> {tr('delivery.deliveryAndChecks')}
      </h3>
      {run.status === 'idle' ? (
        <p>
          {review?.applied
            ? tr('delivery.appliedLocallyCheckTheDestinationAndCommitBefore')
            : tr('delivery.approveLocalChangesAloneOrReviewTheGithub')}
        </p>
      ) : (
        <p role="status">{githubStatus(run)}</p>
      )}
      {(run.commit || run.report) && (
        <details>
          <summary>{tr('delivery.commitDetails')}</summary>
          {run.commit && (
            <p>
              {tr('delivery.approvedCommit')} <CommitId id={run.commit} />
            </p>
          )}
          <p>{run.report ?? run.stages.at(-1)?.detail}</p>
        </details>
      )}
      {run.results.map((r, i) => (
        <Outcome key={i} r={r} i={i} id={id} commit={run.commit} />
      ))}
      {run.history?.map((h, n) => (
        <details key={n}>
          <summary>
            {tr('delivery.previousDelivery')} {n + 1}
            {tr('chat.roundSeparator')} {h.report}
          </summary>
          {h.results.map((r, i) => (
            <Outcome key={i} r={r} i={i} id={id} commit={run.commit} />
          ))}
        </details>
      ))}
      {run.paused && (
        <p role="alert">{tr('delivery.connectionCheckLimitReachedCheckAccessAndConnectivity')}</p>
      )}
      {run.status === 'unknown' && (
        <button
          type="button"
          className="outline"
          disabled={pending}
          onClick={() => void send('reconcile', { revision: run.revision })}
        >
          <RefreshCw size={14} />
          {tr('delivery.recheckRemoteCommit')}
        </button>
      )}
      {run.repair && (
        <p role="status">
          {run.repair.state === 'started'
            ? tr('delivery.theAiDirectorIsCoordinatingAFixThe')
            : run.repair.state === 'queued'
              ? tr('delivery.recheckingAccessAndMaterialsForTheFix')
              : tr('delivery.automaticRevisionUnavailableCheckPermissionsAndSharedData')}
        </p>
      )}
      {failed && !automatic && <p>{remediation}</p>}
      {eligible &&
        !automatic &&
        run.canRemediate &&
        failed &&
        (failed.category === '코드 결함' || failed.category === '테스트 실패') && (
          <button
            className="outline"
            onClick={() =>
              fix(
                tr('delivery.previousGithubActionsRun') +
                  (failed.run && Number.isSafeInteger(failed.run) && failed.run > 0
                    ? '#' + failed.run
                    : '') +
                  tr('delivery.reported') +
                  activityLabel(failed.category ?? '') +
                  tr('delivery.reproduceTheIssueFromTheRequirementsAndChanged'),
              )
            }
          >
            {tr('delivery.draftACiFixRequest')}
          </button>
        )}
      {canReview && !preview && (
        <button
          type="button"
          className="outline"
          disabled={pending}
          onClick={() => void send('preview')}
        >
          {tr('delivery.reviewGithubDelivery')}
        </button>
      )}
      {canReview && preview && valid && (
        <>
          <h4>
            {preview.project} · {review.branch} ·{' '}
            {review.applied ? tr('chat.appliedToSource') : tr('delivery.includeLocalChanges')}
          </h4>
          <details>
            <summary>
              {tr('delivery.oneCommitToInclude')} ·{' '}
              {review.commitMessage?.split(/\r?\n/, 1)[0] || tr('tasks.noTitle')}
            </summary>
            <p>
              {tr('delivery.base')} <CommitId id={review.base} />
            </p>
            <p>
              {tr('delivery.reviewedCommit')} <CommitId id={review.commit} />
            </p>
            {review.commitMessage && <div className="rd-message">{review.commitMessage}</div>}
          </details>
          <RemovedFiles review={review} />
          {parsed && (
            <details open>
              <summary>
                {tr('chat.filesChanged', { count: parsed.files.length })}{' '}
                <LineStats counts={parsed} />
              </summary>
              <ChangeList files={parsed.files} runId={review.runId} applied={review.applied} />
            </details>
          )}
          <details>
            <summary>{tr('delivery.reviewAllCodeForApproval')}</summary>
            <pre>{review.diff}</pre>
          </details>
          <p>{tr('delivery.reviewTheDirectorsReportQaAndLocalChecks')}</p>
          {preview.targets.map((t, i) => (
            <Remote key={i} t={t} i={i} preview />
          ))}
          <small>{tr('delivery.onlyConfiguredWorkflowsAreCheckedOtherActionsAnd')}</small>
          {preview.repairOffer && (
            <>
              <label className="gh-risk">
                <input
                  type="checkbox"
                  checked={repair}
                  onChange={(e) => allowRepair(e.target.checked)}
                />
                {tr('delivery.startOneAutomaticFixForCodeOrTest')}
              </label>
              <details>
                <summary>
                  {tr('delivery.itemsToResendToOpenai')} {preview.repairOffer.paths.length}
                  {tr('delivery.upTo')} {preview.repairOffer.turns}
                  {tr('delivery.calls')}
                </summary>
                <p>{tr('delivery.usesApprovedFileContentsAllowedInstructionsAndThe')}</p>
                <ul>
                  {preview.repairOffer.paths.map((path) => (
                    <li key={path}>
                      <code>{path}</code>
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
          {risk && (
            <label className="gh-risk">
              <input type="checkbox" checked={deploy} onChange={(e) => confirm(e.target.checked)} />
              {tr('delivery.iReviewedEachDestinationAndExplicitlyApproveAny')}
            </label>
          )}
          <div className="rd-actions">
            <button
              type="button"
              className="outline"
              disabled={pending}
              onClick={() => show(undefined)}
            >
              {tr('chat.close')}
            </button>
            <button
              type="button"
              className="primary"
              disabled={pending || (!!risk && !deploy)}
              onClick={() =>
                void send('approve', {
                  approval: preview.approval,
                  apply: !review.applied,
                  deploy: !!risk && deploy,
                  ...(repair && preview.repairOffer ? { allowRepair: true } : {}),
                })
              }
            >
              {!review.applied ? tr('delivery.applyLocally') : ''}
              {preview.targets.every((t) => t.already)
                ? tr('delivery.recheckCi')
                : tr('delivery.approveGithubPush')}
            </button>
          </div>
        </>
      )}
      {preview && review && !valid && (
        <button type="button" className="link" onClick={() => show(undefined)}>
          {tr('delivery.targetChangedReviewAgain')}
        </button>
      )}
      {pending && <span role="status">{tr('delivery.checkingCommitAndGithubConnection')}</span>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
