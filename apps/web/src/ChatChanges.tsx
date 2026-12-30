import { useId, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@mui/material';
import { ChevronDown, Files, X } from 'lucide-react';
import type { Comment } from '../../../packages/contracts/index.ts';
import { FileKind, FileReview, useDelivery, type DeliveryState } from './DeliveryReview';
import { ReportBrief } from './ReportBriefPanel';
import { Markdown } from './Markdown';
import { isCurrent, matchesRound, type WorkScope } from './resultData';
import type { ReviewFile } from './reviewDiff';
import './chatChanges.css';

type Props = WorkScope & {
  report: Comment;
  visible: boolean;
  showChanges: (id: string) => void;
};

function Stats({ counts }: { counts: Pick<ReviewFile, 'added' | 'removed'> }) {
  const { added, removed } = counts;
  const summary = '추가 ' + added + '줄, 삭제 ' + removed + '줄';
  return (
    <span className="rd-stats" role="img" aria-label={summary} title={summary}>
      <span>+{added}</span>
      <span>−{removed}</span>
    </span>
  );
}

function Preview({ file, close }: { file: ReviewFile; close: () => void }) {
  const label = useId();
  const [expanded, setExpanded] = useState(true);
  return (
    <Dialog open fullWidth maxWidth="lg" onClose={close} aria-labelledby={label}>
      <DialogTitle id={label} className="rd-toolbar">
        파일 변경 내용
        <button className="icon" type="button" aria-label="미리보기 닫기" onClick={close}>
          <X size={18} />
        </button>
      </DialogTitle>
      <DialogContent className="rd-dialog rd-expanded">
        <FileReview
          file={file}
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
    <ReportBrief scope={props} delivery={delivery}>
      <Markdown
        text={report.body}
        runId={run.id}
        report={{ title: post.title, lead: report.leadName, run }}
        collapsible={false}
      />
      <ChatChanges {...props} delivery={delivery} />
    </ReportBrief>
  );
}
function ChatChanges(props: Props & { delivery: DeliveryState }) {
  const { run, report, post, showChanges } = props;
  const { review, parsed, notice } = props.delivery;
  const [all, setAll] = useState(false);
  const [selected, setSelected] = useState<number>();
  const listId = useId();
  if (
    !(report.actual ?? run.settings?.live) ||
    report.mode !== 'development' ||
    run.status !== 'succeeded' ||
    !matchesRound(props)
  )
    return null;

  const details = (
    <button type="button" className="outline" onClick={() => showChanges(run.id)}>
      변경 사항 보기
    </button>
  );
  if (!review || !parsed)
    return (
      <div className="om-changes-note">
        {!review ? notice : '파일별 요약을 만들 수 없습니다. 전체 변경 내용을 확인하세요.'}
        {details}
      </div>
    );

  const applied = !!(review.applied || report.appliedAt);
  const state = applied
    ? '원본 반영 완료'
    : isCurrent(props) && post.approvalPending
      ? '승인 대기'
      : '원본 미반영';
  const { files } = parsed;
  const file = selected === undefined ? undefined : files[selected];
  return (
    <section className="om-changes" aria-label={run.round + '차 변경 파일'}>
      <div className="om-changes-heading">
        <Files size={18} aria-hidden="true" />
        <div>
          <strong>파일 {files.length}개 변경</strong>
          <div className="om-changes-status">
            <Stats counts={parsed} />
            <span>{state}</span>
          </div>
        </div>
        {details}
      </div>
      <div id={listId}>
        {(all ? files : files.slice(0, limit)).map((item, index) => (
          <button
            className="om-changes-file"
            type="button"
            aria-haspopup="dialog"
            key={item.path}
            onClick={() => setSelected(index)}
          >
            {(item.created || item.deleted) && <FileKind file={item} />}
            <bdi>{item.path}</bdi>
            <Stats counts={item} />
          </button>
        ))}
      </div>
      {files.length > limit && (
        <button
          type="button"
          className="om-changes-more"
          aria-expanded={all}
          aria-controls={listId}
          onClick={() => setAll(!all)}
        >
          {all ? '목록 접기' : '파일 ' + (files.length - limit) + '개 더 보기'}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      )}
      {file && <Preview file={file} close={() => setSelected(undefined)} />}
    </section>
  );
}
