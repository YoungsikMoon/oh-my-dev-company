import type { Domain } from './domains.ts';
import type { ExternalReport } from './externalReport.ts';
export type { ExternalReport } from './externalReport.ts';
export type { Domain, DomainFields, DomainMemory, DomainDraft, DomainCommand } from './domains.ts';
export type Mode = 'analysis' | 'development';
export const presets = {
  general: {
    name: '일반 업무',
    icon: 'list',
    collaboration: '기술이사 배정 → 담당자 수행 → 검토와 보고',
  },
  development: {
    name: '기능 개발',
    icon: 'code',
    collaboration: '기획·설계 → 개발 → 품질 검증 → 보고',
  },
  bug: { name: '결함 관리', icon: 'bug', collaboration: '원인 분석 → 수정 → 회귀 검증 → 보고' },
  analysis: {
    name: '정적 분석',
    icon: 'search',
    collaboration: '개발·보안 병렬 분석 → 독립 검토 → 보고',
  },
  design: {
    name: 'UI/UX',
    icon: 'palette',
    collaboration: '디자인 → 프런트엔드 → 사용성 검토 → 보고',
  },
  idea: { name: '아이디어', icon: 'light', collaboration: '기획 → 기술 타당성 검토 → 제안' },
} as const;
export type Workflow = keyof typeof presets;
export const workflows: Record<Workflow, string> = {
  general: '일반 업무',
  development: '기능 개발',
  bug: '결함 수정',
  analysis: '정적 분석',
  design: 'UI/UX',
  idea: '아이디어',
};
export const icons = [
  'folder',
  'list',
  'code',
  'bug',
  'search',
  'palette',
  'light',
  'star',
  'box',
  'book',
] as const;
export type Role =
  'lead' | 'pm' | 'pl' | 'front' | 'dev' | 'design' | 'qa' | 'security' | 'ops' | 'skills';
export interface Member {
  id: string;
  projectId: string;
  role: Role;
  name: string;
  position: string;
  specialty: string;
  responsibility: string;
  manager: Role | null;
  instructions: string;
  skills: string[];
  active: boolean;
}
export interface FolderInfo {
  markers?: string[];
  path: string;
  gitRoot: string | null;
  gitCommon: string | null;
  branch: string | null;
  guides: string[];
  skills: string[];
}
export interface Board {
  domainCounts?: { running: number; unreadReports: number };
  domainId?: string | null;
  id: string;
  projectId: string;
  name: string;
  description: string;
  icon: string;
  workflow: Workflow;
  collaboration: string;
  active: boolean;
  archived: boolean;
  position: number;
  total: number;
  running: number;
  unread: number;
  unreadReports: number;
}
export interface Project {
  domains?: Domain[];
  id: string;
  name: string;
  description: string;
  color: string;
  icon: string;
  folder: FolderInfo | null;
  archived: boolean;
  version: number;
  boards: Board[];
  members: Member[];
  total: number;
  running: number;
  unread: number;
  unreadReports: number;
}
export const defaultTurnBudget = 12;
export const maxTurnBudget = 14;
export interface LiveChoice {
  version: number;
  // Compare the board's current project and domain settings before starting a new round.
  projectVersion?: number;
  // Older queued requests encode a fixed team in 3/4/5/6. Auto uses turns only as a ceiling.
  auto?: true;
  turns: number;
  // Only the owner task form may request the saved local application policy.
  applyLocal?: true;
  sourceStamp?: string;
  excluded?: number[];
  framesId?: string;
}
export function isTurnBudget(value: unknown, auto = false): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 3 &&
    value <= (auto ? maxTurnBudget : 6)
  );
}
export function parallelTeam(turns: LiveChoice['turns']) {
  return turns === 4 || turns === 6;
}
export interface RunSettings {
  /** A submitted external report has no simulated or live employee activity. */
  external?: true;
  /** Statements from the external author. Never grant file access or establish QA or delivery. */
  externalReport?: ExternalReport;
  /** Fixed when a round is queued. Records from v1.0 used Korean. */
  responseLanguage?: 'ko' | 'en';
  /** This round did not share a stored goal. Do not infer retry consent. */
  manualGoal?: true;
  goal?: {
    id: string;
    count: number;
    objective?: string;
    criteria?: string[];
    automatic?: boolean;
    remaining?: number;
  };
  route?: FlowRoute;
  live?: LiveChoice & { stamp: string };
  /** Captured by the local server, never accepted from a request. */
  originalTarget?: { branch: string; head: string; identity: string };
  boardId: string;
  boardName: string;
  workflow: Workflow;
  collaboration: string;
  criteria: string;
  restrictions: string;
  members: Member[];
}
export interface PolicyInput {
  live?: LiveChoice;
  workflow?: Workflow;
  criteria?: string;
  restrictions?: string;
}
export interface Managed {
  domainId?: string;
  projectId: string;
  boardId?: string;
  version: number;
}
export interface ExternalPostInput {
  projectId: string;
  boardId: string;
  projectVersion: number;
  title: string;
  instruction: string;
  report: string;
  details?: ExternalReport;
}
export interface PostInput extends PolicyInput {
  goal?: import('./goal.ts').GoalInput;
  boardId?: string;
  projectId: string;
  title: string;
  instruction: string;
  mode: Mode;
}
export interface FollowInput extends PolicyInput {
  goalConsent?: string;
  chatImagesId?: string;
  reportId: string;
  expectedLastCommentId?: string;
  expectedRound: number;
  expectedVersion: number;
  instruction: string;
  mode: Mode;
}
export type PostAssignee = Pick<Member, 'id' | 'role' | 'name' | 'position'>;
export type PostSort = 'updated' | 'created';
export const postStatuses = [
  'all',
  'unread',
  'running',
  'done',
  'stopped',
  'queued',
  'waiting',
  'review',
  'rework',
  'approval',
  'pendingReview',
  'attention',
  'goals',
  'succeeded',
  'cancelled',
  'failed',
] as const;
export type PostStatus = (typeof postStatuses)[number];
export interface Post extends Omit<PostInput, 'goal'> {
  externalCheck?: 'failed' | 'partial' | null;
  external?: number | null;
  // The CEO's decision belongs to this run, independent of the model's result.
  completedAt?: string | null;
  completionRevision?: number;
  participantBoards?: string[];
  githubState?: string;
  actual?: number;
  boardId: string;
  workflow: Workflow;
  criteria: string;
  restrictions: string;
  id: string;
  number: number;
  version: number;
  round: number;
  runId: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  commentCount: number;
  unread: boolean;
  preview: string;
  previewAt: string;
  assignees: PostAssignee[];
  reviewing: boolean;
  reworking: boolean;
  waitingForAnswer: boolean;
  // An unapplied reviewed manifest exists. Revalidate scope and Git state before applying.
  approvalPending: boolean;
}
export interface Comment {
  external?: number | null;
  localOnly?: true;
  imageCount?: number;
  fileCount?: number;
  director?: boolean;
  actual?: number;
  leadName?: string;
  leadPosition?: string;
  appliedAt?: string | null;
  workflow?: Workflow;
  mode: Mode;
  id: string;
  postId: string;
  runId: string;
  round: number;
  parentId: string | null;
  kind: 'note' | 'reply' | 'instruction' | 'report';
  body: string;
  createdAt: string;
  read: boolean;
}
export interface PostDetail extends Post {
  goal?: import('./goal.ts').Goal;
  comments: Comment[];
  directorMessages?: import('./director.ts').DirectorMessage[];
  addenda?: import('./director.ts').ReportAddendum[];
}
// Server-resolved snapshot. History retains its labels when a channel is moved or renamed.
export interface FlowRoute {
  domainId: string;
  domainName: string;
  boardId: string;
  boardName: string;
}
export interface FlowNode {
  worker?: string;
  route?: FlowRoute;
  assignment?: string;
  files?: string[];
  id: string;
  role: string;
  title: string;
  parents: string[];
  state: string;
}
export interface CallUsage {
  // Model-reported cumulative totals for one call. Cached input is included in input.
  tokens?: number;
  tokenSplit?: { input: number; output: number; cachedInput?: number };
  // UTF-8 text only. Excludes tool schemas, system messages, images and billing overhead.
  promptBytes?: number;
}
export interface ExecutionDetail extends CallUsage {
  readFiles?: string[];
  changedFiles?: string[];
  skillReasons?: string[];
  node: string;
  model: string;
  effort: string;
  why: string;
  skills: string[];
  skipped: string[];
  guides: string[];
  contextUse?: {
    sourceCount: number;
    sourceBytes: number;
    excludedSourceCount?: number;
    excludedSourceBytes?: number;
    memoryCount: number;
    memorySources?: { owner: number; verified: number; inferred: number; domain: number };
    memoryReasons?: string[];
    excludedMemoryCount?: number;
    excludedMemoryBytes?: number;
    handoffCount: number;
    savedBytes: number;
  };
  // Supplemental model calls, never included in the main attempt's token counters.
  toolCalls?: (CallUsage & { kind: 'review' | 'search' })[];
  elapsedMs?: number;
  confirmed?: boolean;
}
export interface FlowEvent {
  goalStep?: import('./goal.ts').GoalStep;
  // Final, verified workspace changes. Per-turn proposals are in ExecutionDetail.
  changedFiles?: string[];
  // A suggested participant only. This never authorizes repository access.
  deliveryRoute?: FlowRoute;
  ciRoute?: FlowRoute;
  execution?: ExecutionDetail;
  activity?: {
    node: string;
    names: string[];
    state: string;
    tokens?: number;
    callRef?: string;
    checkStatuses?: CheckStatus[];
  };
  seq: number;
  kind: string;
  status: string;
  createdAt: string;
  add?: FlowNode[];
  changes?: Record<string, string>;
  attempt?: { id: string; role: string; node: string };
  finish?: string;
  evidence?: string[];
  message?: { from: string; to: string; kind: string; text: string };
  report?: {
    brief?: import('./reportBrief.ts').ReportBrief;
    localApplication?: 'applied' | 'held' | 'uncertain';
    goalReview?: import('./goal.ts').GoalReview;
    summary: string;
    id?: string;
    kind?: string;
    source?: string;
    owner?: string;
    commit?: string;
    evidence?: string[];
  };
  reworkOf?: string;
  tree?: string;
  verifiedTree?: string;
  commit?: string;
}
export type CheckStatus = 'passed' | 'failed' | 'unverified';
export interface Delivery {
  commitMessage?: string;
  approvalScope: string;
  added?: string[];
  removed?: string[];
  moved?: { from: string; to: string }[];
  runId: string;
  projectId: string;
  postId: string;
  reportId: string;
  base: string;
  branch: string;
  commit: string;
  tree: string;
  diff: string;
  checks: string[];
  checkStatuses?: CheckStatus[];
  applied: boolean;
}
export interface Run {
  mode?: Mode;
  settings?: RunSettings;
  id: string;
  postId: string;
  round: number;
  title: string;
  instruction: string;
  projectId: string;
  status: string;
  seq: number;
  events: FlowEvent[];
  evidence: Record<string, string>;
  createdAt: string;
}
export interface Change {
  id: number;
  projectId: string;
  postId: string;
  runId?: string | null;
  seq?: number | null;
  kind: string;
}
export interface ListResult {
  items: Post[];
  total: number;
  counts: { all: number; running: number; done: number; unread: number; stopped: number };
  statusCounts: Record<PostStatus, number>;
  cursor: number;
}
export interface Result {
  postId: string;
  runId?: string;
  commentId?: string;
}
