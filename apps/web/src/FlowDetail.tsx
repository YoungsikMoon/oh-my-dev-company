import { executionLabel } from './execution';
import { ExecutionUsage } from './UsageReport';
import { executionMetrics, usageTotals } from './runMetrics';
import { executionLog } from './executionLog';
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
import { workflows, type Run } from '../../../packages/contracts/index.ts';
import { routeName, taskTitle, type Snapshot, type TaskView } from './graphLayout';
import { clock, person, Status } from './FlowIdentity';
import { GitHubLink } from './GitHubRun';
import { GoalChecks, GoalEvidence } from './GoalResults';

const effortNames: Record<string, string> = {
  minimal: '최소',
  low: '낮음',
  medium: '보통',
  high: '높음',
  xhigh: '매우 높음',
  none: '없음',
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
            인용 위치 {group.length}곳<ChevronDown size={14} />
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
      {s && (
        <>
          <h4>완료 기준</h4>
          <p>{s.criteria || '지정하지 않음'}</p>
          <h4>제한 사항</h4>
          <p>{s.restrictions || '지정하지 않음'}</p>
          <h4>업무 유형</h4>
          <p>
            {s.boardName !== type && s.boardName + ' / '}
            {type} · {executionLabel(!!s.live, run.mode)}
          </p>
          {s.collaboration && (
            <>
              <h4>채널의 기본 협업 방식</h4>
              <p>{s.collaboration}</p>
            </>
          )}
        </>
      )}
    </>
  );
}

const tabs = ['작업 개요', '근거', '대화'];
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
      <h4>기록 시각</h4>
      <p>
        <time dateTime={stage.time}>{new Date(stage.time).toLocaleString('ko-KR')}</time>
      </p>
      {stage.commit && (
        <>
          <h4>대상 커밋</h4>
          <p>
            <code>{stage.commit}</code>
          </p>
        </>
      )}
      {stage.url && (
        <GitHubLink runId={run.id} url={stage.url}>
          {stage.kind === 'ci' ? 'CI 실행 보기' : 'GitHub에서 보기'}
        </GitHubLink>
      )}
    </>
  );
  const checkList = !!checks.length && (
    <>
      <ul className="fd-checks">
        {checks.map((check, i) => (
          <li key={i} data-tone={checkTone(check)}>
            {check}
          </li>
        ))}
      </ul>
      {checks.length === 16 && <small>검사 내역은 최대 16건까지 표시됩니다.</small>}
    </>
  );
  const pending =
    task.waitReason ??
    (task.state === 'running'
      ? (currentActivity?.state ?? '담당자가 작업을 시작했습니다.')
      : task.state === 'queued'
        ? task.automatic
          ? 'PC의 여유 자원과 확인된 Codex 호출 한도에 맞춰 실행 순서를 기다립니다.'
          : '담당자가 작업을 시작하기 전입니다.'
        : task.state === 'waiting'
          ? task.automatic
            ? '동료의 답변을 받은 뒤 작업을 이어갑니다.'
            : '선행 작업을 기다리고 있습니다.'
          : '이 시점에 제출된 결과가 없습니다.');
  const resultTitle =
    task.role === 'lead'
      ? /^P\d+$/.test(task.id)
        ? '보완 계획'
        : '배정 내용'
      : task.role === 'qa'
        ? '검토 결과'
        : '작업 결과';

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
              ' · 채널 이관'}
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
              {author ? author.title + ' · ' + person(author)[1] : '근거 ' + (i + 1)}
              {full && <small>{id}</small>}
            </h4>
          )}
          <RecordText
            text={run.evidence[id] ?? '근거 내용을 확인할 수 없습니다.'}
            showRefs={full}
          />
        </div>
      );
    });
  return (
    <aside className="flow-detail" aria-label="작업 상세" data-wide={wide}>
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
          title={wide ? '기본 크기로 보기' : '상세 넓게 보기'}
          aria-pressed={wide}
          onClick={toggleWidth}
        >
          {wide ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button type="button" title="작업 상세 닫기" onClick={close}>
          <X />
        </button>
      </header>
      <div className="fd-tabs" role="tablist" aria-label="작업 상세 항목">
        {tabs.map((label, i) => (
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
                  ArrowRight: (i + 1) % tabs.length,
                  ArrowLeft: (i + tabs.length - 1) % tabs.length,
                  Home: 0,
                  End: tabs.length - 1,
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
              <dl className="fd-stats">
                <div>
                  <dt>{details.confirmed ? '실행 모델' : '요청 모델'}</dt>
                  <dd>
                    {details.model}
                    <small>추론 {effortNames[details.effort] ?? details.effort}</small>
                  </dd>
                </div>
                <div>
                  <dt>사용 토큰</dt>
                  <dd>{tokens?.toLocaleString('ko-KR') ?? '미확인'}</dd>
                </div>
                <div>
                  <dt>소요 시간</dt>
                  <dd>
                    {details.elapsedMs !== undefined
                      ? (details.elapsedMs / 1000).toFixed(1) + '초'
                      : task.state === 'running'
                        ? '진행 중'
                        : '미확인'}
                  </dd>
                </div>
              </dl>
            )}
            {attempt && details && <ExecutionUsage attempt={attempt} />}
            {evaluation && (
              <section className="fd-assignment">
                <h4>
                  {evaluation.attempt ? '자동 보완 ' + evaluation.attempt + '회' : '최초 목표 검증'}
                </h4>
                <GoalEvidence step={evaluation} />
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
                <h4>{task.reworkNumber ? '보완 ' + task.reworkNumber + '차' : '배정 내용'}</h4>
                {task.assignment && <p>{task.assignment}</p>}
                {task.reworkNumber && incoming && <RecordText text={incoming.text} />}
                {!!task.files?.length && (
                  <Fold title={'수정 허용 범위 · ' + task.files.length + '개'} icon={FileText}>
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
                    {stage.kind === 'ci'
                      ? 'CI 실행'
                      : stage.kind === 'push'
                        ? '원격 반영'
                        : stage.kind === 'decision'
                          ? '대표 판단'
                          : '승인 기록'}
                  </h3>
                  <RecordText text={stage.detail} />
                  {remoteEvidence}
                  {onReview && stage.local && stage.status === 'waiting' && !task.historical && (
                    <button className="link" onClick={onReview}>
                      코드 변경에서 검토하기 <ArrowRight size={15} />
                    </button>
                  )}
                </>
              ) : start ? (
                <>
                  <h4>{run.round}차 업무 지시</h4>
                  <Brief run={run} />
                </>
              ) : final ? (
                <>
                  <h3>
                    <FileCheck2 size={16} />
                    {view.step?.local ? '원본 반영' : view.step ? 'GitHub 및 CI 결과' : '보고 내용'}
                  </h3>
                  {view.step && (
                    <>
                      <RecordText
                        text={view.deliveryReport || task.waitReason || view.step.detail}
                      />
                      <h4>로컬 작업 보고</h4>
                    </>
                  )}
                  <RecordText
                    reportAuthors={view.nodes.flatMap((n) => (n.member ? [n.member.name] : []))}
                    text={view.report?.summary ?? '팀의 작업이 끝나면 보고를 작성합니다.'}
                  />
                </>
              ) : inspection ? (
                <>
                  <h3>
                    <FileCheck2 size={16} />
                    {task.state === 'cancelled'
                      ? '검사 중단'
                      : task.state === 'failed'
                        ? '검사 미통과'
                        : (currentActivity?.state ?? '통합 검사')}
                  </h3>
                  <p>
                    시스템이 격리된 작업본에서 수정안을 모아 검사합니다. Codex 호출 횟수에는
                    포함되지 않습니다.
                  </p>
                  {checkList}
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
                      <p>담당 직원 · {view.team.workers.map((worker) => worker.name).join(', ')}</p>
                    )}
                  {evidence(false)}
                </>
              ) : (
                <>
                  <h3>
                    <Clock3 size={16} />
                    {task.state === 'running' ? '현재 작업' : '작업 상태'}
                  </h3>
                  <p>
                    {task.state === 'passed' && changes?.length
                      ? '수정안을 제출했습니다. 커밋에 포함된 변경은 최종 보고에서 확인할 수 있습니다.'
                      : pending}
                  </p>
                  {incoming && !task.reworkNumber && (
                    <>
                      <h4>전달받은 내용</h4>
                      <RecordText text={incoming.text} />
                    </>
                  )}
                </>
              )}
            </section>
            {!!commit?.changedFiles?.length && (
              <Fold
                title={'커밋에 포함된 파일 · ' + commit.changedFiles.length + '개'}
                icon={GitCommitHorizontal}
              >
                <p>{commit.changedFiles.join('\n')}</p>
                <p>
                  <code>{commit.commit}</code>
                </p>
              </Fold>
            )}
            {!!changes?.length && (
              <Fold title={'직원이 제출한 수정안 · ' + changes.length + '개'} icon={FileText}>
                <p>{changes.join('\n')}</p>
              </Fold>
            )}
            {(task.reworkOf || previous.length > 0 || next.length > 0) && (
              <nav className="fd-links" aria-label="연결된 작업">
                {task.reworkOf && related(task.reworkOf, '보완 대상', true)}
                {previous
                  .filter((e) => e.source !== task.reworkOf)
                  .map((e) =>
                    related(e.source, e.temporary ? '현재 마지막 작업' : '선행 작업', true),
                  )}
                {next.map((e) => related(e.target, '다음 작업'))}
              </nav>
            )}
            <div className="fd-sections">
              {!start && (
                <Fold icon={ClipboardList} title={run.round + '차 업무 지시'}>
                  <Brief run={run} />
                </Fold>
              )}
              {details && (
                <Fold icon={Settings2} title="실행 설정과 도구">
                  <h4>{details.confirmed ? '확인한 실행 설정' : '요청한 실행 설정'}</h4>
                  <p>
                    {details.model} · 추론 강도 {effortNames[details.effort] ?? details.effort}
                  </p>
                  <p>{details.why}</p>
                  <h4>
                    {sentAt ? 'Codex에 전달한 스킬' : '선택한 스킬'} · {details.skills.length}개
                  </h4>
                  <p>{details.skills.join('\n') || '선택된 스킬이 없습니다.'}</p>
                  {!!details.skillReasons?.length && (
                    <>
                      <h4>선택 이유와 활용 범위</h4>
                      <p>{details.skillReasons.join('\n')}</p>
                    </>
                  )}
                  {!!details.guides.length && (
                    <>
                      <h4>{sentAt ? '전달한 업무 규칙과 지침' : '선택한 업무 규칙과 지침'}</h4>
                      <p>{details.guides.join('\n')}</p>
                    </>
                  )}
                  {(!!details.skills.length || !!details.guides.length) && (
                    <p className="quiet">
                      {sentAt
                        ? clock(sentAt) +
                          '에 본문을 전달했습니다. 모델의 실제 준수 여부는 확인할 수 없습니다.'
                        : '현재 시점에는 Codex에 전달했다는 기록이 없습니다.'}
                    </p>
                  )}
                  {!!details.skipped.length && (
                    <>
                      <h4>제외한 항목과 사유</h4>
                      <p>{details.skipped.join('\n')}</p>
                    </>
                  )}
                  <h4>도구 실행 기록 · {calls.length}건</h4>
                  {calls.length ? (
                    calls.map((call, index) => (
                      <p key={index}>
                        <time dateTime={call.at}>{clock(call.at)}</time> ·{' '}
                        <strong>{call.state}</strong>
                        <br />
                        {call.name}
                      </p>
                    ))
                  ) : (
                    <p>이 직원의 도구 호출 기록이 없습니다.</p>
                  )}
                </Fold>
              )}
              {member &&
                (member.responsibility || member.instructions || member.skills.length > 0) && (
                  <Fold icon={UserRound} title="담당 업무와 지침">
                    {member.responsibility && (
                      <>
                        <h4>담당 업무</h4>
                        <p>{member.responsibility}</p>
                      </>
                    )}
                    {member.instructions && (
                      <>
                        <h4>배정 당시 지침</h4>
                        <p>{member.instructions}</p>
                      </>
                    )}
                    {member.skills.length > 0 && (
                      <>
                        <h4>배정 당시 스킬{run.settings?.live && ' · 실행 여부 별도'}</h4>
                        <p>{member.skills.join(' · ')}</p>
                      </>
                    )}
                  </Fold>
                )}
            </div>
            <section className="fd-history">
              <h3>
                <History size={16} />
                작업 이력
              </h3>
              <ol>
                {task.history.map(({ state, createdAt }, i) => (
                  <li key={i}>
                    {final &&
                    view.step &&
                    (state === 'passed' || state === 'succeeded') &&
                    i < task.history.length - 1 ? (
                      <span>로컬 보고 제출</span>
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
                기록된 커밋 · {commit.commit}
                <br />
                대상 · {commit.tree}
              </p>
            )}
            {!!commit?.changedFiles?.length && (
              <>
                <h4>커밋에 포함된 파일</h4>
                <p>{commit.changedFiles.join('\n')}</p>
              </>
            )}
            {!!readFiles?.length && (
              <>
                <h4>전달한 소스</h4>
                <p>{readFiles.join('\n')}</p>
              </>
            )}
            {!!changes?.length && (
              <>
                <h4>직원이 제출한 수정안</h4>
                <p>{changes.join('\n')}</p>
              </>
            )}
            {task.verifiedTree && <p>검증 대상 · {task.verifiedTree}</p>}
            {checkList}
            {evidence(true)}
            {!counts[1] && !task.verifiedTree && !commit && (
              <div className="fd-empty">
                <Inbox />이 시점에 제출된 근거가 없습니다.
              </div>
            )}
          </>
        )}
        {tab === 2 && (
          <>
            {!task.messages.length && (
              <div className="fd-empty">
                <MessageSquare />이 시점에 주고받은 대화가 없습니다.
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
                    {received ? '받은' : '보낸'}{' '}
                    {kind === 'handoff'
                      ? '인계'
                      : kind === 'question'
                        ? '질문'
                        : kind === 'answer'
                          ? '답변'
                          : '의견 요청'}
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
                      {other.title} 보기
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
