import { lazy, Suspense, useState, useEffect, useRef, type ReactNode } from 'react';
import {
  LockKeyhole,
  RefreshCw,
  Boxes,
  ChevronRight,
  ExternalLink,
  FolderSearch,
  Monitor,
  Rocket,
  Settings2,
  Users,
} from 'lucide-react';
import type { AiMember, AiSettingsData, CatalogItem } from '../../../packages/contracts/ai.ts';
import {
  defaultTurnBudget,
  maxTurnBudget,
  type Project,
  type Role,
} from '../../../packages/contracts/index.ts';
import { projectPath } from './ManagementForms';
import { ProjectTools } from './AiChecks';
import { useAiSettings, WorkRules } from './useAiSettings';
import { AiModelSettings } from './AiModelSettings';
import { Avatar } from './Avatar';
import { ToolAddDialog } from './ToolAddDialog';
import { TaskToolApply } from './TaskToolApply';
import { AiStart, SourceFiles, useCommonAi, type StartActions } from './AiStart';
import { ProjectSkillAutomation } from './ProjectSkillAutomation';
import { extendedSkills } from './skillOffer';
import {
  sourcesOf,
  connectionReady,
  staffSummary,
  type AiPage,
  type AiDrafts,
} from './aiWorkspace';
import type { GlobalPage } from './GlobalSettings';
import './aiSettings.css';
import { DailyTeamLimit, dailyProblem } from './DailyTeamLimit';
import './aiWorkspace.css';

const GlobalSettings = lazy(() => import('./GlobalSettings'));
const AiCatalog = lazy(() =>
  import('./AiCatalog').then(({ AiCatalog }) => ({ default: AiCatalog })),
);

const scopes = { project: '이 프로젝트', member: '직원별' };
type Scope = keyof typeof scopes;

function sourceProblem(policy: AiSettingsData['project']) {
  const limitError = dailyProblem(policy.dailyTeamCalls);
  if (limitError) return limitError;
  const files = sourcesOf(policy.sources);
  const folders = sourcesOf(policy.discoveryFolders ?? []);
  if (folders.length > 8) return '자동 탐색할 폴더는 8개까지 지정할 수 있습니다.';
  if (folders.includes('.') && folders.length > 1)
    return '프로젝트 전체를 탐색하려면 점 하나만 입력하세요.';
  if (files.length > 8) return '자료는 파일 8개까지 지정할 수 있습니다.';
  if (
    files.some(
      (file) =>
        file.length > 300 ||
        /[:*?"<>|\x00-\x1f]/.test(file) ||
        file.split('/').some((s) => !s || s.startsWith('.')),
    )
  ) {
    return '숨김 파일을 제외한 일반 파일을 상대 경로로 입력하세요. 경로는 300자 이내여야 합니다.';
  }
  if (policy.enabled && !files.length && !folders.length && !extendedSkills(policy))
    return '공유할 파일이나 탐색 폴더를 지정하세요. 파일 없이 분석하려면 도구 및 스킬에서 확장 자동 선택을 켜거나, 자료 전송 허용을 해제하세요.';
  return '';
}

function SharedSources({
  data: { project, inventory, connection, teamUsage },
  projectInfo,
  demo,
  change,
}: {
  data: AiSettingsData;
  projectInfo: Project;
  demo: boolean;
  change: (patch: Partial<AiSettingsData['project']>) => void;
}) {
  const hasFolder = !!projectInfo.folder;
  const extended = extendedSkills(project);
  const fault = sourceProblem(project);
  return (
    <section>
      <h2>
        <LockKeyhole size={17} /> Codex 공유 범위
      </h2>
      {!hasFolder && (
        <p className="ai-note">
          {extended
            ? '폴더 없이 업무 지시와 첨부한 자료로 분석할 수 있습니다.'
            : '파일 없이 분석하려면 도구 및 스킬에서 확장 자동 선택을 켜세요.'}{' '}
          개발 업무에는 프로젝트 폴더가 필요합니다.
        </p>
      )}
      <p className="mg-text" id="ai-disclosure">
        실제 업무를 시작하면 지시, 첨부한 장면과 아래 파일의 내용, 적용한 지침과 스킬이 OpenAI에
        전송됩니다. AI 맥락 공유를 켠 도메인에서는 지침과 관련 지식 최대 3건도 함께 보냅니다.
        기술이사에게는 AI 직원용으로 공유한 기억도 최대 3건 보낼 수 있습니다.
        {extended &&
          project.skillAutomation?.media &&
          ' 첨부 장면은 주 담당자·장면 분석 직원·QA에게만 보냅니다.'}
        {extended &&
          project.skillAutomation?.web &&
          ' 조사에 필요하면 제목과 지시에서 만든 공개 검색어를 외부 검색 서비스에 보낼 수 있습니다.'}{' '}
        비밀 키나 개인정보가 포함된 자료는 제외하세요. 허용한 외부 MCP 서버에는 지정한 조회값을
        보내며 결과는 해당 직원의 Codex에 전달됩니다. 개발은 격리된 Git 사본에서 진행합니다.
        원본에는 대표 승인 후 반영합니다.
      </p>
      <fieldset>
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.directorEnabled === true}
            disabled={demo}
            aria-describedby="ai-director-info"
            onChange={(e) => change({ directorEnabled: e.target.checked })}
          />
          이 프로젝트에서 AI 기술이사와 대화
        </label>
        <p className="mg-text" id="ai-director-info">
          메시지를 보내면 프로젝트 이름, 업무 지시와 규칙, 관련 대화·보고, 변경 파일명과 검사·CI
          결과 요약을 OpenAI에 보냅니다. 공유한 도메인의 지침과 관련 지식도 포함됩니다. 이 PC에만
          남긴 댓글은 직접 선택할 때만 전송합니다. 대화로 프로젝트 파일을 읽거나 새 작업을 시작하지
          않습니다.
        </p>
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.enabled}
            disabled={!hasFolder && !extended && !project.enabled}
            aria-describedby="ai-disclosure"
            onChange={(e) => change({ enabled: e.target.checked })}
          />
          이 프로젝트에서 확인한 자료를 Codex에 전송하도록 허용
        </label>
        {project.enabled && !connection?.ready && (
          <p className="ai-warn">
            실제 업무를 시작하려면 사이드바 하단의 전역 설정 → AI 연동에서 Codex 연결을 먼저
            확인하세요.
          </p>
        )}
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.localChecks === true}
            disabled={!hasFolder}
            aria-describedby="ai-local-checks"
            onChange={(e) => change({ localChecks: e.target.checked })}
          />
          개발 시 Vitest와 TypeScript 자동 검사 허용 (Windows)
        </label>
        <p className="mg-text" id="ai-local-checks">
          <strong>신뢰하는 프로젝트에서만 켜세요.</strong> 검사용 사본에서 프로젝트의 테스트 코드와
          설치된 패키지를 실행합니다. 선택한 테스트가 없으면 변경 파일과 관련된 테스트를 찾습니다.
          타입 검사는 tsconfig.app.json을 우선 사용하고 없으면 tsconfig.json을 사용합니다. 검사에
          실패하거나 실행하지 못하면 커밋하지 않습니다.
        </p>
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.languageChecks === true}
            disabled={!hasFolder}
            aria-describedby="ai-language-checks"
            onChange={(e) => change({ languageChecks: e.target.checked })}
          />
          개발 시 Python·Rust 언어별 테스트 허용 (Windows)
        </label>
        <p id="ai-language-checks" className="mg-text">
          신뢰하는 프로젝트의 테스트와 빌드 코드를 격리 사본에서 실행합니다. 변경한 패키지에 맞춰
          pytest 또는 Cargo test를 사용합니다. 도구가 없거나 검증할 수 없으면 커밋을 멈춥니다.
        </p>
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.browserChecks === true}
            disabled={!hasFolder}
            aria-describedby="browser-qa-info"
            onChange={(e) => change({ browserChecks: e.target.checked })}
          />
          격리된 브라우저에서 화면 검사 (Windows)
        </label>
        {project.browserChecks && (
          <p className="mg-text" id="browser-qa-info">
            신뢰하는 테스트 화면만 허용하세요. 루트 HTML과 필요한 JS·CSS를 아래에서 지정합니다. 임시
            프로필과 가상 API로 모바일·데스크톱 화면을 검사합니다. 저장소 루트의 omdc.qa.json에 조작
            순서를 정할 수 있습니다. 내용을 가린 화면 기록은 이 PC의 업무에 남습니다.
          </p>
        )}
        <label>
          업무 한 건당 Codex 호출 한도
          <select
            value={project.turnBudget ?? defaultTurnBudget}
            aria-describedby="ai-budget-info"
            onChange={(event) => change({ turnBudget: Number(event.target.value) })}
          >
            {Array.from({ length: maxTurnBudget - 2 }, (_, i) => i + 3).map((limit) => (
              <option key={limit} value={limit}>
                최대 {limit}회{limit === defaultTurnBudget ? ' (기본값)' : ''}
              </option>
            ))}
          </select>
          <small id="ai-budget-info">
            새 업무와 추가 지시마다 기술이사 배정, 담당자 작업, QA 검토에 최소 3회가 필요합니다.
            한도 안에서 필요할 때만 질문하거나 보완합니다. 독립된 일은 동시에, 앞선 결과가 필요한
            일은 순서대로 진행합니다.
          </small>
        </label>
        <DailyTeamLimit
          value={project.dailyTeamCalls}
          usage={teamUsage}
          change={(dailyTeamCalls) => change({ dailyTeamCalls })}
        />
      </fieldset>
      <fieldset disabled={!hasFolder}>
        <label>
          업무에 맞춰 파일을 찾을 폴더 · 선택
          <textarea
            rows={2}
            value={(project.discoveryFolders ?? []).join('\n')}
            spellCheck={false}
            aria-describedby="ai-discover-info"
            maxLength={2500}
            placeholder={'src\ntests'}
            onChange={(e) => change({ discoveryFolders: e.target.value.split('\n') })}
          />
          <small id="ai-discover-info">
            Git이 추적하는 파일에서 업무와 관련된 코드와 테스트를 찾습니다. 폴더를 한 줄에 하나씩
            입력하세요. 프로젝트 전체는 점 하나(.)로 지정합니다. 비워 두면 아래 파일만 공유합니다.
            자동 탐색 시 고정 파일 포함 최대 24개, 합계 96 KiB를 업무 시작 전에 확인할 수 있습니다.
          </small>
        </label>
        {!!sourcesOf(project.discoveryFolders ?? []).length && (
          <label className="ai-check">
            <input
              type="checkbox"
              checked={!!project.createFiles}
              onChange={(e) =>
                change({
                  createFiles: e.target.checked,
                  ...(!e.target.checked && { fileOperations: false }),
                })
              }
            />
            개발 시 탐색 범위 안에서 선택한 파일과 같은 폴더에 JS·TS 소스와 테스트 추가 허용 (최대
            4개)
          </label>
        )}
        {!!sourcesOf(project.discoveryFolders ?? []).length && project.createFiles && (
          <label className="ai-check">
            <input
              type="checkbox"
              checked={project.fileOperations === true}
              onChange={(e) => change({ fileOperations: e.target.checked })}
            />
            탐색 폴더 내 파일 이동·삭제 및 하위 폴더와 스키마·마이그레이션 파일 추가 허용
          </label>
        )}
        <SourceFiles
          project={projectInfo}
          files={project.sources}
          change={(sources) => change({ sources })}
          disabled={demo || !hasFolder}
          manual
        />
        {fault && (
          <p className="ai-warn" role="alert">
            {fault}
          </p>
        )}
        <label className="ai-check">
          <input
            type="checkbox"
            checked={project.useGuides}
            onChange={(e) => change({ useGuides: e.target.checked })}
          />
          프로젝트 지침 파일을 Codex에 함께 전달
        </label>
        <p className="mg-text">
          프로젝트 최상위 폴더에서 AGENTS.override.md를 우선 읽고, 없거나 비어 있으면 AGENTS.md를
          읽습니다.
          <br />
          {inventory && !inventory.providers
            ? '최근 검색 결과 · ' + (inventory.guides.join(' · ') || '찾은 지침 파일 없음')
            : '아래에서 프로젝트 폴더를 검색하면 발견한 지침 파일을 확인할 수 있습니다.'}
        </p>
      </fieldset>
    </section>
  );
}

const pages = [
  { id: 'start', label: '처음 시작하기', icon: Rocket },
  { id: 'team', label: 'AI 직원', icon: Users },
  { id: 'tools', label: '도구 및 스킬', icon: Boxes },
  { id: 'advanced', label: '고급 설정', icon: Settings2 },
] as const;

function Staff({
  data,
  project,
  role,
  select,
  tools,
  children,
}: {
  data: AiSettingsData;
  project: Project;
  role: Role;
  select: (r: Role) => void;
  tools: (r: Role) => void;
  children: ReactNode;
}) {
  const member = project.members.find((m) => m.role === role);
  const summary = staffSummary(data, role);
  return (
    <div className="aw-team">
      <div className="aw-roster">
        <div className="aw-heading">
          <h2>
            소속 직원 <span>{project.members.length}</span>
          </h2>
          <small>직원을 선택해 모델과 도구를 확인하세요.</small>
        </div>
        <div className="aw-people" role="group" aria-label="직원 선택">
          {project.members.map((m) => {
            const stats = staffSummary(data, m.role);
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={role === m.role}
                onClick={() => select(m.role)}
              >
                <Avatar size={34} name={m.name} role={m.role} />
                <span>
                  <b>{m.name}</b>
                  <small>
                    {m.position}
                    {m.active ? '' : ' · 비활성'}
                  </small>
                </span>
                <span className="aw-stats">
                  <b>{stats.model}</b>
                  <small>
                    스킬 {stats.skills.length} · 도구 {stats.tools.length}
                  </small>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {member && (
        <div className="aw-card">
          <div className="aw-person">
            <Avatar size={42} name={member.name} role={member.role} />
            <div>
              <strong>{member.name}</strong>
              <p className="mg-text">
                {member.position}
                {member.active ? '' : ' · 비활성'}
              </p>
            </div>
            <button className="outline" type="button" onClick={() => tools(role)}>
              <Boxes size={15} />
              도구 관리
            </button>
          </div>
          <p>{member.responsibility || member.specialty || '담당 업무가 지정되지 않았습니다.'}</p>
          <dl className="aw-scope">
            <dt>스킬 후보</dt>
            <dd>
              {summary.skills.length > 8 ? (
                <details>
                  <summary>후보 {summary.skills.length}개 보기</summary>
                  {summary.skills.join(' · ')}
                </details>
              ) : (
                summary.skills.join(' · ') || '지정한 스킬 없음'
              )}
            </dd>
            <dt>허용 도구</dt>
            <dd>{summary.tools.join(' · ') || '지정한 도구 없음'}</dd>
          </dl>
          <p className="mg-text">
            스킬과 외부 도구가 없어도 기본 업무를 맡을 수 있습니다. 실제 전달 내용은 업무 흐름에서
            확인하세요.
          </p>
          {member.skills.length > 0 && (
            <details>
              <summary>조직도에 적힌 참고 스킬</summary>
              {member.skills.join(' · ')}
              <p className="mg-text">조직도에서 적은 이름은 자동으로 적용되지 않습니다.</p>
            </details>
          )}
          {children}
        </div>
      )}
    </div>
  );
}
export default function AiSettings({
  active,
  project,
  initialRole,
  initialPage,
  actions,
  drafts,
}: {
  active: boolean;
  project: Project;
  initialRole?: Role;
  initialPage?: AiPage;
  actions: StartActions;
  drafts: AiDrafts;
}) {
  const { data, loading, busy, stale, dirty, run, edit, reload, footer, feedback } =
    useAiSettings<AiSettingsData>(
      projectPath(project) + '/ai',
      project.id,
      active,
      project.archived,
      ({ version, project: { defaultParallel: _legacy, ...local }, members }) => ({
        version,
        project: {
          ...local,
          turnBudget: local.turnBudget ?? defaultTurnBudget,
          sources: sourcesOf(local.sources),
          discoveryFolders: sourcesOf(local.discoveryFolders ?? []),
          fileOperations:
            !!local.fileOperations &&
            !!local.createFiles &&
            !!sourcesOf(local.discoveryFolders ?? []).length,
          createFiles: !!local.createFiles && !!sourcesOf(local.discoveryFolders ?? []).length,
        },
        members,
      }),
      drafts,
    );
  const incoming = initialRole ? 'team' : initialPage;
  const [page, setPage] = useState<AiPage>(incoming ?? 'start');
  const [role, setRole] = useState<Role>(initialRole ?? 'lead');
  const [scope, setScope] = useState<Scope>('project');
  const [global, setGlobal] = useState<GlobalPage>();
  const [adding, setAdding] = useState<{ kind: CatalogItem['kind']; sample?: string }>();
  const [applying, setApplying] = useState<{ item: CatalogItem; tool?: string; role?: Role }>();
  const [notice, notify] = useState('');
  const [addition, setAddition] = useState<{
    kind: CatalogItem['kind'];
    version: number;
    known: Set<string>;
  }>();
  const [visitedTools, setVisited] = useState(incoming === 'tools');
  const common = useCommonAi(active && (page === 'start' || page === 'tools'));
  useEffect(() => {
    if (incoming) {
      setPage(incoming);
      if (incoming === 'tools') setVisited(true);
      const scroller = heading.current?.closest('.desk-management');
      if (scroller) scroller.scrollTop = 0;
    }
    if (initialRole) setRole(initialRole);
  }, [incoming, initialRole]);
  const heading = useRef<HTMLDivElement>(null);
  function pickPage(next: AiPage) {
    setPage(next);
    actions.selectPage(next);
    if (next === 'tools') setVisited(true);
    const scroller = heading.current?.closest('.desk-management');
    if (scroller) scroller.scrollTop = 0;
  }
  if (!active) return null;
  if (!data) return loading;
  const member = data.members[role] ?? { model: '', effort: '', allow: [], required: [] };
  const setMember = (patch: Partial<AiMember>) =>
    edit({ ...data, members: { ...data.members, [role]: { ...member, ...patch } } });
  const patchProject = (patch: Partial<AiSettingsData['project']>) =>
    edit({ ...data, project: { ...data.project, ...patch } });
  const tools = (target?: Role) => {
    if (target) setRole(target);
    setScope(target ? 'member' : 'project');
    pickPage('tools');
  };
  const fault = sourceProblem(data.project);
  const locked = dirty || busy || stale || !!common.pending || project.archived;
  const openGlobal = (kind: GlobalPage) => {
    if (!locked) setGlobal(kind);
  };
  const overlay = adding || applying || global;
  // Project permissions are refreshed separately from the global add request.
  // Only highlight a unique addition in the new inventory. This never grants access.
  const additions =
    addition && data.version === addition.version + 1
      ? data.inventory?.items.filter(
          (item) => item.managed && item.kind === addition.kind && !addition.known.has(item.id),
        )
      : undefined;
  const selected = project.members.find((m) => m.role === role);
  return (
    <div className="ai-settings aw-workspace" ref={heading}>
      <div className="aw-bar">
        <div className="aw-pages" role="group" aria-label="AI 작업 환경 메뉴">
          {pages.map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} aria-pressed={page === id} onClick={() => pickPage(id)}>
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="plain"
          disabled={busy || !!common.pending}
          onClick={() => void reload()}
        >
          <RefreshCw size={14} />
          다시 불러오기
        </button>
      </div>
      {project.archived && (
        <p className="ai-note">보관된 프로젝트입니다. 복원한 후 설정을 변경하세요.</p>
      )}
      {page === 'team' && !actions.demo && connectionReady(data.connection) && (
        <div className="aw-connect">
          <span>
            {extendedSkills(data.project)
              ? '확장 자동 선택 · 업무와 직무에 맞춰 직원별로 스킬을 고릅니다.'
              : '추천 설정을 적용하면 직원이 업무에 맞춰 스킬을 고르고 필요한 도구를 사용합니다.'}
          </span>
          <button type="button" className="link" onClick={() => pickPage('start')}>
            직원 스킬 자동 활용
            <ChevronRight size={14} />
          </button>
        </div>
      )}
      {page !== 'start' && !actions.demo && !connectionReady(data.connection) && (
        <div className="aw-connect">
          <span>첫 업무를 보내려면 Codex 연결을 확인하세요.</span>
          <button type="button" className="link" onClick={() => pickPage('start')}>
            처음 시작하기
            <ChevronRight size={14} />
          </button>
        </div>
      )}
      <div
        role="region"
        aria-label={project.name + ' · ' + pages.find((p) => p.id === page)?.label}
        aria-busy={busy}
      >
        <fieldset disabled={busy || stale || project.archived || !!common.pending}>
          {page === 'start' && (
            <AiStart
              actions={actions}
              data={data}
              common={common}
              dirty={dirty}
              edit={patchProject}
              project={project}
              advanced={() => pickPage('advanced')}
              tools={() => tools()}
              fault={fault}
            />
          )}
          {page === 'team' && (
            <Staff project={project} data={data} role={role} select={setRole} tools={tools}>
              <AiModelSettings
                models={data.connection?.models ?? []}
                inherited={[data.project, data.system]}
                value={member}
                change={setMember}
              />
            </Staff>
          )}
          {(visitedTools || page === 'tools') && (
            <div hidden={page !== 'tools'}>
              <div className="aw-controls">
                <div className="ai-types" role="group" aria-label="적용 범위">
                  <button
                    type="button"
                    disabled={locked}
                    aria-haspopup="dialog"
                    onClick={() => openGlobal('skill')}
                  >
                    모든 프로젝트
                    <ExternalLink size={13} />
                  </button>
                  {(Object.keys(scopes) as Scope[]).map((v) => (
                    <button
                      type="button"
                      key={v}
                      aria-pressed={scope === v}
                      onClick={() => setScope(v)}
                    >
                      {scopes[v]}
                    </button>
                  ))}
                </div>
                {scope === 'member' && (
                  <select
                    aria-label="담당 직원"
                    value={role}
                    onChange={(e) => setRole(e.target.value as Role)}
                  >
                    {project.members.map((m) => (
                      <option key={m.id} value={m.role}>
                        {m.name} · {m.position}
                        {!m.active && ' (비활성)'}
                      </option>
                    ))}
                  </select>
                )}
                <span className="aw-location">
                  {project.name} / {scope === 'project' ? '전체 직원' : selected?.name}
                </span>
              </div>
              <div className="aw-scans">
                <button
                  type="button"
                  className="outline"
                  onClick={() => void common.run('discover')}
                  disabled={locked || common.busy || actions.demo}
                >
                  <Monitor size={15} />이 PC에서 검색
                </button>
                <button
                  type="button"
                  className="outline"
                  onClick={() => void run('discover')}
                  disabled={locked || !project.folder || actions.demo}
                >
                  <FolderSearch size={15} />
                  프로젝트 지침·도구 검색
                </button>
                <small>
                  {actions.demo
                    ? '테스트 모드에서는 실제 파일과 연결을 검사하지 않습니다.'
                    : dirty
                      ? '먼저 변경 사항을 저장하거나 되돌리세요.'
                      : '본문이 바뀐 스킬은 검토 후 다시 허용하세요.'}
                </small>
              </div>
              {common.pending && (
                <div role="status" className="ai-note">
                  변경 사항을 확인하는 중입니다.
                </div>
              )}
              {common.error && !adding && (
                <div role="alert" className="ai-warn">
                  {common.error}
                </div>
              )}
              {notice && (
                <div className="ai-note" role="status">
                  {notice}
                  <button className="link" type="button" onClick={() => notify('')}>
                    닫기
                  </button>
                </div>
              )}
              {scope === 'project' && (
                <ProjectSkillAutomation
                  data={data}
                  projectId={project.id}
                  dirty={dirty}
                  edit={patchProject}
                  advanced={() => pickPage('advanced')}
                />
              )}
              <Suspense fallback={<p className="wait">도구 목록을 불러오는 중입니다.</p>}>
                <AiCatalog
                  data={data}
                  revealId={additions?.length === 1 ? additions[0].id : undefined}
                  dirty={dirty}
                  project={project}
                  role={role}
                  scope={scope}
                  locked={locked || common.busy || !common.data}
                  editMember={tools}
                  editProject={() => tools()}
                  openGlobal={openGlobal}
                  add={(kind, sample) => {
                    setAddition(undefined);
                    common.clearError();
                    notify('');
                    setAdding({ kind, sample });
                  }}
                  apply={(item, tool) => {
                    notify('');
                    setApplying({ item, tool, role: scope === 'member' ? role : undefined });
                  }}
                  onValues={(mcpValues) => patchProject({ mcpValues })}
                  change={({ allow, required, exclude }) =>
                    scope === 'member'
                      ? setMember({ allow, required, exclude })
                      : patchProject({
                          allow,
                          mcpValues: Object.fromEntries(
                            Object.entries(data.project.mcpValues ?? {}).filter(([key]) =>
                              allow.includes(key),
                            ),
                          ),
                        })
                  }
                />
              </Suspense>
              <details className="aw-history">
                <summary>최근 사용 기록과 검색 정보</summary>
                <ProjectTools
                  data={data}
                  hasFolder={!!project.folder && !actions.demo}
                  dirty={dirty}
                  scan={() => void run('discover')}
                />
              </details>
            </div>
          )}
          {page === 'advanced' && (
            <>
              <SharedSources
                data={data}
                projectInfo={project}
                demo={actions.demo}
                change={patchProject}
              />
              <AiModelSettings
                models={data.connection?.models ?? []}
                inherited={[data.system]}
                value={data.project}
                change={patchProject}
                restriction={{
                  ids: data.project.models,
                  change: (models) => patchProject({ models }),
                }}
              />
              <WorkRules
                value={data.project.instructions}
                change={(instructions) => patchProject({ instructions })}
              />
              <div className="aw-scans">
                <button
                  type="button"
                  className="outline"
                  disabled={locked}
                  onClick={() => openGlobal('rules')}
                >
                  공통 업무 규칙
                  <ExternalLink size={14} />
                </button>
                <small>
                  {dirty
                    ? '프로젝트 변경 사항을 먼저 저장하세요.'
                    : '모든 프로젝트에 적용할 지침은 공통 업무 규칙에 한 번만 적으세요.'}
                </small>
              </div>
            </>
          )}
        </fieldset>
      </div>
      {!overlay &&
        (dirty || busy || stale || feedback) &&
        footer(() => {
          if (fault) pickPage('advanced');
          return fault;
        })}
      {adding && (
        <ToolAddDialog
          {...adding}
          busy={common.busy}
          error={common.error}
          onClose={() => {
            setAdding(undefined);
            common.clearError();
          }}
          onAdd={async (add) => {
            if (!(await common.run('save', { add }))) return false;
            setAddition({
              kind: add.kind,
              version: data.version,
              known: new Set(data.inventory?.items.map((entry) => entry.id)),
            });
            setAdding(undefined);
            notify(
              add.kind === 'skill'
                ? '스킬을 추가했습니다. 사용 가능 여부와 제한 사유를 확인한 뒤 직원을 지정하세요.'
                : add.kind === 'plugin'
                  ? '포함된 스킬과 서버를 각각 확인하고 허용하세요.'
                  : '서버를 등록했습니다. 모든 프로젝트에서 연결을 확인한 뒤 도구를 허용하세요.',
            );
            return true;
          }}
        />
      )}
      {applying && (
        <TaskToolApply
          {...applying}
          data={data}
          project={project}
          close={() => setApplying(undefined)}
          onSaved={() => {
            setApplying(undefined);
            notify('적용 범위를 저장했습니다. 다음 업무부터 반영됩니다.');
          }}
        />
      )}
      {global && (
        <Suspense fallback={<p className="wait">전역 설정을 여는 중입니다.</p>}>
          <GlobalSettings
            demo={actions.demo}
            initialPage={global}
            close={() => setGlobal(undefined)}
          />
        </Suspense>
      )}
    </div>
  );
}
