import { productName } from './product.ts';
import type { Role } from './index.ts';
import type { SkillNeed } from './skillAvailability.ts';

export const inboxId = 'office-inbox-v1';
export const inboxTool = inboxId + '#office_inbox';
export const catalogLimits = { allow: 1200, memberAllow: 300, required: 8, exclude: 1200 } as const;
export interface CatalogItem {
  id: string;
  kind: 'skill' | 'mcp' | 'plugin';
  name: string;
  source: string;
  description: string;
  projectId?: string;
  managed?: boolean;
  endpoint?: string;
  verified?: { at: string; tools: McpTool[] };
  pluginId?: string;
  version?: string;
  enabled?: boolean;
  tools?: string[];
  dependencies?: string[];
  /** Non-sensitive capability inferred from the local instructions, never a grant. */
  skillNeed?: SkillNeed;
  features?: string[];
  digest?: string;
}

export const managedSource = productName + ' · 직접 추가';

// Display old catalogs under the new name without rewriting stored tool IDs or grants.
export function catalogSource(item: CatalogItem) {
  if (item.id === inboxId && item.source === 'AI Office OS') return productName;
  if (item.managed && item.source === 'AI Office OS · 직접 추가') return managedSource;
  return item.source;
}

// Only text and configuration declarations travel through the local settings API.
// The server assigns the IDs, ownership and digest. Access is granted separately.
export type ToolImport =
  | { kind: 'skill'; text: string; name?: string; description?: string; agent?: string }
  | { kind: 'mcp'; name: string; config: Record<string, unknown> }
  | {
      kind: 'plugin';
      manifest: string;
      skills: { path: string; text: string; agent?: string }[];
      mcp?: string;
    };
export type ToolChange =
  { add: ToolImport } | { remove: string } | { verify: string; endpoint: string };

export interface McpTool {
  name: string;
  description: string;
  digest: string;
  fields: { name: string; type: 'string' | 'boolean' | 'integer' | 'number'; required: boolean }[];
}
export type McpValues = Record<string, Record<string, string>>;

// Recheck the actual file and its digest on the server before sending the skill text.
export function skillRestriction(item: CatalogItem) {
  if (item.kind !== 'skill') return '스킬이 아닙니다.';
  if (item.enabled === false) return 'Codex에서 비활성화됨';
  if (item.dependencies?.length) return '외부 MCP 연결 필요 · 현재 사용 불가';
  if (!item.digest) return '출처 재확인 필요';
  return '';
}

/** A previous selection, never an executable item or a source of new permissions. */
export interface CatalogChange {
  before: CatalogItem;
  afterId?: string;
  status: 'retained' | 'review' | 'missing' | 'ambiguous';
}

export interface Inventory {
  changes?: CatalogChange[];
  providers?: { claude: boolean; gemini: boolean };
  items: CatalogItem[];
  guides: string[];
  warnings: string[];
  checkedAt: string;
}
export interface AiModel {
  id: string;
  name: string;
  efforts: string[];
  defaultEffort: string;
  isDefault: boolean;
}
export interface AiConnection {
  version: string;
  login: 'chatgpt' | 'other' | 'unknown';
  /** Partially masked account hint only. Never an email address or token. */
  accountLabel?: string;
  ready: boolean;
  models: AiModel[];
  message: string;
  checkedAt: string;
}
export interface AutonomyPolicy {
  enabled: boolean;
  /** Global opt-in for new projects. On a project, marks the inherited grant. */
  inherit: boolean;
  discover: boolean;
  share: boolean;
  parallel: boolean;
  repair: boolean;
  review: boolean;
  commit: boolean;
  apply: boolean;
}

export const autonomyKeys = [
  'enabled',
  'inherit',
  'discover',
  'share',
  'parallel',
  'repair',
  'review',
  'commit',
  'apply',
] as const satisfies readonly (keyof AutonomyPolicy)[];

export function isAutonomyPolicy(value: unknown): value is AutonomyPolicy {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === autonomyKeys.length &&
    autonomyKeys.every(
      (key) => Object.hasOwn(value, key) && typeof (value as AutonomyPolicy)[key] === 'boolean',
    )
  );
}

export function inheritedAutonomy(policy: AutonomyPolicy | undefined) {
  return isAutonomyPolicy(policy) &&
    policy.enabled &&
    policy.inherit &&
    policy.discover &&
    policy.share
    ? policy
    : undefined;
}

// Only an explicit project grant can participate, never a missing profile.
export function effectiveAutonomy({
  system,
  project,
}: Pick<AiSettingsData, 'system' | 'project'>): AutonomyPolicy | undefined {
  const global = system.autonomy;
  const local = project.autonomy;
  if (
    !isAutonomyPolicy(global) ||
    !isAutonomyPolicy(local) ||
    !global.enabled ||
    !local.enabled ||
    !project.enabled ||
    (local.inherit && (!inheritedAutonomy(global) || !inheritedAutonomy(local)))
  )
    return;
  const policy = { ...local };
  for (const key of autonomyKeys) policy[key] &&= global[key];
  if (!policy.share || (!policy.discover && project.discoveryFolders?.length)) return;
  return policy;
}

export interface AiPolicy {
  autonomy?: AutonomyPolicy;
  instructions: string;
  allow: string[];
  models: string[];
  model: string;
  effort: string;
}
export interface AiMember {
  allow: string[];
  required: string[];
  exclude?: string[];
  model: string;
  effort: string;
}
export type AiGlobalSettings = Pick<
  AiSettingsData,
  'version' | 'system' | 'connection' | 'inventory'
>;

export interface SourcePreview {
  stamp: string;
  files: { path: string; bytes: number; reason: string }[];
  scanned: number;
  truncated: boolean;
}

export interface SkillAutomation {
  web: boolean;
  git?: boolean;
  documents: boolean;
  media: boolean;
  review: boolean;
  extraCalls: number;
}

// In this scope the instruction is the only text source. Never resolve an
// absent folder relative to the server's own working directory.
export function instructionOnly(project: AiSettingsData['project']) {
  return !!(
    project.enabled &&
    project.autoSkills &&
    project.skillAutomation &&
    !project.sources.length &&
    !project.discoveryFolders?.length
  );
}

export interface TeamUsage {
  day: string;
  calls: number;
  replies: number;
  known: number;
  tokens: number;
  held: number;
}

export interface AiSettingsData {
  teamUsage?: TeamUsage;
  version: number;
  system: AiPolicy;
  project: AiPolicy & {
    sources: string[];
    discoveryFolders?: string[];
    createFiles?: boolean;
    localChecks?: boolean;
    fullVitest?: import('./checkEnvironment.ts').VitestGrant;
    languageChecks?: boolean;
    browserChecks?: boolean;
    fileOperations?: boolean;
    turnBudget?: number;
    dailyTeamCalls?: number;
    /** Previously stored profiles only. Automatic assignment ignores this setting. */
    defaultParallel?: boolean;
    useGuides: boolean;
    enabled: boolean;
    /** Only conversation context may be sent to Codex. Work execution needs its own permission. */
    directorEnabled?: boolean;
    autoSkills?: boolean;
    skillAutomation?: SkillAutomation;
    mcpValues?: McpValues;
  };
  members: Partial<Record<Role, AiMember>>;
  inventory: Inventory | null;
  connection: AiConnection | null;
  recent: { name: string; state: string; at: string }[];
}
