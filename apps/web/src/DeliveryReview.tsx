import { t as tr, locale } from './i18n.ts';
import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogTitle } from '@mui/material';
import {
  Check,
  ChevronRight,
  CircleCheck,
  CircleX,
  GitMerge,
  Maximize2,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { Delivery, Project } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import { CommitId } from './CommitId';
import { useSources } from './ChatFiles';
import { fileParts } from './chatFileLinks';
import { GitHubLink, type GitHubRun } from './GitHubRun';
import { recordedCommitUrl } from './githubStatus';
import {
  canApprove,
  deliveryReason,
  isCurrent,
  matchesDelivery,
  type WorkScope,
} from './resultData';
import {
  checkTone,
  checkTotals,
  fileLabel,
  parseReviewDiff,
  splitHunk,
  type ReviewFile,
} from './reviewDiff';
import './reviewDiff.css';

type DeliveryProps = WorkScope & {
  visible: boolean;
  blocked: boolean;
  send: (path: string, body: Record<string, unknown>) => void;
};

export function useDelivery(props: DeliveryProps) {
  const { project, run, post, visible, blocked, send } = props;
  const path = '/runs/' + encodeURIComponent(run.id);
  const reason = deliveryReason(props);
  const query = useQuery({
    queryKey: ['delivery', run.id, post.projectId],
    queryFn: async ({ signal }) => {
      const result = await api<Delivery>(path + '/delivery', { signal });
      if (!matchesDelivery(props, result))
        throw new Error(tr('delivery.theseResultsAreFromAnotherRun'));
      return result;
    },
    enabled: visible && !reason,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  // Never display stale paths while permissions and the workspace are rechecked.
  const review =
    !reason && visible && query.isSuccess && !query.isFetching && matchesDelivery(props, query.data)
      ? query.data
      : undefined;
  const parsed = useMemo(
    () => review && parseReviewDiff(review.diff, review.moved),
    [review, locale()],
  );
  const eligible = canApprove(props, review);
  const approvalButton = (close?: () => void) =>
    eligible && project && review ? (
      <Approval
        key={review.approvalScope}
        review={review}
        project={project}
        blocked={blocked}
        approve={() => {
          if (blocked || !visible || !canApprove(props, review)) return;
          const { commit, base, tree, reportId, approvalScope } = review;
          close?.();
          send(path + '/apply', { commit, base, tree, reportId, approvalScope });
        }}
      />
    ) : null;
  const notice = reason ? (
    <p className="rd-note">{reason}</p>
  ) : query.isError ? (
    <div className="rd-error" role="alert">
      <span>{explain(query.error)}</span>
      <button
        type="button"
        className="link"
        onClick={() => void query.refetch()}
        disabled={query.isFetching}
      >
        {tr('delivery.refresh')}
      </button>
    </div>
  ) : !review ? (
    <p className="rd-note" role="status">
      {query.isFetching
        ? tr('delivery.checkingWorkspacePermissionsAndChanges')
        : tr('delivery.changesUnavailable')}
    </p>
  ) : review.applied || props.report?.appliedAt ? (
    <p className="rd-applied">
      <Check size={16} />
      {tr('delivery.appliedToSource')} {review.branch}
      {props.report?.appliedAt && (
        <time dateTime={props.report.appliedAt}>
          {new Date(props.report.appliedAt).toLocaleString(locale())}
        </time>
      )}
    </p>
  ) : !isCurrent(props) ? (
    <p className="rd-note">{tr('delivery.pastRunsAreReadOnlyCheckTheLatest')}</p>
  ) : !eligible ? (
    <p className="rd-note">{tr('delivery.theChangesAndCommitCantBeVerifiedApplying')}</p>
  ) : blocked ? (
    <p className="rd-note">{tr('delivery.applyingChangesIsLockedCheckTheConnectionPending')}</p>
  ) : (
    <p className="rd-note">{tr('delivery.notAppliedApprovalRechecksTheSourceBranchBase')}</p>
  );
  return { review, parsed, approvalButton, notice };
}

export type DeliveryState = ReturnType<typeof useDelivery>;

export function CommitHistory({
  delivery,
  github,
}: {
  delivery: DeliveryState;
  github?: GitHubRun;
}) {
  const { review } = delivery;
  const view = useDiffView();
  const [opened, setOpened] = useState(false);
  if (!review) return null;
  const title = review.commitMessage?.trim().split(/\r?\n/, 1)[0];
  return (
    <details className="rd-history" onToggle={(event) => setOpened(event.currentTarget.open)}>
      <summary>
        {tr('delivery.reviewedChange')} · {title || tr('tasks.noTitle')}
      </summary>
      {opened && (
        <>
          {review.commitMessage && <div className="rd-message">{review.commitMessage}</div>}
          <CommitId id={review.commit} />
          {github?.commit === review.commit &&
            github.results.map((result) => {
              const { target } = result;
              const commitUrl = recordedCommitUrl(result, review.commit);
              return commitUrl ? (
                <GitHubLink key={target.repo + target.branch} runId={review.runId} url={commitUrl}>
                  {target.repo} · {tr('delivery.viewCommit')}
                </GitHubLink>
              ) : null;
            })}
          <ReviewDiff review={review} view={view} />
        </>
      )}
    </details>
  );
}

function Target({ review, project }: { review: Delivery; project: Project }) {
  return (
    <dl className="rd-target">
      <dt>{tr('delivery.targetProject')}</dt>
      <dd>
        <strong>{project.name}</strong> · {project.folder?.path}
      </dd>
      <dt>{tr('delivery.sourceBranch')}</dt>
      <dd>
        <code>{review.branch}</code>
      </dd>
      <dt>{tr('delivery.baseCommit')}</dt>
      <dd>
        <CommitId id={review.base} />
      </dd>
      <dt>{tr('delivery.reviewedCommit')}</dt>
      <dd>
        {review.commitMessage && <div className="rd-message">{review.commitMessage}</div>}
        <CommitId id={review.commit} />
      </dd>
    </dl>
  );
}

function Approval({
  review,
  project,
  blocked,
  approve,
}: {
  review: Delivery;
  project: Project;
  blocked: boolean;
  approve: () => void;
}) {
  const label = useId();
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const view = useDiffView();
  return (
    <>
      <button
        className="primary"
        type="button"
        disabled={blocked}
        onClick={() => {
          setConfirmed(false);
          setOpen(true);
        }}
        aria-haspopup="dialog"
      >
        <GitMerge size={16} />
        {tr('delivery.approveAndApplyLocally')}
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        maxWidth="lg"
        fullWidth
        aria-labelledby={label}
      >
        <DialogTitle id={label}>{tr('delivery.confirmLocalChanges')}</DialogTitle>
        <DialogContent className="rd-dialog">
          <p>{tr('delivery.approvalUpdatesYourLocalBranchAndFilesNothing')}</p>
          <Target review={review} project={project} />
          <RemovedFiles review={review} />
          <ReviewChecks checks={review.checks} statuses={review.checkStatuses} />
          <ReviewDiff review={review} view={view} />
          <label className="rd-confirm">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={blocked}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>
              {tr('delivery.commit')} <code>{review.commit.slice(0, 12)}</code>
              {tr('delivery.toSourceBranch')} <strong>{review.branch}</strong>{' '}
              {tr('delivery.iAgreeToApplyTheseChanges')}
            </span>
          </label>
          <div className="rd-actions">
            <button className="outline" type="button" onClick={() => setOpen(false)}>
              {tr('tasks.cancel')}
            </button>
            <button
              className="primary"
              type="button"
              disabled={blocked || !confirmed}
              onClick={() => {
                if (!confirmed || blocked) return;
                setOpen(false);
                approve();
              }}
            >
              {review.branch}
              {tr('delivery.apply')}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function DeliveryReview({
  delivery,
  project,
}: {
  delivery: DeliveryState;
  project: Project;
}) {
  const { review, approvalButton, notice } = delivery;
  const view = useDiffView();
  const [full, setFull] = useState(false);
  const label = useId();
  if (!review) return null;
  const content = (
    <>
      {notice}
      <details className="rd-branch">
        <summary>
          <ChevronRight size={16} />
          {tr('delivery.sourceBranch')} <bdi>{review.branch}</bdi> · {tr('delivery.commitDetails')}
        </summary>
        <Target review={review} project={project} />
      </details>
      <RemovedFiles review={review} />
      <ReviewChecks checks={review.checks} statuses={review.checkStatuses} />
      <ReviewDiff review={review} view={view} />
    </>
  );
  return (
    <>
      <div className="rd-toolbar">
        <h2>{tr('delivery.codeChanges')}</h2>
        <button className="link" type="button" onClick={() => setFull(true)} aria-haspopup="dialog">
          <Maximize2 size={15} />
          {tr('delivery.reviewInFullScreen')}
        </button>
      </div>
      {content}
      {approvalButton()}
      <Dialog open={full} fullScreen onClose={() => setFull(false)} aria-labelledby={label}>
        <DialogTitle id={label} className="rd-toolbar">
          {tr('delivery.reviewChanges')} {project.name}
          <button
            className="icon"
            type="button"
            aria-label={tr('delivery.exitFullScreen')}
            onClick={() => setFull(false)}
          >
            <X size={20} />
          </button>
        </DialogTitle>
        <DialogContent className="rd-dialog rd-expanded">
          {content}
          {approvalButton(() => setFull(false))}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RemovedFiles({ review }: { review: Delivery }) {
  if (!review.removed?.length) return null;
  return (
    <section className="rd-checks" aria-label={tr('delivery.reviewMovedAndDeletedFiles')}>
      <h3>
        {review.applied
          ? tr('delivery.pathsRemovedFromSource')
          : tr('delivery.pathsRemovedUponApproval')}
      </h3>
      {review.removed.map((path) => {
        const move = review.moved?.find((m) => m.from === path);
        return (
          <div key={path} className="rd-partial">
            <TriangleAlert size={15} aria-hidden="true" />
            <span>
              {move ? tr('delivery.move') : tr('delivery.delete')} · <bdi>{path}</bdi>
              {move && (
                <>
                  {' '}
                  → <bdi>{move.to}</bdi>
                </>
              )}
            </span>
          </div>
        );
      })}
    </section>
  );
}
export function ReviewChecks({
  checks,
  statuses,
}: {
  checks: string[];
  statuses?: import('../../../packages/contracts/index.ts').CheckStatus[];
}) {
  const { passed, failed, partial } = checkTotals(checks, statuses);
  const realTests = checks.some(
    (check) =>
      /^(?:통과 · 실제|Passed ·) (?:Vitest|pytest|Cargo test) ·/.test(check) &&
      !/ \((?:변경 전|failed before the change)/.test(check),
  );
  const hasProjectTests =
    realTests ||
    checks.some(
      (check) =>
        !/ \((?:변경 전|failed before the change)/.test(check) &&
        (/^(?:통과|일부 미검증|미검증|실패) · 격리 테스트 .+ · 통과 \d+건 · 실패 \d+건/.test(
          check,
        ) ||
          /^(?:Passed|Partially verified|Unverified|Failed) · Isolated test .+ · Passed \d+ · Failed \d+/.test(
            check,
          )),
    );
  return (
    <section className="rd-checks" aria-label={tr('delivery.automatedCheckResults')}>
      <h3>{tr('delivery.automatedChecks')}</h3>
      {checks.length > 0 && (
        <>
          <div className="rd-check-summary">
            {failed > 0 && (
              <b className="rd-failed">{tr('delivery.checksFailed', { count: failed })}</b>
            )}
            {partial > 0 && (
              <b className="rd-partial">{tr('delivery.checksUnknown', { count: partial })}</b>
            )}
            {passed > 0 && (
              <b className="rd-passed">{tr('delivery.checksPassed', { count: passed })}</b>
            )}
          </div>
          {failed > 0 && <p className="rd-failed">{tr('tasks.failedChecks')}</p>}
          {!failed && partial > 0 && <p className="rd-partial">{tr('tasks.partialChecks')}</p>}
          <details className="rd-records">
            <summary>{tr('delivery.checkRecords')}</summary>
            {checks.map((check, i) => {
              const tone = checkTone(check, statuses?.[i]);
              const Icon =
                tone === 'failed' ? CircleX : tone === 'partial' ? TriangleAlert : CircleCheck;
              return (
                <div className={'rd-' + tone} key={i}>
                  <Icon size={15} aria-hidden="true" />
                  <span>{check}</span>
                </div>
              );
            })}
          </details>
        </>
      )}
      {!hasProjectTests && (
        <div className="rd-partial">
          <TriangleAlert size={15} aria-hidden="true" />
          <span>
            {checks.length
              ? tr('delivery.existingProjectTestsAreNotIncluded')
              : tr('delivery.noAutomatedChecksRecorded')}
          </span>
        </div>
      )}
      {hasProjectTests && (
        <small>
          {realTests
            ? tr('delivery.checkedASeparateCopyOfTheCandidateCommit')
            : tr('delivery.onlySelectedFilesWereCheckedNoFullProject')}
        </small>
      )}
    </section>
  );
}

export function LineStats({ counts }: { counts: { added: number; removed: number } }) {
  const summary = [
    tr('chat.additions', { count: counts.added }),
    tr('chat.deletions', { count: counts.removed }),
  ].join(', ');
  return (
    <span className="rd-stats" role="img" aria-label={summary} title={summary} dir="ltr">
      <span>+{counts.added.toLocaleString(locale())}</span>
      <span>−{counts.removed.toLocaleString(locale())}</span>
    </span>
  );
}

export function FileName({ file }: { file: ReviewFile }) {
  const { name, role } = fileLabel(file.path);
  const previous = file.movedFrom && fileLabel(file.movedFrom).name;
  return (
    <span className="rd-name">
      {previous && previous !== name && (
        <>
          <bdi>{previous}</bdi> →{' '}
        </>
      )}
      <bdi>{name}</bdi>
      {role && <small>{role}</small>}
    </span>
  );
}

export function FileKind({ file }: { file: ReviewFile }) {
  return (
    <span className={'rd-kind ' + (file.created ? 'rd-new' : file.deleted ? 'rd-old' : '')}>
      {file.movedFrom
        ? tr('delivery.move')
        : file.created
          ? tr('delivery.add')
          : file.deleted
            ? tr('delivery.delete')
            : tr('delivery.edit')}
    </span>
  );
}

type Hunk = ReviewFile['hunks'][number];
function SplitRows({ hunk }: { hunk: Hunk }) {
  return splitHunk(hunk.lines).map(({ left, right }, i) => (
    <tr key={i}>
      <td className="rd-number">{left?.before}</td>
      <td className={left && 'rd-' + left.kind}>
        <code>{left?.text}</code>
      </td>
      <td className="rd-number">{right?.after}</td>
      <td className={right && 'rd-' + right.kind}>
        <code>{right?.text}</code>
      </td>
    </tr>
  ));
}

function UnifiedRows({ hunk }: { hunk: Hunk }) {
  return hunk.lines.map((line, i) => (
    <tr key={i} className={'rd-' + line.kind}>
      <td className="rd-number">{line.before}</td>
      <td className="rd-number">{line.after}</td>
      <td>
        <code>{line.text}</code>
      </td>
    </tr>
  ));
}

export function FileReview({
  file,
  runId,
  applied,
  split,
  expanded,
  toggle,
}: {
  file: ReviewFile;
  runId: string;
  applied?: boolean;
  split: boolean;
  expanded: boolean;
  toggle: () => void;
}) {
  const id = useId();
  const sources = useSources();
  // The preview endpoint reads the current source, never the proposed workspace.
  const currentPath = applied
    ? !file.deleted && file.path
    : !file.created && (file.movedFrom ?? file.path);
  const part = currentPath && fileParts(currentPath, sources?.root, true)[0];
  return (
    <div className="rd-file">
      <button
        type="button"
        className="rd-file-title"
        title={file.path}
        aria-controls={id}
        aria-expanded={expanded}
        onClick={toggle}
      >
        <ChevronRight size={15} aria-hidden="true" />
        <FileKind file={file} />
        <FileName file={file} />
        <LineStats counts={file} />
      </button>
      {expanded && (
        <div className="rd-path">
          <bdi>{file.movedFrom ? file.movedFrom + ' → ' + file.path : file.path}</bdi>
          {sources && part && typeof part !== 'string' && part.path === currentPath && (
            <button
              type="button"
              className="link"
              onClick={() => sources.open({ runId, path: part.path })}
            >
              {tr('delivery.currentSource')}
            </button>
          )}
        </div>
      )}
      <div
        hidden={!expanded}
        id={id}
        className="rd-lines"
        role="region"
        aria-label={file.path + tr('delivery.changes')}
        tabIndex={0}
      >
        {expanded && (
          <table aria-label={file.path + tr('delivery.lineComparison')}>
            <thead>
              <tr>
                <th scope="col" colSpan={split ? 2 : 1}>
                  {tr('delivery.original')}
                </th>
                <th scope="col" colSpan={split ? 2 : 1}>
                  {tr('delivery.modified')}
                </th>
                {!split && <th scope="col">{tr('delivery.contents')}</th>}
              </tr>
            </thead>
            {file.hunks.map((hunk, i) => (
              <tbody key={i}>
                <tr className="rd-hunk">
                  <th colSpan={split ? 4 : 3} scope="rowgroup">
                    <code>{hunk.header}</code>
                  </th>
                </tr>
                {split ? <SplitRows hunk={hunk} /> : <UnifiedRows hunk={hunk} />}
              </tbody>
            ))}
          </table>
        )}
      </div>
    </div>
  );
}

function useDiffView() {
  const [mode, setMode] = useState('unified');
  const [expanded, setExpanded] = useState(new Set([0]));
  return { mode, setMode, expanded, setExpanded };
}

function ReviewDiff({ review, view }: { review: Delivery; view: ReturnType<typeof useDiffView> }) {
  const { diff, moved } = review;
  const parsed = useMemo(() => parseReviewDiff(diff, moved), [diff, moved, locale()]);
  const { mode, setMode, expanded, setExpanded } = view;
  const all = parsed && expanded.size === parsed.files.length;
  return (
    <section className="rd-diff" aria-label={tr('delivery.changes2')}>
      {parsed ? (
        <div className="rd-toolbar">
          <h3>{tr('chat.filesChanged', { count: parsed.files.length })}</h3>
          <LineStats counts={parsed} />
          {mode !== 'raw' && parsed.files.length > 1 && (
            <button
              type="button"
              className="link"
              onClick={() => setExpanded(new Set(all ? [] : parsed.files.map((_, i) => i)))}
            >
              {all ? tr('delivery.collapseAll') : tr('delivery.expandAll')}
            </button>
          )}
          <div role="group" className="rd-modes" aria-label={tr('delivery.diffLayout')}>
            {Object.entries({
              unified: tr('delivery.unified'),
              split: tr('delivery.sideBySide'),
              raw: tr('delivery.raw'),
            }).map(([key, label]) => (
              <button
                type="button"
                key={key}
                aria-pressed={key === mode}
                onClick={() => setMode(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p>{tr('delivery.thisChangeCantBeDisplayedPerFileReview')}</p>
      )}
      {parsed && mode !== 'raw' ? (
        parsed.files.map((file, i) => (
          <FileReview
            key={file.path}
            file={file}
            runId={review.runId}
            applied={review.applied}
            split={mode === 'split'}
            expanded={expanded.has(i)}
            toggle={() => {
              const next = new Set(expanded);
              if (!next.delete(i)) next.add(i);
              setExpanded(next);
            }}
          />
        ))
      ) : (
        <pre tabIndex={0} aria-label={tr('delivery.fullDiffAgainstTheSource')}>
          <code>{diff}</code>
        </pre>
      )}
    </section>
  );
}
