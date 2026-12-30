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
  FileKind,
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
  if (/^test-\d+$/.test(id)) return task.title + ' · 검사 기록';
  if (/^basis-\d+$/.test(id)) return task.title + ' · 분석 근거';
  return task.title;
}

function RecordedFiles({ props, delivery }: Context) {
  const { review, parsed } = delivery;
  if (!review) return null;
  return (
    <section className="wr-section">
      <div className="rd-toolbar">
        <h3>변경 파일 {parsed && parsed.files.length + '개'}</h3>
        {parsed && <LineStats counts={parsed} />}
        <button type="button" className="link" onClick={() => props.navigate('changes')}>
          코드 변경 보기 <ArrowRight size={14} />
        </button>
      </div>
      {parsed ? (
        <ul className="wr-files">
          {parsed.files.map((file) => (
            <li key={file.path}>
              <FileKind file={file} />
              <bdi>{file.path}</bdi>
              <LineStats counts={file} />
            </li>
          ))}
        </ul>
      ) : (
        <p>파일 목록을 분리할 수 없습니다. 코드 변경 탭에서 전체 원문을 확인하세요.</p>
      )}
    </section>
  );
}

function Checks({ data, delivery }: Context) {
  const checks = delivery.review?.checks ?? data.checks;
  if (!checks) return null;
  return (
    <>
      <ReviewChecks checks={checks} />
      {!delivery.review && checks.length === 16 && (
        <small>업무 흐름에 기록된 검사 내역은 최대 16건입니다.</small>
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
        <h2>결과물</h2>
        <span className="wr-secondary">
          {run.round}차 · {actual ? '제출 기록' : '모의 기록'}
        </span>
        {report && (
          <button type="button" className="link" onClick={() => navigate('report')}>
            최종 보고 <ArrowRight size={14} />
          </button>
        )}
      </div>
      {!actual && (
        <p className="rd-note">
          모의 실행에서 만든 예시입니다. 실제 프로젝트의 파일이나 테스트 결과가 아닙니다.
        </p>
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
          <h3>직원 제출 자료 {data.documents.length}건</h3>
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
                      {task.member?.name ?? '담당자 정보 없음'} · {task.member?.position ?? id}
                    </span>
                  </span>
                  {task.state === 'changes_requested' && (
                    <span className="wr-issue">보완 요청</span>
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
          <h3>제출된 자료가 없습니다</h3>
          <p>
            {report
              ? '이번 회차의 내용은 최종 보고에서 확인하세요.'
              : '직원이 자료를 제출하면 이곳에서 확인할 수 있습니다.'}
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
  const remoteFailed = github && ['failed', 'cancelled', 'unknown'].includes(github);
  const incomplete = run.status !== 'succeeded';
  const pending =
    dev &&
    !incomplete &&
    props.post.approvalPending &&
    !report.appliedAt &&
    !delivery.review?.applied;
  const next = previous
    ? '최신 회차의 보고를 확인하세요.'
    : remoteFailed
      ? 'GitHub 반영 기록을 열고 실패한 대상과 검사를 확인하세요.'
      : github && github !== 'succeeded'
        ? '원격 확인을 기다리고 있습니다.'
        : incomplete
          ? '종료 사유와 남은 작업을 확인한 뒤 보완할 내용을 알려 주세요.'
          : pending
            ? '검사 결과와 파일별 차이를 검토한 뒤 원본 반영 여부를 결정하세요.'
            : props.post.completedAt
              ? '대표가 업무를 완료했습니다. 필요한 경우 완료를 취소하거나 새 지시를 남기세요.'
              : '결과를 검토한 뒤 업무를 완료하거나 보완을 요청하세요.';
  return (
    <section className="wr-section">
      <h3>검토할 사항</h3>
      <dl className="wr-recap">
        <dt>발견된 문제</dt>
        <dd>
          {data.issues.length
            ? data.issues.map((task) => {
                const docs = data.documents.filter((doc) => doc.task === task);
                return (
                  <details key={task.id}>
                    <summary>
                      {task.title} · {task.state === 'failed' ? '실패' : '보완 요청'}
                    </summary>
                    {docs.length
                      ? docs.map((doc) => <Markdown key={doc.id} text={doc.text} />)
                      : '검증 결과와 종료 사유를 확인하세요.'}
                  </details>
                );
              })
            : remoteFailed
              ? '원격 반영 또는 CI를 완료하지 못했습니다.'
              : run.status === 'failed'
                ? '업무 실패 · 위 보고에서 종료 사유를 확인하세요.'
                : '별도 실패 또는 보완 요청 기록 없음'}
        </dd>
        <dt>미해결 사항</dt>
        <dd>
          {remoteFailed
            ? '대표 확인 필요 · 아래 GitHub 기록 참고'
            : incomplete
              ? '이번 회차가 완료되지 않았습니다. 위 보고의 종료 사유를 확인하세요.'
              : '별도 집계 없음 · 검토 기록과 보고 내용을 확인하세요.'}
        </dd>
        <dt>주의사항</dt>
        <dd>
          {run.settings?.restrictions && <p>{run.settings.restrictions}</p>}
          {delivery.notice}
          {!previous && pending && (
            <p className="wr-issue">
              보완 요청이나 추가 지시를 전송하면 이번 회차의 미반영 변경을 더 이상 승인할 수
              없습니다.
            </p>
          )}
        </dd>
        <dt>다음 단계</dt>
        <dd>{next}</dd>
      </dl>
    </section>
  );
}

function Duration({ elapsed }: { elapsed?: number }) {
  if (elapsed === undefined) return '미확인';
  const seconds = Math.floor(elapsed / 1000);
  if (!seconds) return '1초 미만';
  return (seconds >= 60 ? Math.floor(seconds / 60) + '분 ' : '') + (seconds % 60) + '초';
}

function DecisionBar({ props, delivery }: Context) {
  const { report, navigate, follow, blocked, onComplete, visible } = props;
  const completedAt = props.post.completedAt;
  const disabled = blocked || !visible;
  const current = isCurrent(props);
  const complete = canComplete(props, delivery.review);
  const domain = domainOf(props.project, props.post.boardId);
  const recorded = domain?.memories.some((m) => m.runId === props.run.id);
  return (
    <footer className="wr-footer">
      {!current && <p>이전 회차입니다. 보완 요청과 추가 지시는 최신 보고에서 작성하세요.</p>}
      <div className="rd-actions">
        {delivery.approvalButton()}
        {onComplete && (
          <button
            type="button"
            className={completedAt ? 'outline' : 'primary'}
            disabled={disabled}
            onClick={onComplete}
          >
            <CheckCheck size={15} />
            {completedAt ? '완료 취소' : '업무 완료'}
          </button>
        )}
        {current && report && (
          <>
            <button
              type="button"
              className="outline"
              disabled={disabled}
              onClick={() => follow(report, 'revise')}
            >
              <RotateCcw size={15} />
              보완 요청
            </button>
            <button
              type="button"
              className="outline"
              disabled={disabled}
              onClick={() => follow(report, 'follow')}
            >
              <MessageSquarePlus size={15} />
              추가 지시
            </button>
          </>
        )}
        {current && complete && report && domain && !domain.archived && props.openEditor && (
          <button
            type="button"
            className="link"
            title={domain.name + ' 도메인에 저장할 내용을 먼저 검토합니다.'}
            disabled={disabled}
            onClick={() => props.openEditor?.('memory:' + domain.id + ':' + props.post.id)}
          >
            <BookPlus size={15} />
            {recorded ? '도메인 지식 검토' : '도메인 지식에 추가'}
          </button>
        )}
        <button type="button" className="link" onClick={() => navigate('artifacts')}>
          <Folders size={15} />
          결과물 확인
        </button>
      </div>
      {current && props.run.status === 'succeeded' && (
        <small>
          {props.post.githubState && props.post.githubState !== 'succeeded'
            ? 'GitHub 반영과 CI가 성공한 후 업무를 완료할 수 있습니다.'
            : props.post.approvalPending
              ? '개발 결과를 원본에 반영한 후 업무를 완료할 수 있습니다.'
              : completedAt
                ? '대표가 업무를 완료했습니다 · ' + new Date(completedAt).toLocaleString('ko-KR')
                : '최종 보고를 읽어도 업무는 검토 대기로 남습니다.'}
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
        <h2>최종 보고를 기다리고 있습니다</h2>
        <p>회차가 종료되면 팀의 작업 내역과 검토 결과를 확인할 수 있습니다.</p>
        <button type="button" className="link" onClick={() => navigate('artifacts')}>
          결과물 확인 <ArrowRight size={15} />
        </button>
      </div>
    );
  const context = { props, data, delivery };
  const { usage } = data;
  const lead = data.people.find((m) => m.role === 'lead');
  const reviewer = report.leadName || lead?.name;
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
        <h2>{run.round}차 최종 보고</h2>
        {data.report?.source === 'team_records' && (
          <span className="wr-secondary">팀 기록에서 자동 작성</span>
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
          {new Date(report.createdAt).toLocaleString('ko-KR', {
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
      <details className="report-records">
        <summary>업무 지시와 검증 기록{report.actual ? ' · 사용량' : ''}</summary>
        <GoalReport run={run} />
        <dl className="wr-recap">
          <dt>최초 업무 지시</dt>
          <dd>
            <Markdown text={post.instruction} />
          </dd>
          {run.round > 1 && (
            <>
              <dt>{run.round}차 추가 지시</dt>
              <dd>
                <Markdown text={run.instruction} />
              </dd>
            </>
          )}
          {run.settings?.criteria &&
            run.settings.criteria !== run.settings.goal?.criteria?.join('\n') && (
              <>
                <dt>완료 기준</dt>
                <dd>{run.settings.criteria}</dd>
              </>
            )}
          {routes.length > 0 && (
            <>
              <dt>참여 채널</dt>
              <dd>{routes.join(' · ')}</dd>
            </>
          )}
          <dt>참여 직원</dt>
          <dd className="wr-staff">
            {data.people.length
              ? data.people.map((m) => (
                  <span key={m.role}>
                    <Avatar name={m.name} role={m.role} size={23} />
                    {m.name}
                    <span className="wr-secondary">{m.position}</span>
                  </span>
                ))
              : '참여 기록 없음'}
          </dd>
          <dt>실행 시간</dt>
          <dd>
            <Duration elapsed={usage.elapsed} />{' '}
            {usage.elapsed !== undefined && (
              <span className="wr-secondary">이번 회차의 로컬 실행부터 보고까지</span>
            )}
            {elapsed >= 0 && (
              <p>
                최초 지시부터 원격 결과까지 <Duration elapsed={elapsed} /> · 승인 대기 포함
              </p>
            )}
          </dd>
          <dt>사용량</dt>
          <dd>
            {report.actual ? (
              <UsageReport metrics={data.metrics} />
            ) : (
              '모의 실행 · 실제 사용량 없음'
            )}
          </dd>
        </dl>
        {!!work.length && (
          <section className="wr-section">
            <h3>주요 작업</h3>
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
          <h3>검증 결과</h3>
          {reviews.map(({ id, task, text }) => (
            <div className="wr-qa" key={id}>
              <b>{task.title}</b>
              <Markdown text={text} prose />
            </div>
          ))}
          <Checks {...context} />
          {!delivery.review && !data.checks && (
            <p className="rd-note">별도로 확인할 수 있는 자동 검사 내역이 없습니다.</p>
          )}
        </section>
        <Attention {...context} />
      </details>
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
  const data = useMemo(() => resultData(run), [run]);
  const context = { props, data, delivery };
  return (
    <div className="wr-scroll" key={tab} tabIndex={0}>
      <div className="wr-content">
        {tab === 'artifacts' ? (
          <Results {...context} />
        ) : tab === 'report' ? (
          <FinalReport {...context} github={github} />
        ) : delivery.review && project ? (
          <DeliveryReview delivery={delivery} project={project} />
        ) : (
          <>
            <div className="wr-empty">
              <GitCompareArrows size={28} />
              <h2>코드 변경</h2>
              {delivery.notice}
              <button type="button" className="link" onClick={() => navigate('artifacts')}>
                결과물 확인 <ArrowRight size={15} />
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
        선택한 업무와 회차가 일치하지 않습니다.
      </p>
    );
  return <RoundResults key={props.run.id} {...props} />;
}
