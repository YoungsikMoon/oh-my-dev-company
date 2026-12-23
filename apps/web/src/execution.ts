import {
  instructionOnly,
  type AiSettingsData,
  type SourcePreview,
} from '../../../packages/contracts/ai.ts';
import {
  defaultTurnBudget,
  type FolderInfo,
  type Mode,
  type Project,
  type Workflow,
} from '../../../packages/contracts/index.ts';

export type Execution = 'codex' | 'demo' | 'unsupported';
export type Session = {
  cursor: number;
  version?: string;
  updates?: boolean;
  demo?: boolean;
  liveDevelopment?: boolean;
};

export function executionFor(session: Session): Execution {
  if (session.demo === true) return 'demo';
  return session.demo === false && session.liveDevelopment === true ? 'codex' : 'unsupported';
}

export function defaultMode(workflow?: Workflow): Mode {
  return workflow === 'development' || workflow === 'bug' ? 'development' : 'analysis';
}

export type FileExclusions = ReadonlyMap<string, ReadonlySet<string>>;
export type DraftFiles = { omitted?: FileExclusions; change: (next: FileExclusions) => void };

// The draft stores paths. Only the indexes of the current preview belong in a live request.
export function previewFiles(files: SourcePreview['files'], hidden?: ReadonlySet<string>) {
  const excluded: number[] = [];
  const selected = files.filter((file, index) => {
    if (!hidden?.has(file.path)) return true;
    excluded.push(index);
    return false;
  });
  return { selected, excluded };
}

export function setFileIncluded(
  excluded: FileExclusions | undefined,
  projectId: string,
  path: string,
  included: boolean,
) {
  const next = new Map(excluded);
  const paths = new Set(next.get(projectId));
  if (included) paths.delete(path);
  else paths.add(path);
  if (paths.size) next.set(projectId, paths);
  else next.delete(projectId);
  return next;
}

export function teamChoice(turnBudget?: number) {
  return { auto: true, turns: turnBudget ?? defaultTurnBudget } as const;
}

export function executionLabel(actual: boolean, mode?: Mode) {
  if (!actual) return '모의 실행';
  return mode === 'development' ? 'Codex 격리 개발' : 'Codex 읽기 전용 분석';
}

export function unavailableReason(
  execution: Execution,
  project: Project | undefined,
  mode: Mode,
  data: AiSettingsData | undefined,
  currentFolder?: FolderInfo,
) {
  if (execution === 'demo') return '';
  if (execution !== 'codex')
    return '현재 서버는 이 실행 방식을 지원하지 않습니다. 최신 데스크톱 앱으로 다시 실행하세요.';
  if (!project) return '프로젝트와 업무 채널을 선택하세요.';
  const noFiles = mode === 'analysis' && data && instructionOnly(data.project);
  if (!project.folder && !noFiles)
    return '실제 업무를 시작하려면 로컬 폴더가 연결된 프로젝트를 선택하세요.';
  if (mode === 'development') {
    if (!currentFolder) return '현재 Git 저장소와 브랜치를 확인하고 있습니다.';
    if (currentFolder.path !== project.folder?.path || currentFolder.gitRoot !== currentFolder.path)
      return '개발하려면 등록한 폴더가 Git 저장소의 최상위 폴더여야 합니다.';
    if (!currentFolder.branch) return '개발하려면 로컬 Git 브랜치로 전환해 주세요.';
  }
  if (!data) return 'AI 작업 환경을 확인하고 있습니다.';
  if (
    !data.project.enabled ||
    (!noFiles && !data.project.sources.length && !data.project.discoveryFolders?.length)
  )
    return '프로젝트 설정 → AI 작업 환경에서 Codex 사용을 허용하고 탐색 폴더나 공유할 파일을 지정하세요.';
  if (!data.connection?.ready || data.connection.login !== 'chatgpt')
    return '사이드바 하단의 전역 설정 → AI 연동에서 Codex 연결을 확인하세요.';
  return '';
}

// A previous session may have left a command pending. Never replay across execution modes.
export function acceptsCommand(execution: Execution, path: string, body: Record<string, unknown>) {
  if (path.endsWith('/apply')) return execution === 'codex';
  if (path !== '/posts' && !path.endsWith('/follow-ups')) return true;
  return execution === 'demo' ? !body.live : execution === 'codex' && !!body.live;
}
