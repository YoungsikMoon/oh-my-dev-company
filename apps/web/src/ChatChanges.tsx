import { t as tr } from './i18n.ts';
import { useId, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@mui/material';
import { ChevronDown, Files, X } from 'lucide-react';
import type { Comment } from '../../../packages/contracts/index.ts';
import {
  FileKind,
  FileName,
  FileReview,
  LineStats,
  useDelivery,
  type DeliveryState,
} from './DeliveryReview';
import { ReportBrief } from './ReportBriefPanel';
import { Markdown } from './Markdown';
import { isCurrent, matchesRound, type WorkScope } from './resultData';
import { fileLabel, type ReviewFile } from './reviewDiff';
import './chatChanges.css';

type Props = WorkScope & {
  report: Comment;
  visible: boolean;
  showChanges: (id: string) => void;
};

function Preview({
  file,
  close,
  runId,
  applied,
}: {
  file: ReviewFile;
  close: () => void;
  runId: string;
  applied?: boolean;
}) {
  const label = useId();
  const [expanded, setExpanded] = useState(true);
  return (
    <Dialog open fullWidth maxWidth="lg" onClose={close} aria-labelledby={label}>
      <DialogTitle id={label} className="rd-toolbar">
        {tr('chat.fileChanges')}
        <button className="icon" type="button" aria-label={tr('chat.closePreview')} onClick={close}>
          <X size={18} />
        </button>
      </DialogTitle>
      <DialogContent className="rd-dialog rd-expanded">
        <FileReview
          file={file}
          runId={runId}
          applied={applied}
          split={false}
          expanded={expanded}
          toggle={() => setExpanded(!expanded)}
        />
      </DialogContent>
    </Dialog>
  );
}

const limit = 3;
export function ChatReport(props: Props) {
  const { run, report, post } = props;
  // Use the same permission and commit checks as the review tab. The chat has no apply action.
  const delivery = useDelivery({ ...props, blocked: true, send: () => {} });
  return (
    <>
      <ReportBrief scope={props} delivery={delivery}>
        <Markdown
          text={report.body}
          fileLinks={!report.external}
          runId={report.external ? undefined : run.id}
          report={report.external ? undefined : { title: post.title, lead: report.leadName, run }}
          collapsible={false}
        />
      </ReportBrief>
      <ChatChanges {...props} delivery={delivery} />
    </>
  );
}
function ChatChanges(props: Props & { delivery: DeliveryState }) {
  const { run, report, post, showChanges } = props;
  const { review, parsed, notice } = props.delivery;
  if (
    !(report.actual ?? run.settings?.live) ||
    report.mode !== 'development' ||
    run.status !== 'succeeded' ||
    !matchesRound(props)
  )
    return null;

  const details = (
    <button type="button" className="outline" onClick={() => showChanges(run.id)}>
      {tr('chat.viewChanges')}
    </button>
  );
  if (!review || !parsed)
    return (
      <div className="om-changes-note">
        {!review ? notice : tr('chat.fileSummaryUnavailableReviewAllChanges')}
        {details}
      </div>
    );

  const applied = !!(review.applied || report.appliedAt);
  const state = applied
    ? tr('chat.appliedToSource')
    : isCurrent(props) && post.approvalPending
      ? tr('chat.awaitingApproval')
      : tr('chat.notApplied');
  const { files } = parsed;
  return (
    <section className="om-changes" aria-label={tr('chat.updatedFilesByRun', { round: run.round })}>
      <div className="om-changes-heading">
        <Files size={18} aria-hidden="true" />
        <div>
          <strong>{tr('chat.filesChanged', { count: files.length })}</strong>
          <div className="om-changes-status">
            <LineStats counts={parsed} />
            <span>{state}</span>
          </div>
        </div>
        {details}
      </div>
      <ChangeList files={files} runId={run.id} applied={applied} />
    </section>
  );
}

export function ChangeList({
  files,
  runId,
  applied,
}: {
  files: ReviewFile[];
  runId: string;
  applied?: boolean;
}) {
  const [all, setAll] = useState(false);
  const [selected, setSelected] = useState<string>();
  const listId = useId();
  const file = files.find((f) => f.path === selected);
  // Group by directory. Show the exact path on hover and in the comparison.
  const groups = new Map<string, ReviewFile[]>();
  for (const f of files) {
    const folder = fileLabel(f.path).folder;
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder)!.push(f);
  }
  const rows = [...groups.values()].flat();
  return (
    <div className="om-change-list">
      <div id={listId}>
        {(all ? rows : rows.slice(0, limit)).map((item, index) => {
          const folder = fileLabel(item.path).folder;
          return (
            <div key={item.path}>
              {groups.size > 1 && (!index || folder !== fileLabel(rows[index - 1].path).folder) && (
                <div className="om-change-folder" title={folder}>
                  <bdi>{folder || tr('delivery.rootFolder')}</bdi>
                </div>
              )}
              <button
                className="om-changes-file"
                type="button"
                aria-haspopup="dialog"
                title={item.path}
                onClick={() => setSelected(item.path)}
              >
                <FileKind file={item} />
                <FileName file={item} />
                <LineStats counts={item} />
              </button>
            </div>
          );
        })}
      </div>
      {files.length > limit && (
        <button
          type="button"
          className="om-changes-more"
          aria-expanded={all}
          aria-controls={listId}
          onClick={() => setAll(!all)}
        >
          {all ? tr('chat.collapseList') : tr('chat.showFiles', { count: files.length - limit })}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      )}
      {file && (
        <Preview file={file} runId={runId} applied={applied} close={() => setSelected(undefined)} />
      )}
    </div>
  );
}
