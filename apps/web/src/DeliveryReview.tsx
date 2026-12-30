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
import {
  canApprove,
  deliveryReason,
  isCurrent,
  matchesDelivery,
  type WorkScope,
} from './resultData';
import { checkTone, parseReviewDiff, splitHunk, type ReviewFile } from './reviewDiff';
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
      if (!matchesDelivery(props, result)) throw new Error('다른 회차의 결과입니다.');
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
  const parsed = useMemo(() => review && parseReviewDiff(review.diff), [review]);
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
        다시 조회
      </button>
    </div>
  ) : !review ? (
    <p className="rd-note" role="status">
      {query.isFetching
        ? '작업본의 접근 권한과 변경 내역을 확인하고 있습니다.'
        : '변경 내역을 확인할 수 없습니다.'}
    </p>
  ) : review.applied || props.report?.appliedAt ? (
    <p className="rd-applied">
      <Check size={16} />
      원본 반영 완료 · {review.branch}
      {props.report?.appliedAt && (
        <time dateTime={props.report.appliedAt}>
          {new Date(props.report.appliedAt).toLocaleString('ko-KR')}
        </time>
      )}
    </p>
  ) : !isCurrent(props) ? (
    <p className="rd-note">이전 회차는 조회만 가능합니다. 최신 보고에서 반영 여부를 확인하세요.</p>
  ) : !eligible ? (
    <p className="rd-note">검토할 변경과 커밋을 확인할 수 없어 원본 반영이 제한됩니다.</p>
  ) : blocked ? (
    <p className="rd-note">
      현재 원본 반영이 잠겼습니다. 연결 상태와 처리 중인 요청, 프로젝트 권한을 확인하세요.
    </p>
  ) : (
    <p className="rd-note">
      원본 미반영 · 승인 시 원본 브랜치와 기준 커밋, 충돌 여부를 다시 확인합니다.
    </p>
  );
  return { review, parsed, approvalButton, notice };
}

export type DeliveryState = ReturnType<typeof useDelivery>;

function Target({ review, project }: { review: Delivery; project: Project }) {
  return (
    <dl className="rd-target">
      <dt>대상 프로젝트</dt>
      <dd>
        <strong>{project.name}</strong> · {project.folder?.path}
      </dd>
      <dt>원본 브랜치</dt>
      <dd>
        <code>{review.branch}</code>
      </dd>
      <dt>기준 커밋</dt>
      <dd>
        <code>{review.base}</code>
      </dd>
      <dt>검토한 커밋</dt>
      <dd>
        <code>{review.commit}</code>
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
        승인 및 원본 반영
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        maxWidth="lg"
        fullWidth
        aria-labelledby={label}
      >
        <DialogTitle id={label}>원본 반영 전 최종 확인</DialogTitle>
        <DialogContent className="rd-dialog">
          <Target review={review} project={project} />
          <RemovedFiles review={review} />
          <ReviewChecks checks={review.checks} />
          <ReviewDiff diff={review.diff} view={view} />
          <p>
            승인하면 원본의 로컬 브랜치와 파일이 변경됩니다. 원격 저장소에 푸시하거나 배포하지
            않습니다.
          </p>
          <label className="rd-confirm">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={blocked}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>
              커밋 <code>{review.commit.slice(0, 12)}</code>을 원본 <strong>{review.branch}</strong>{' '}
              브랜치에 반영하는 데 동의합니다.
            </span>
          </label>
          <div className="rd-actions">
            <button className="outline" type="button" onClick={() => setOpen(false)}>
              취소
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
              {review.branch}에 반영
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
      <details className="rd-branch">
        <summary>
          <ChevronRight size={16} />
          <bdi>{review.branch}</bdi>
          <code>
            {review.base.slice(0, 8)} → {review.commit.slice(0, 8)}
          </code>
        </summary>
        <Target review={review} project={project} />
      </details>
      <RemovedFiles review={review} />
      <ReviewDiff diff={review.diff} view={view} />
      <ReviewChecks checks={review.checks} />
      {notice}
    </>
  );
  return (
    <>
      <div className="rd-toolbar">
        <h2>코드 변경</h2>
        <button className="link" type="button" onClick={() => setFull(true)} aria-haspopup="dialog">
          <Maximize2 size={15} />
          전체 화면 검토
        </button>
      </div>
      {content}
      {approvalButton()}
      <Dialog open={full} fullScreen onClose={() => setFull(false)} aria-labelledby={label}>
        <DialogTitle id={label} className="rd-toolbar">
          변경 검토 · {project.name}
          <button
            className="icon"
            type="button"
            aria-label="전체 화면 닫기"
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

function RemovedFiles({ review }: { review: Delivery }) {
  if (!review.removed?.length) return null;
  return (
    <section className="rd-checks" aria-label="이동 및 삭제 확인">
      <h3>{review.applied ? '원본에서 사라진 경로' : '승인하면 원본에서 사라지는 경로'}</h3>
      {review.removed.map((path) => {
        const move = review.moved?.find((m) => m.from === path);
        return (
          <div key={path} className="rd-partial">
            <TriangleAlert size={15} aria-hidden="true" />
            <span>
              {move ? '이동' : '삭제'} · <bdi>{path}</bdi>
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
export function ReviewChecks({ checks }: { checks: string[] }) {
  const realTests = checks.some(
    (check) =>
      /^통과 · 실제 (?:Vitest|pytest|Cargo test) ·/.test(check) && !check.includes(' (변경 전'),
  );
  const hasProjectTests =
    realTests ||
    checks.some(
      (check) =>
        !check.includes(' (변경 전') &&
        /^(?:통과|일부 미검증|미검증|실패) · 격리 테스트 .+ · 통과 \d+건 · 실패 \d+건/.test(check),
    );
  return (
    <section className="rd-checks" aria-label="자동 검사 결과">
      <h3>자동 검사</h3>
      {checks.map((check, i) => {
        const tone = checkTone(check);
        const Icon = tone === 'failed' ? CircleX : tone === 'partial' ? TriangleAlert : CircleCheck;
        return (
          <div className={'rd-' + tone} key={i}>
            <Icon size={15} aria-hidden="true" />
            <span>{check}</span>
          </div>
        );
      })}
      {!hasProjectTests && (
        <div className="rd-partial">
          <TriangleAlert size={15} aria-hidden="true" />
          <span>
            {checks.length
              ? '프로젝트의 기존 테스트 결과는 포함되지 않았습니다.'
              : '기록된 자동 검사 결과가 없습니다.'}
          </span>
        </div>
      )}
      {hasProjectTests && (
        <small>
          {realTests
            ? '후보 커밋의 별도 사본에서 프로젝트 설정으로 검사했습니다. 전체 빌드는 실행하지 않았습니다.'
            : '선택한 파일에 대한 결과입니다. 프로젝트 전체를 빌드하거나 검사하지 않았습니다.'}
        </small>
      )}
    </section>
  );
}

export function LineStats({ counts }: { counts: { added: number; removed: number } }) {
  return (
    <span className="rd-stats">
      <span>추가 {counts.added}줄</span>
      <span>삭제 {counts.removed}줄</span>
    </span>
  );
}

export function FileKind({ file }: { file: ReviewFile }) {
  return (
    <span className={'rd-kind ' + (file.created ? 'rd-new' : file.deleted ? 'rd-old' : '')}>
      {file.created ? '추가' : file.deleted ? '삭제' : '수정'}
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
  split,
  expanded,
  toggle,
}: {
  file: ReviewFile;
  split: boolean;
  expanded: boolean;
  toggle: () => void;
}) {
  const id = useId();
  return (
    <div className="rd-file">
      <button
        type="button"
        className="rd-file-title"
        aria-controls={id}
        aria-expanded={expanded}
        onClick={toggle}
      >
        <ChevronRight size={15} aria-hidden="true" />
        <FileKind file={file} />
        <bdi>{file.path}</bdi>
        <LineStats counts={file} />
      </button>
      <div
        hidden={!expanded}
        id={id}
        className="rd-lines"
        role="region"
        aria-label={file.path + '의 변경 내용'}
        tabIndex={0}
      >
        {expanded && (
          <table aria-label={file.path + '의 줄별 비교'}>
            <thead>
              <tr>
                <th scope="col" colSpan={split ? 2 : 1}>
                  원본
                </th>
                <th scope="col" colSpan={split ? 2 : 1}>
                  변경
                </th>
                {!split && <th scope="col">내용</th>}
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

function ReviewDiff({ diff, view }: { diff: string; view: ReturnType<typeof useDiffView> }) {
  const parsed = useMemo(() => parseReviewDiff(diff), [diff]);
  const { mode, setMode, expanded, setExpanded } = view;
  const all = parsed && expanded.size === parsed.files.length;
  return (
    <section className="rd-diff" aria-label="변경 내용">
      {parsed ? (
        <div className="rd-toolbar">
          <h3>변경 {parsed.files.length}개</h3>
          <LineStats counts={parsed} />
          {mode !== 'raw' && parsed.files.length > 1 && (
            <button
              type="button"
              className="link"
              onClick={() => setExpanded(new Set(all ? [] : parsed.files.map((_, i) => i)))}
            >
              {all ? '모두 접기' : '모두 펼치기'}
            </button>
          )}
          <div role="group" className="rd-modes" aria-label="비교 방식">
            {Object.entries({ unified: '통합', split: '나란히', raw: '원문' }).map(
              ([key, label]) => (
                <button
                  type="button"
                  key={key}
                  aria-pressed={key === mode}
                  onClick={() => setMode(key)}
                >
                  {label}
                </button>
              ),
            )}
          </div>
        </div>
      ) : (
        <p>파일별로 표시하기 어려운 변경입니다. 전체 원문을 확인하세요.</p>
      )}
      {parsed && mode !== 'raw' ? (
        parsed.files.map((file, i) => (
          <FileReview
            key={file.path}
            file={file}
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
        <pre tabIndex={0} aria-label="원본과 개발 결과의 전체 차이">
          <code>{diff}</code>
        </pre>
      )}
    </section>
  );
}
