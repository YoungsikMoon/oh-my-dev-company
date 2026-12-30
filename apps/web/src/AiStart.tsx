import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Check,
  ChevronRight,
  FilePlus2,
  FolderPlus,
  Rocket,
  Play,
  FileText,
  X,
} from 'lucide-react';
import type { AiGlobalSettings, AiSettingsData } from '../../../packages/contracts/ai.ts';
import type { ListResult, Project } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import { CodexSetup, useCodexReadiness } from './CodexConnection';
import { accountName } from './codexSetup';
import { hasFiles, hasSources, instructionExample, sourcesOf, type AiPage } from './aiWorkspace';
import { extendedSkills } from './skillOffer';
import { ProjectSkillAutomation } from './ProjectSkillAutomation';
import { useAiSettings } from './useAiSettings';
import { projectPath } from './ManagementForms';
import { activeBoards } from './domainView';
import { reviewState, stateLabel } from './inboxModel';
import { NewTask } from './NewTask';
import { newDiscussion, practiceProject, type TaskEditor } from './taskPlanning';
import './aiSettings.css';
import './aiWorkspace.css';

export function useCommonAi(active: boolean) {
  return useAiSettings<AiGlobalSettings>('/ai', null, active, false, ({ version, system }) => ({
    version,
    system,
  }));
}
type Common = ReturnType<typeof useCommonAi>;

function Connection({ common, dirty }: { common: Common; dirty: boolean }) {
  if (!common.data) return common.loading;
  return (
    <>
      <CodexSetup
        version={common.data.version}
        connection={common.data.connection}
        dirty={dirty}
        busy={common.busy}
        connect={() => common.run('connect')}
        account={common.account}
      />
      {common.error && (
        <p role="alert" className="ai-warn">
          {common.error}
        </p>
      )}
      {dirty && (
        <p className="mg-text">
          계정 변경과 연결 확인 전에 아래에서 프로젝트 설정을 저장하거나 되돌리세요.
        </p>
      )}
    </>
  );
}

export function Welcome({
  add,
  blocked,
  demo = false,
}: {
  add: () => void;
  blocked: boolean;
  demo?: boolean;
}) {
  const common = useCommonAi(!demo);
  const ready = useCodexReadiness(common.data?.connection, !demo);
  const [sample] = useState(practiceProject);
  const [practice, setPractice] = useState<TaskEditor>();
  const desktopSample =
    !demo && '__omdcCanOpenSample' in window && window.__omdcCanOpenSample === true;
  const [opening, setOpening] = useState(false);
  useLayoutEffect(() => {
    if (!opening) return;
    const timer = setTimeout(() => setOpening(false), 3000);
    return () => clearTimeout(timer);
  }, [opening]);
  return (
    <div className="mg ai-settings aw-welcome">
      <div className="aw-kicker">
        <Rocket size={18} /> 처음 시작하기
      </div>
      <h1>AI 팀과 첫 업무를 시작하세요</h1>
      <p className="aw-sub">
        {demo
          ? '테스트 프로젝트에서 새 업무를 작성하고 예시 보고를 확인하세요.'
          : '프로젝트를 등록하거나, 로그인 없이 예시로 업무 지시부터 최종 보고까지 살펴보세요.'}
      </p>
      <div className="aw-grid">
        <div className="aw-box">
          <div className="aw-kicker">
            <FolderPlus size={17} /> 내 프로젝트
          </div>
          <h2>
            {demo
              ? '테스트 프로젝트 등록'
              : ready
                ? '프로젝트 폴더를 선택하세요'
                : 'ChatGPT로 시작하기'}
          </h2>
          {demo ? (
            <p className="mg-text">
              예시 모드에서는 실제 Codex 연결과 업무 실행을 지원하지 않습니다.
            </p>
          ) : (
            <Connection common={common} dirty={false} />
          )}
          <p className="mg-text">
            {demo
              ? '데모를 시작할 때 표시된 테스트용 폴더를 등록하세요.'
              : '등록할 로컬 폴더를 고르세요. AI에 자료를 보내려면 별도로 허용해야 합니다.'}
          </p>
          <button
            type="button"
            disabled={blocked || !!common.pending}
            onClick={add}
            className={ready ? 'primary' : 'outline'}
          >
            <FolderPlus size={16} />
            프로젝트 등록
          </button>
        </div>
        <div className="aw-box">
          <div className="aw-kicker">
            <Play size={17} /> 예시로 둘러보기
          </div>
          <h2>로그인 없이 시작하기</h2>
          <p className="mg-text">
            주문 오류를 예로 업무 지시를 연습해 보세요. AI를 호출하거나 업무를 등록하지 않으며 창을
            닫으면 연습 내용이 사라집니다.
          </p>
          <button
            type="button"
            className="outline"
            disabled={!!common.pending}
            onClick={() => {
              const form = newDiscussion([sample]);
              setPractice({
                ...form,
                discussion: {
                  ...form.discussion!,
                  input: '취소한 주문이 매출에 포함되는 이유를 알려 주세요.',
                },
              });
            }}
          >
            <Play size={16} /> 업무 지시 연습
          </button>
          {desktopSample ? (
            <div className="aw-sample">
              <h3>예시 프로젝트 둘러보기</h3>
              <p className="mg-text">
                별도 창에서 직원들의 분업과 검토, 최종 보고를 살펴보세요. 예시 데이터는 창을 닫으면
                삭제됩니다.
              </p>
              <button
                type="button"
                className="outline"
                disabled={opening}
                onClick={() => {
                  setOpening(true);
                  window.open('/board?example=demo', '_blank', 'noopener,noreferrer');
                }}
              >
                {opening ? '예시 창 여는 중…' : '예시 프로젝트 열기'} <ChevronRight size={16} />
              </button>
              <small role="status">
                {opening && '이미 열려 있다면 작업 표시줄에서 예시 창을 선택하세요.'}
              </small>
            </div>
          ) : (
            <details>
              <summary>예시 프로젝트로 전체 흐름 보기</summary>
              <p>
                <strong>Windows ZIP</strong>을 푼 폴더에서 터미널을 열고{' '}
                <code>.\omdc.exe --demo</code>를 실행하세요.
              </p>
              <p>
                <strong>직접 빌드했다면</strong> OMDC 소스 폴더에서 <code>npm.cmd run demo</code>를
                실행한 뒤 표시된 주소를 여세요. 마치면 터미널에서 Ctrl+C를 눌러 종료하세요.
              </p>
              <p>‘주문 목록 검색 조건 유지’에서 업무 흐름과 최종 보고를 확인하세요.</p>
            </details>
          )}
        </div>
      </div>
      {practice && (
        <NewTask
          practice
          execution="demo"
          form={practice}
          projects={[sample]}
          edit={setPractice}
          blocked={false}
          busy={false}
          close={() => setPractice(undefined)}
        />
      )}
    </div>
  );
}

export function SourceFiles({
  project,
  files,
  change,
  disabled,
  manual = false,
}: {
  project: Project;
  files: string[];
  change: (files: string[]) => void;
  disabled: boolean;
  manual?: boolean;
}) {
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState('');
  const list = sourcesOf(files);
  // The Windows picker can stay open while another setting is edited or the user leaves.
  const current = useRef<{ list: string[]; change: typeof change } | null>(null);
  useLayoutEffect(() => {
    current.current = disabled ? null : { list, change };
    return () => {
      current.current = null;
    };
  });
  async function pick() {
    if (choosing || disabled) return;
    setChoosing(true);
    setError('');
    try {
      const { path } = await api<{ path: string | null }>(projectPath(project) + '/choose-source', {
        key: crypto.randomUUID(),
        body: {},
        timeoutMs: 115000,
      });
      if (!path || !current.current) return;
      const latest = current.current;
      if (latest.list.some((x) => x.toLowerCase() === path.toLowerCase())) {
        setError('이미 목록에 있는 파일입니다.');
        return;
      }
      latest.change([...latest.list, path]);
    } catch (e) {
      setError(explain(e));
    } finally {
      setChoosing(false);
    }
  }
  return (
    <div className="aw-files">
      <div className="ai-row">
        <strong>항상 공유할 파일 · {list.length} / 8개</strong>
        <button
          type="button"
          disabled={disabled || choosing || list.length >= 8}
          className="outline"
          onClick={() => void pick()}
        >
          <FilePlus2 size={15} />
          {choosing ? '파일 선택 중…' : '파일 선택'}
        </button>
      </div>
      {!manual &&
        list.map((f) => (
          <div className="aw-file" key={f}>
            <FileText size={15} />
            <code>{f}</code>
            <button
              type="button"
              className="icon"
              disabled={choosing}
              aria-label={f + ' 공유 목록에서 제외'}
              onClick={() => {
                change(list.filter((x) => x !== f));
                setError('');
              }}
            >
              <X size={15} />
            </button>
          </div>
        ))}
      <details open={manual || undefined}>
        <summary>상대 경로 직접 입력</summary>
        <label>
          프로젝트 폴더를 기준으로 한 줄에 한 파일
          <textarea
            rows={3}
            disabled={choosing}
            value={files.join('\n')}
            spellCheck={false}
            maxLength={2500}
            placeholder={'README.md\nsrc/orders.ts'}
            onChange={(e) => {
              change(e.target.value.split('\n'));
              setError('');
            }}
          />
        </label>
      </details>
      <small>
        프로젝트 안의 UTF-8 문서와 소스만 합계 48 KiB까지 공유할 수 있습니다. 숨김 파일, 링크, 민감
        자료는 제외하세요.
      </small>
      {!!error && (
        <span className="ai-warn" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
export type StartActions = {
  demo: boolean;
  selectPage: (next: AiPage) => void;
  blocked: boolean;
  add: () => void;
  compose: (p: Project, withoutFiles?: boolean) => void;
  report: (id: string) => void;
};
function Stage({
  number,
  title,
  done,
  children,
  subtitle,
  keepMounted = false,
}: {
  number: number;
  title: string;
  done: boolean;
  children: ReactNode;
  subtitle: string;
  keepMounted?: boolean;
}) {
  const [show, toggle] = useState<boolean>();
  return (
    <div className={'aw-step' + (done ? ' done' : '')}>
      <span className="aw-count">{done ? <Check size={16} /> : number}</span>
      <div>
        <h2>{title}</h2>
        <p className="mg-text">{subtitle}</p>
        {done && (
          <button
            className="link"
            type="button"
            aria-expanded={!!show}
            onClick={() => toggle(!show)}
          >
            {show ? '접기' : keepMounted ? '계정 관리' : '다시 확인'}
          </button>
        )}
        {(keepMounted || !done || show) && (
          <div className="aw-step-body" hidden={done && !show}>
            {children}
          </div>
        )}
      </div>
    </div>
  );
}
export function AiStart({
  project,
  data,
  actions,
  common,
  dirty,
  edit,
  advanced,
  tools,
  fault,
}: {
  project: Project;
  data: AiSettingsData;
  actions: StartActions;
  common: Common;
  dirty: boolean;
  edit: (p: Partial<AiSettingsData['project']>) => void;
  advanced: () => void;
  tools: () => void;
  fault: string;
}) {
  const { demo, blocked, add, compose, report } = actions;
  const done = useQuery({
    queryKey: ['list', 'ai-start', project.id],
    queryFn: ({ signal }) =>
      api<ListResult>(
        '/posts?projectId=' + encodeURIComponent(project.id) + '&status=done&limit=1',
        { signal },
      ),
    enabled: !!project.total,
  });
  const recent = done.data?.items[0];
  const channels = activeBoards(project).length;
  const ready = useCodexReadiness(common.data?.connection, !demo);
  const extended = extendedSkills(data.project);
  const withoutFiles = extended && !hasFiles(data.project);
  const sourceReady =
    (!!project.folder || withoutFiles) && hasSources(data.project) && !fault && !dirty;
  const auto = sourcesOf(data.project.discoveryFolders ?? []);
  const canStart = demo || (!dirty && ready && sourceReady);
  return (
    <div className="aw-start">
      <div className="aw-intro">
        <Rocket size={20} />
        <div>
          <h2>{demo ? '예시로 둘러보기' : '첫 분석 업무 준비'}</h2>
          <p className="mg-text">
            {demo
              ? '테스트 전용입니다. 실제 Codex 연결과 원본 변경 없이 업무를 체험하세요.'
              : '자료를 고르거나, 스킬 추천 설정을 적용해 지시문만으로 시작하세요. 분석은 원본을 바꾸지 않습니다.'}
          </p>
        </div>
      </div>
      {!demo && (
        <>
          <Stage
            number={1}
            keepMounted
            title="Codex 연결"
            done={ready && !common.pending && !common.error}
            subtitle={
              ready
                ? accountName(common.data?.connection) + ' · ChatGPT 연결 확인 완료'
                : '이 앱에서 사용할 ChatGPT 계정과 모델을 확인합니다.'
            }
          >
            <Connection common={common} dirty={dirty} />
          </Stage>
          <ProjectSkillAutomation
            data={data}
            projectId={project.id}
            dirty={dirty}
            edit={edit}
            openTools={tools}
          />
          <Stage
            number={2}
            title="업무 자료와 전송 허용"
            done={sourceReady}
            subtitle={
              project.name +
              ' · ' +
              (sourceReady
                ? withoutFiles
                  ? '프로젝트 파일 없이 분석할 수 있습니다.'
                  : '저장된 공유 범위가 있습니다.'
                : extended
                  ? '분석·조사·문서 작성은 파일 없이도 가능합니다. 개발에는 프로젝트 파일이 필요합니다.'
                  : '필요한 문서를 고르거나 위에서 추천 설정을 적용하세요.')
            }
          >
            {!project.folder && !extended && !data.project.enabled ? (
              <button type="button" className="outline" onClick={add}>
                로컬 프로젝트 등록
              </button>
            ) : (
              <>
                {project.folder && (
                  <SourceFiles
                    project={project}
                    files={data.project.sources}
                    change={(sources) => edit({ sources })}
                    disabled={false}
                  />
                )}
                {!!auto.length && (
                  <div className="ai-note">
                    자동 탐색도 켜져 있습니다. {auto.join(' · ')}{' '}
                    <button type="button" className="link" onClick={advanced}>
                      탐색 범위 변경
                    </button>
                  </div>
                )}
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={data.project.enabled}
                    aria-describedby="aw-start-disclosure"
                    onChange={(e) => edit({ enabled: e.target.checked })}
                  />
                  이 프로젝트에서 확인한 자료를 Codex에 전송하도록 허용
                </label>
                <small id="aw-start-disclosure">
                  업무를 실행할 때 지시, 선택한 자료와 첨부 장면, 적용할 지침과 허용한 도구의 조회
                  결과가 OpenAI에 전송됩니다.
                  {data.project.skillAutomation?.media &&
                    extended &&
                    ' 장면은 주 담당자·장면 분석 직원·QA에게만 보냅니다.'}
                  {data.project.skillAutomation?.web &&
                    extended &&
                    ' 조사에 필요하면 제목과 지시에서 만든 공개 검색어를 외부 검색 서비스에 보낼 수 있습니다.'}{' '}
                  비밀번호와 개인 정보는 제외하세요.
                </small>
                {fault && (
                  <span role="alert" className="ai-warn">
                    {fault}
                  </span>
                )}
              </>
            )}
          </Stage>
        </>
      )}
      <Stage
        number={demo ? 1 : 3}
        title={project.total ? '분석 업무 지시' : '첫 업무 지시'}
        done={false}
        subtitle="예시 제목과 지시를 열어 수정한 뒤, 전송할 자료를 검토하고 직접 실행하세요."
      >
        <div className="aw-example">
          {withoutFiles
            ? instructionExample
            : '선택한 문서를 읽고 프로젝트의 목적과 처음 실행하는 방법을 요약해 주세요.'}
        </div>
        <button
          disabled={blocked || !canStart || dirty || !channels}
          type="button"
          className="primary"
          onClick={() => compose(project, withoutFiles)}
        >
          분석 지시 작성
          <ChevronRight size={16} />
        </button>
        {!channels ? (
          <small>프로젝트의 도메인에서 사용할 채널을 먼저 추가하거나 복원하세요.</small>
        ) : (
          !canStart && (
            <small>
              {dirty
                ? '변경 사항을 먼저 저장하세요.'
                : !ready
                  ? 'Codex를 연결한 뒤 작성할 수 있습니다.'
                  : extended
                    ? '위에서 자료 전송을 허용하고 설정을 저장하세요.'
                    : '자료 선택과 전송 허용을 완료하세요.'}
            </small>
          )
        )}
      </Stage>
      <div className="aw-step">
        <span className="aw-count">{demo ? 2 : 4}</span>
        <div>
          <h2>보고 확인</h2>
          {done.isError ? (
            <p role="alert" className="mg-text">
              보고를 불러오지 못했습니다.{' '}
              <button type="button" className="link" onClick={() => void done.refetch()}>
                다시 확인
              </button>
            </p>
          ) : recent ? (
            <>
              <button type="button" className="link" onClick={() => report(recent.id)}>
                {stateLabel(recent)} · {recent.title}
                <ChevronRight size={15} />
              </button>
              {reviewState(recent) === 'pendingReview' && (
                <p className="mg-text">
                  최종 보고를 검토한 뒤 직접 업무를 완료하거나 보완을 요청하세요.
                </p>
              )}
            </>
          ) : done.isFetching ? (
            <p role="status" className="mg-text">
              최근 보고를 확인하고 있습니다.
            </p>
          ) : (
            <p className="mg-text">
              ‘대화’에서 진행 상황을 확인하세요. 최종 보고를 검토한 뒤 대표가 직접 업무를
              완료합니다.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
