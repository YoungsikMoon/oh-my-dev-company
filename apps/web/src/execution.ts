import { t as tr } from './i18n.ts';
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
  legacyProfile?: boolean;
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

export function executionLabel(actual: boolean, mode?: Mode, external = false) {
  if (external) return tr('tasks.externalWork');
  if (!actual) return tr('workflow.simulation');
  return mode === 'development'
    ? tr('workflow.codexIsolatedDevelopment')
    : tr('workflow.codexReadOnlyAnalysis');
}

export function unavailableReason(
  execution: Execution,
  project: Project | undefined,
  mode: Mode,
  data: AiSettingsData | undefined,
  currentFolder?: FolderInfo,
) {
  if (execution === 'demo') return '';
  if (execution !== 'codex') return tr('workflow.serverDoesNotSupportThisModeReopenThe');
  if (!project) return tr('workflow.chooseAProjectAndChannel');
  const noFiles = mode === 'analysis' && data && instructionOnly(data.project);
  if (!project.folder && !noFiles) return tr('workflow.chooseAProjectWithALinkedLocalFolder');
  if (mode === 'development') {
    if (!currentFolder) return tr('workflow.checkingGitRepositoryAndBranch');
    if (currentFolder.path !== project.folder?.path || currentFolder.gitRoot !== currentFolder.path)
      return tr('workflow.developmentRequiresTheProjectFolderToBeA');
    if (!currentFolder.branch) return tr('workflow.switchToALocalGitBranchForDevelopment');
  }
  if (!data) return tr('workflow.checkingAiWorkspace');
  if (
    !data.project.enabled ||
    (!noFiles && !data.project.sources.length && !data.project.discoveryFolders?.length)
  )
    return tr('workflow.enableCodexAndSpecifyFoldersOrSharedFiles');
  if (!data.connection?.ready || data.connection.login !== 'chatgpt')
    return tr('workflow.checkCodexUnderSettingsAiConnectionInThe');
  return '';
}

// A previous session may have left a command pending. Never replay across execution modes.
export function acceptsCommand(
  execution: Execution,
  path: string,
  body: Record<string, unknown>,
  original?: Execution,
) {
  if (path === '/external-posts') return execution === original;
  if (path.endsWith('/apply')) return execution === 'codex';
  if (path !== '/posts' && !path.endsWith('/follow-ups')) return true;
  return execution === 'demo' ? !body.live : execution === 'codex' && !!body.live;
}
