import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { instructionOnly, type AiSettingsData } from '../../../packages/contracts/ai.ts';
import type { FolderInfo, LiveChoice, Mode, Project } from '../../../packages/contracts/index.ts';
import { api } from './api';
import {
  executionLabel,
  teamChoice,
  unavailableReason,
  type DraftFiles,
  type Execution,
} from './execution';
import { useSourcePreview } from './useSourcePreview';
import './aiSettings.css';
import { dailyStatus } from './dailyStatus';

export function useAiChoice(
  execution: Execution,
  project: Project | undefined,
  mode: Mode,
  title: string,
  instruction: string,
  files: DraftFiles,
  boardId?: string,
) {
  const canCheck = execution === 'codex' && !!project && (mode === 'analysis' || !!project.folder);
  const query = useQuery({
    queryKey: ['ai', project?.id],
    queryFn: ({ signal }) =>
      api<AiSettingsData>('/projects/' + encodeURIComponent(project!.id) + '/ai', { signal }),
    enabled: canCheck,
    staleTime: 0,
  });
  const data = canCheck ? query.data : undefined;
  const lookups =
    data?.inventory?.items.flatMap(
      (item) =>
        item.verified?.tools.flatMap((tool) => {
          const id = item.id + '#' + tool.name;
          const staff = project?.members.filter(
            (member) =>
              member.active &&
              [data.system, data.project, data.members[member.role]].every(
                (policy) => policy?.allow.includes(item.id) && policy.allow.includes(id),
              ),
          );
          return staff?.length
            ? [
                {
                  id,
                  server: item.name,
                  tool: tool.name,
                  staff: staff.map((m) => m.name).join(', '),
                },
              ]
            : [];
        }) ?? [],
    ) ?? [];
  const development = mode === 'development';
  // The project record stores Git metadata from registration, not the current checkout.
  const path = project?.folder?.path;
  const checkGit = canCheck && development;
  const git = useQuery({
    queryKey: ['development-folder', project?.id, path],
    queryFn: ({ signal }) =>
      api<FolderInfo>('/folders/inspect', { signal, key: crypto.randomUUID(), body: { path } }),
    enabled: checkGit,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const currentFolder = git.isSuccess && git.fetchStatus === 'idle' ? git.data : undefined;
  const team = teamChoice(data?.project.turnBudget);
  const [scope, setScope] = useState<{
    projectId: string;
    version: number;
    projectVersion?: number;
  }>();
  const daily = data?.project.dailyTeamCalls
    ? dailyStatus(data.teamUsage, data.project.dailyTeamCalls, team.turns)
    : undefined;
  const reason =
    canCheck && query.isError
      ? 'AI 작업 환경을 확인할 수 없습니다.'
      : checkGit && git.isError
        ? 'Git 작업 폴더를 확인할 수 없습니다.'
        : daily?.blocked
          ? '일일 팀 호출 한도를 확인한 뒤 다시 시도하세요.'
          : unavailableReason(execution, project, mode, data, currentFolder);
  const projectId = project?.id;
  const projectVersion = project?.version;
  const domainId = project?.boards.find((board) => board.id === boardId)?.domainId;
  const domain = project?.domains?.find((d) => d.id === domainId && d.share && !d.archived);
  const version = data?.version;
  // A background refresh may change which files will leave the machine.
  useEffect(() => {
    if (projectId && version !== undefined && !reason && !query.isFetching)
      setScope((previous) =>
        previous?.projectId === projectId ? previous : { projectId, version, projectVersion },
      );
  }, [projectId, projectVersion, version, reason, query.isFetching]);
  const stale =
    scope &&
    scope.projectId === projectId &&
    (scope.version !== version || scope.projectVersion !== projectVersion);
  const preview = useSourcePreview(
    projectId,
    data,
    title,
    instruction,
    !reason && !stale && !query.isFetching,
    files,
    boardId,
    projectVersion,
  );
  const live: LiveChoice | undefined =
    data &&
    !reason &&
    !preview.blocked &&
    !query.isFetching &&
    scope?.projectId === projectId &&
    !stale
      ? {
          version: data.version,
          projectVersion,
          ...team,
          ...(preview.stamp && { sourceStamp: preview.stamp }),
          ...(preview.excluded?.length && { excluded: preview.excluded }),
        }
      : undefined;
  const demo = execution === 'demo';
  return {
    live,
    dailyWarning: daily?.warning ? daily.text : undefined,
    sharedFiles: data && instructionOnly(data.project) ? 0 : preview.count,
    externalTools: lookups.length,
    mediaVersion:
      data?.project.enabled && data.project.autoSkills && data.project.skillAutomation?.media
        ? data.version
        : undefined,
    invalid: !demo && !live,
    action: demo ? '모의 실행 시작' : development ? 'Codex 개발 시작' : 'Codex 분석 시작',
    control: demo ? (
      <div className="ai-choice">
        <strong>테스트 전용 모의 실행</strong> AI 호출과 원본 변경 없이 예시 결과를 생성합니다.
      </div>
    ) : (
      <div className="ai-choice">
        <strong>{executionLabel(true, mode)}</strong>
        {daily && (
          <div role={daily.warning ? 'alert' : 'status'}>
            {daily.text} · 한국 시간 0시 초기화{' '}
            <button
              disabled={query.isFetching}
              type="button"
              className="link"
              onClick={() => void query.refetch()}
            >
              사용량 새로고침
            </button>
          </div>
        )}
        {reason ? (
          <div role="status">{reason}</div>
        ) : (
          data && (
            <>
              <div>
                기술이사가 업무를 나눠 맡기고 QA가 결과를 검토합니다.{' '}
                <strong>Codex 최대 {team.turns}회</strong> 안에서 필요한 만큼만 호출합니다.
              </div>
              <div>
                {development
                  ? '현재 커밋의 격리 사본에서 작업합니다. 선택 파일은 커밋된 상태여야 하며, 다른 미커밋 변경은 제외합니다. 원본 반영은 작업 폴더를 정리한 뒤 대표가 승인합니다.'
                  : instructionOnly(data.project)
                    ? '프로젝트 파일을 읽지 않고 지시 내용과 직접 첨부한 자료를 중심으로 분석합니다.'
                    : '선택한 자료를 읽고 분석합니다. 원본 파일은 변경하지 않습니다.'}
              </div>
              {development && data.project.localChecks === true && (
                <div>
                  <strong>Vitest·TypeScript 자동 검사 켜짐</strong> · 별도 사본에서 프로젝트 테스트
                  코드와 설치된 패키지를 실행합니다. 두 검사를 모두 통과해야 커밋합니다.
                </div>
              )}
              {development && data.project.browserChecks && (
                <div>
                  <strong>브라우저 QA 켜짐</strong> · 선택한 정적 화면을 임시 프로필과 가상 데이터로
                  검사하고, 내용을 가린 레이아웃을 이 PC에 보관합니다.
                </div>
              )}
              {development && data.project.languageChecks && (
                <div>
                  <strong>언어별 테스트 켜짐</strong> · Python·Rust 변경 시 격리 사본에서 프로젝트
                  테스트 및 빌드 코드를 실행합니다.
                </div>
              )}
              {development && data.project.fileOperations && (
                <div>
                  <strong>파일 이동·삭제 허용</strong> · 탐색 범위 안에서 하위 폴더와
                  소스·스키마·마이그레이션 파일을 추가할 수 있습니다. 원본은 승인 후 바뀝니다.
                </div>
              )}
              {development && data.project.createFiles && !data.project.fileOperations && (
                <div>
                  탐색 범위 안에서 선택한 파일 옆에 새 JS·TS 파일을 최대 4개 추가할 수 있습니다.
                  삭제와 덮어쓰기는 허용하지 않습니다.
                </div>
              )}
              <div className="ai-files">
                지시 내용, 적용할 지침과 스킬, 아래 자료를 OpenAI에 전송합니다. 계정 사용량이 발생할
                수 있습니다.
                {domain && (
                  <div>
                    ‘{domain.name}’ 도메인 지침과 관련 지식 최대 3건을 포함합니다. 기술이사에게는 AI
                    직원용으로 공유한 기억도 최대 3건 보낼 수 있습니다.
                  </div>
                )}
                <div>
                  {!!lookups.length && (
                    <details>
                      <summary>외부 조회 가능 · MCP 도구 {lookups.length}개</summary>
                      해당 직원 배정 시 지정한 조회값을 외부 서버에 보내고 결과를 Codex에
                      전달합니다.
                      {lookups.map(({ id, server, tool, staff }) => (
                        <div key={id}>
                          {server} · {tool} · {staff}
                        </div>
                      ))}
                    </details>
                  )}
                  {preview.control}
                  {data.project.useGuides &&
                    !instructionOnly(data.project) &&
                    ' · 프로젝트 지침 파일 포함'}
                  {data.project.autoSkills &&
                    (data.project.skillAutomation ? (
                      <>
                        <div>업무와 직무에 따라 직원당 최대 2개 자동 선택 · 항상 사용은 별도</div>
                        {data.project.skillAutomation.web &&
                          data.project.skillAutomation.extraCalls > 0 && (
                            <div>
                              웹 조사 시 공개 검색어가 외부로 전송됩니다. 주제를 지정하려면 지시에
                              ‘공개 검색어: 주제’를 한 줄로 적으세요. 검색을 원하지 않으면 ‘웹 검색
                              금지’를 적으세요.
                            </div>
                          )}
                        {data.project.skillAutomation.documents && (
                          <div>요청한 문서는 QA 통과 후 이 PC의 exports 폴더에 저장합니다.</div>
                        )}
                      </>
                    ) : (
                      ' · 항상 사용할 스킬 외에 직원당 최대 2개 선택. 제한적 사용은 직원별 지정이 필요합니다.'
                    ))}
                </div>
              </div>
              {query.isFetching ? (
                <div role="status">최신 설정을 확인하고 있습니다.</div>
              ) : (
                stale &&
                projectId && (
                  <div role="alert">
                    AI 설정이 변경되었습니다. 전송 범위를 다시 확인하세요.{' '}
                    <button
                      type="button"
                      className="link"
                      onClick={() => setScope({ projectId, version: data.version, projectVersion })}
                    >
                      변경된 설정 확인
                    </button>
                  </div>
                )
              )}
            </>
          )
        )}
        {checkGit && git.fetchStatus === 'idle' && !query.isError && (
          <div>
            {!reason && (
              <>
                현재 브랜치 <code>{currentFolder?.branch}</code> ·{' '}
              </>
            )}
            <button type="button" className="link" onClick={() => void git.refetch()}>
              Git 상태 다시 확인
            </button>
          </div>
        )}
        {canCheck && query.isError && (
          <button type="button" className="link" onClick={() => void query.refetch()}>
            다시 확인
          </button>
        )}
      </div>
    ),
  };
}
