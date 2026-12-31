import { dailyLimit, teamUsage } from './teamUsage.ts';
import { productName } from '../../packages/contracts/product.ts';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AutonomyPolicy,
  AiMember,
  AiPolicy,
  AiSettingsData,
  AiGlobalSettings,
  Inventory,
  AiConnection,
} from '../../packages/contracts/ai.ts';
import {
  defaultTurnBudget,
  isTurnBudget,
  maxTurnBudget,
  type Role,
} from '../../packages/contracts/index.ts';
import { normalizeSourcePath } from './inventory-files.ts';
import { validateDiscoveryFolders } from './sourceDiscovery.ts';
import { assertVitestGrant } from './verifiedVitest.ts';
import { fields, reject } from './projects.ts';
import {
  autonomyKeys,
  catalogLimits,
  inboxId,
  inheritedAutonomy,
  isAutonomyPolicy,
} from '../../packages/contracts/ai.ts';
import { roster } from './migration.ts';
import { parseToolImport } from './toolImport.ts';
import { verifyMcp, validateMcpValues } from './mcpPolicy.ts';
import { clearToolGrants, registerTool, registeredSkill, unregisterTool } from './toolStore.ts';
import { skillKey, skillProblem } from '../../packages/contracts/skillAvailability.ts';
import { canRunSkill } from '../../packages/contracts/skillRun.ts';
import { inspectSkillText } from '../../packages/contracts/skillRequirements.ts';
import {
  reconcileGlobal,
  reconcileProject,
  carryExclusions,
  pruneResolvedChanges,
} from './catalogGrants.ts';

export interface Providers {
  scan: (projectId: string, root: string | null) => Inventory;
  connect: () => Promise<AiConnection>;
  account?: (action: 'login' | 'logout') => Promise<AiConnection>;
  availability?: () => Inventory['providers'];
}
export type AiAction = 'discover' | 'connect' | 'save' | 'mcp' | 'login' | 'logout';
type Local = Pick<AiSettingsData, 'project' | 'members' | 'inventory'> & {
  /** Server-only binding to the folder selected when consent was given. */
  autonomyRoot?: string;
};
const policyKeys = ['instructions', 'allow', 'models', 'model', 'effort', 'autonomy'];
function defaults(): AiPolicy {
  return { instructions: '', allow: [], models: [], model: '', effort: '' };
}
function text(v: unknown, n = 160) {
  if (typeof v !== 'string' || v.length > n || v.includes('\0'))
    reject('설정의 값과 길이를 확인해 주세요.');
  return v.trim();
}
function list(v: unknown, max: number) {
  if (!Array.isArray(v) || v.length > max) reject('선택 개수와 항목을 확인해 주세요.');
  const items = v.map((e) => text(e, 300));
  if (items.includes('')) reject('빈 항목은 사용할 수 없습니다.');
  return [...new Set(items)];
}
function uniqueSources(paths: string[]) {
  return [...new Set(paths.map(normalizeSourcePath))];
}
function member(raw: unknown): AiMember {
  const v = fields(raw, ['allow', 'required', 'exclude', 'model', 'effort']);
  return {
    allow: list(v.allow, catalogLimits.memberAllow),
    required: list(v.required, catalogLimits.required),
    ...(v.exclude !== undefined && { exclude: list(v.exclude, catalogLimits.exclude) }),
    model: text(v.model),
    effort: text(v.effort),
  };
}
function policy(v: Record<string, unknown>, previous: AiPolicy): AiPolicy {
  // An older client cannot opt a project in by omitting a field.
  const autonomy = v.autonomy === undefined ? previous.autonomy : v.autonomy;
  if (autonomy !== undefined && !isAutonomyPolicy(autonomy))
    reject('자율 개발 권한별 허용 여부를 확인해 주세요.');
  return {
    ...(autonomy && { autonomy: { ...autonomy } }),
    instructions: text(v.instructions, 2000),
    // An inventory can contain 1,000 skills, in addition to earlier IDs and explicit tools.
    allow: list(v.allow, catalogLimits.allow),
    models: list(v.models, 120),
    model: text(v.model),
    effort: text(v.effort),
  };
}
function automationPolicy(value: unknown) {
  if (value === undefined) return;
  const a = fields(value, ['web', 'documents', 'media', 'review', 'git', 'extraCalls']);
  const { web, documents, media, review, git, extraCalls } = a;
  if (
    typeof web !== 'boolean' ||
    typeof documents !== 'boolean' ||
    typeof media !== 'boolean' ||
    typeof review !== 'boolean' ||
    (git !== undefined && typeof git !== 'boolean') ||
    typeof extraCalls !== 'number' ||
    !Number.isInteger(extraCalls) ||
    extraCalls < 0 ||
    extraCalls > 3
  )
    reject('스킬 자동 활용 범위와 추가 호출 한도(0~3회)를 확인하세요.');
  return { web, documents, media, review, extraCalls, ...(git !== undefined && { git }) };
}
function validate(
  raw: Record<string, unknown>,
  roles: Role[],
  root: string | null,
  prior: Local['project'],
) {
  const p = fields(raw.project, [
    ...policyKeys,
    'enabled',
    'directorEnabled',
    'sources',
    'discoveryFolders',
    'createFiles',
    'localChecks',
    'fullVitest',
    'languageChecks',
    'browserChecks',
    'fileOperations',
    'turnBudget',
    'dailyTeamCalls',
    'defaultParallel',
    'useGuides',
    'autoSkills',
    'skillAutomation',
    'mcpValues',
  ]);
  if (p.defaultParallel !== undefined && typeof p.defaultParallel !== 'boolean')
    reject('이전 협업 설정을 확인해 주세요.');
  // Older clients do not send newer settings. Preserve the stored permission and limit.
  const directorEnabled =
    p.directorEnabled === undefined ? prior.directorEnabled : p.directorEnabled;
  if (directorEnabled !== undefined && typeof directorEnabled !== 'boolean')
    reject('AI 기술이사와 대화할지 선택해 주세요.');
  const dailyTeamCalls = dailyLimit(
    p.dailyTeamCalls === undefined ? prior.dailyTeamCalls : p.dailyTeamCalls,
  );
  const turnBudget =
    p.turnBudget === undefined ? (prior.turnBudget ?? defaultTurnBudget) : p.turnBudget;
  if (!isTurnBudget(turnBudget, true))
    reject('업무별 Codex 호출 한도는 3~' + maxTurnBudget + ' 사이의 정수로 선택하세요.');
  if (p.autoSkills !== undefined && typeof p.autoSkills !== 'boolean')
    reject('스킬 자동 선택 여부를 확인해 주세요.');
  if (typeof p.enabled !== 'boolean' || typeof p.useGuides !== 'boolean')
    reject('실행 및 지침 사용 여부를 선택해 주세요.');
  const sources = uniqueSources(list(p.sources, 8));
  if (
    sources.some(
      (path) =>
        /[:*?"<>|\x00-\x1f]/.test(path) || path.split('/').some((s) => !s || s.startsWith('.')),
    )
  )
    reject('프로젝트 안의 일반 파일만 상대 경로로 지정해 주세요.');
  if (p.createFiles !== undefined && typeof p.createFiles !== 'boolean')
    reject('파일 추가 허용 여부를 확인해 주세요.');
  if (p.localChecks !== undefined && typeof p.localChecks !== 'boolean')
    reject('자동 검사 허용 여부를 선택해 주세요.');
  if (p.languageChecks !== undefined && typeof p.languageChecks !== 'boolean')
    reject('언어별 테스트 허용 여부를 선택해 주세요.');
  if (p.fileOperations !== undefined && typeof p.fileOperations !== 'boolean')
    reject('파일 이동과 삭제 허용 여부를 선택해 주세요.');
  if (p.browserChecks !== undefined && typeof p.browserChecks !== 'boolean')
    reject('브라우저 QA 허용 여부를 선택해 주세요.');
  if ((p.localChecks || p.languageChecks || p.browserChecks) && !root)
    reject('자동 검사에는 연결된 프로젝트 폴더가 필요합니다.');
  let fullVitest: AiSettingsData['project']['fullVitest'];
  if (p.fullVitest !== undefined) {
    const { pkg, stamp } = fields(p.fullVitest, ['pkg', 'stamp']);
    if (!root || !p.localChecks || typeof pkg !== 'string' || typeof stamp !== 'string')
      return reject('자동 검사와 패키지 전체 검사 허용 범위를 확인해 주세요.');
    fullVitest = { pkg, stamp };
    try {
      assertVitestGrant(root, fullVitest);
    } catch {
      return reject('검사 환경을 다시 확인하고 패키지 전체 검사를 허용해 주세요.', 409);
    }
  }
  const requested = p.discoveryFolders === undefined ? [] : list(p.discoveryFolders, 8);
  const discoveryFolders = requested.length
    ? validateDiscoveryFolders(root ?? reject('프로젝트 폴더를 연결해 주세요.'), requested)
    : [];
  if (p.createFiles && !discoveryFolders.length)
    reject('새 파일을 만들 수 있는 탐색 폴더를 지정하세요.');
  if (
    p.browserChecks &&
    !sources.some((p) => /^[^/]+\.html$/i.test(p)) &&
    !discoveryFolders.includes('.')
  )
    reject('브라우저 QA에는 루트 HTML 파일을 직접 지정하거나 루트 탐색을 허용해야 합니다.');
  if (p.fileOperations && !p.createFiles)
    reject('파일 이동과 삭제에는 탐색 폴더 지정과 파일 추가 허용이 필요합니다.');
  const skillAutomation = automationPolicy(p.skillAutomation);
  const noFiles = !sources.length && !discoveryFolders.length;
  if (p.enabled && (noFiles ? !(p.autoSkills && skillAutomation) : !root))
    reject('Codex 실행에는 등록된 프로젝트 폴더와 소스 파일 또는 탐색 폴더가 필요합니다.');
  const project = {
    ...policy(p, prior),
    enabled: p.enabled,
    ...(directorEnabled !== undefined && { directorEnabled }),
    useGuides: p.useGuides,
    ...(discoveryFolders.length && { discoveryFolders }),
    ...(p.createFiles && { createFiles: true }),
    ...(p.fileOperations && { fileOperations: true }),
    ...(p.languageChecks && { languageChecks: true }),
    ...(p.browserChecks && { browserChecks: true }),
    ...(p.localChecks !== undefined && { localChecks: p.localChecks }),
    ...(fullVitest && { fullVitest }),
    turnBudget,
    ...(dailyTeamCalls && { dailyTeamCalls }),
    sources,
    ...(p.autoSkills !== undefined && { autoSkills: p.autoSkills }),
    ...(skillAutomation && { skillAutomation }),
  };
  const members = Object.fromEntries(
    Object.entries(fields(raw.members, roles)).map(([key, val]) => [key, member(val)]),
  );
  return { project, members, mcpValues: p.mcpValues };
}
export function projectInfo(db: DatabaseSync, id: string) {
  const row = db.prepare('SELECT * FROM projects WHERE id=?').get(id);
  if (!row) reject('프로젝트를 찾지 못했습니다.', 404);
  const path: string | null = row.folder ? JSON.parse(String(row.folder)).path : null;
  const version = Number(row.version);
  // Preserve pre-migration execution stamps. Only reorder-only transactions
  // increment both counters. A permission change followed by a restore still
  // invalidates an old grant, even when the visible settings match again.
  const executionVersion = version - Number(row.orderChanges ?? 0);
  return { path, archived: !!row.archived, version, executionVersion };
}
export function globalAiSettings(db: DatabaseSync): AiGlobalSettings {
  const row = db.prepare('SELECT data FROM ai_global WHERE id=1').get();
  const {
    system = defaults(),
    version = 1,
    connection = null,
    inventory = null,
  } = row ? JSON.parse(String(row.data)) : {};
  return { system, version, connection, inventory };
}

function localSettings(db: DatabaseSync, id: string): Local {
  const row = db.prepare('SELECT data FROM ai_profiles WHERE projectId=?').get(id);
  // Older offices can contain an empty profile. Treat it like an
  // unconfigured project, never as a newly inherited grant.
  const stored: Partial<Local> = row ? JSON.parse(String(row.data)) : {};
  return {
    ...stored,
    project: stored.project ?? { ...defaults(), enabled: false, sources: [], useGuides: false },
    members: stored.members ?? {},
    inventory: stored.inventory ?? null,
  };
}

// Before the first global scan, existing profiles still hold their own common catalog.
// Never persist the merged view back to a project.
function mergedInventory(id: string, shared: Inventory | null, local: Inventory | null) {
  if (!shared || !local) return shared ?? local;
  const changes = [
    ...(shared.changes ?? []),
    ...(local.changes ?? []).filter(
      ({ before }) => before.projectId === id || (!shared.checkedAt && !before.projectId),
    ),
  ];
  return {
    ...local,
    changes: changes.length ? changes : undefined,
    items: [
      ...shared.items,
      ...local.items.filter(
        (item) => item.projectId === id || (shared.checkedAt === '' && !item.projectId),
      ),
    ],
  };
}

export function aiSettings(db: DatabaseSync, id: string, withHistory = true): AiSettingsData {
  const { path } = projectInfo(db, id);
  const g = globalAiSettings(db);
  const p = localSettings(db, id);
  restrictAutonomy(p, g.system.autonomy, path);
  // Earlier API saves may contain Windows separators, even alongside the same slash path.
  if (p.project?.sources) p.project.sources = uniqueSources(p.project.sources);
  const inventory = mergedInventory(id, g.inventory, p.inventory);
  const recent: AiSettingsData['recent'] = [];
  if (withHistory)
    for (const e of db
      .prepare(
        `SELECT e.createdAt,e.payload FROM events e JOIN posts p ON p.id=e.postId WHERE p.projectId=? AND e.kind IN ('tool.observed','context.sent') ORDER BY e.id DESC LIMIT 16`,
      )
      .all(id)) {
      const { activity } = JSON.parse(String(e.payload));
      if (activity)
        for (const name of activity.names)
          recent.push({ name, state: activity.state, at: String(e.createdAt) });
    }
  return {
    ...g,
    project: p.project,
    members: p.members,
    inventory,
    recent: recent.slice(0, 16),
    ...(withHistory && { teamUsage: teamUsage(db, id) }),
  };
}
function existing(db: DatabaseSync, key: string, hash: string) {
  const prior = db.prepare('SELECT hash FROM project_commands WHERE key=?').get(key);
  if (prior?.hash === hash) return true;
  if (prior || db.prepare('SELECT 1 FROM commands WHERE key=?').get(key))
    reject('같은 요청 키로 다른 작업이 처리됐습니다.', 409);
  return false;
}
function revokeScope(project: Local['project']) {
  project.enabled = false;
  project.sources = [];
  delete project.discoveryFolders;
  delete project.createFiles;
  delete project.fileOperations;
  delete project.browserChecks;
}

// Revoke inherited access even for clients which read ai_profiles directly.
// Explicit manual permissions on pre-existing projects are independent of ADE.
function restrictAutonomy(local: Local, global: AutonomyPolicy | undefined, path: string | null) {
  const { project } = local;
  const grant = project.autonomy;
  if (!grant) return;
  const moved = !path || local.autonomyRoot !== path;
  const inherited = grant.inherit;
  if (grant.enabled) {
    for (const key of autonomyKeys) grant[key] &&= global?.[key] === true;
    if (!project.enabled || moved || (inherited && !inheritedAutonomy(grant)))
      grant.enabled = false;
  }
  if (!grant.enabled) {
    if (inherited || (moved && local.autonomyRoot)) revokeScope(project);
    grant.inherit = false;
    delete local.autonomyRoot;
  }
}

function saveProfile(db: DatabaseSync, id: string, current: Local) {
  const scope = (p: Local['project']) =>
    JSON.stringify([p.enabled, p.sources, p.discoveryFolders ?? []]);
  const prior = localSettings(db, id);
  const previous = prior.project;
  // Changing a ceiling and restoring the old value must not revive a queued grant.
  if (
    (previous.dailyTeamCalls ?? 0) !== (current.project.dailyTeamCalls ?? 0) ||
    JSON.stringify(previous.autonomy) !== JSON.stringify(current.project.autonomy) ||
    prior.autonomyRoot !== current.autonomyRoot
  )
    db.prepare('UPDATE projects SET version=version+1 WHERE id=?').run(id);
  if (scope(previous) !== scope(current.project)) {
    db.prepare(
      'DELETE FROM memory_proposals WHERE runId IN (SELECT r.id FROM runs r JOIN posts p ON p.id=r.postId WHERE p.projectId=?)',
    ).run(id);
    db.prepare(
      'UPDATE project_knowledge SET snapshot=NULL,revision=revision+1 WHERE projectId=?',
    ).run(id);
    db.prepare(
      'UPDATE project_memory SET evidence=NULL,shareAI=0 WHERE projectId=? AND sourcePostId IS NOT NULL',
    ).run(id);
  }
  db.prepare(
    'INSERT INTO ai_profiles(projectId,data) VALUES(?,?) ON CONFLICT(projectId) DO UPDATE SET data=excluded.data',
  ).run(id, JSON.stringify(current));
  db.prepare("INSERT INTO events(projectId,kind,createdAt) VALUES(?,'project.changed',?)").run(
    id,
    new Date().toISOString(),
  );
}

function persistSettings(
  db: DatabaseSync,
  id: string,
  key: string,
  hash: string,
  shared: AiGlobalSettings,
  current?: Local,
) {
  shared.version++;
  if (
    !id &&
    JSON.stringify(globalAiSettings(db).system.autonomy) !== JSON.stringify(shared.system.autonomy)
  ) {
    // Narrow existing grants atomically. Raising a ceiling later never restores them.
    for (const row of db
      .prepare(
        "SELECT projectId, data, json_extract(folder,'$.path') AS path FROM ai_profiles JOIN projects ON projects.id=projectId WHERE json_type(data,'$.project.autonomy.enabled')='true'",
      )
      .all()) {
      const local: Local = JSON.parse(String(row.data));
      const previous = JSON.stringify(local.project.autonomy);
      restrictAutonomy(local, shared.system.autonomy, row.path === null ? null : String(row.path));
      if (previous !== JSON.stringify(local.project.autonomy))
        saveProfile(db, String(row.projectId), local);
    }
  }
  db.prepare(
    'INSERT INTO ai_global(id,data) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
  ).run(JSON.stringify(shared));
  if (current) saveProfile(db, id, current);
  db.prepare('INSERT INTO project_commands VALUES(?,?,?)').run(
    key,
    hash,
    JSON.stringify({ projectId: id, version: shared.version }),
  );
}

// Called inside the Store writer transaction. The chat shortcut has no access
// to other project permissions, catalog grants, or unsaved workspace drafts.
export function setDirectorSetting(
  db: DatabaseSync,
  projectId: string,
  key: string,
  body: unknown,
) {
  const { version, enabled } = fields(body, ['version', 'enabled']);
  if (!Number.isSafeInteger(version) || typeof enabled !== 'boolean')
    reject('AI 기술이사 대화 설정을 확인해 주세요.');
  if (projectInfo(db, projectId).archived)
    reject('보관된 프로젝트는 설정을 변경할 수 없습니다.', 409);
  const hash = createHash('sha256')
    .update(JSON.stringify(['office.ai', 'director-setting', projectId, version, enabled]))
    .digest('hex');
  const shared = globalAiSettings(db);
  const current = localSettings(db, projectId);
  if (!existing(db, key, hash)) {
    if (shared.version !== version)
      reject('AI 작업 환경이 변경됐습니다. 최신 설정을 다시 확인해 주세요.', 409);
    current.project.directorEnabled = enabled;
    persistSettings(db, projectId, key, hash, shared, current);
  }
  return { version: shared.version, enabled: current.project.directorEnabled === true };
}

function choices(inventory: Inventory | null, id: string) {
  return new Set(
    inventory?.items.flatMap((item) =>
      (item.projectId !== undefined && item.projectId !== id) ||
      (item.kind === 'skill' && skillProblem(item))
        ? []
        : [item.id, ...(item.tools ?? []).map((name) => item.id + '#' + name)],
    ),
  );
}

function allowed(selected: string[], old: string[], available: Set<string>) {
  if (selected.some((c) => !old.includes(c) && !available.has(c)))
    reject('도구 목록에서 사용 가능 여부를 확인하고 다시 선택해 주세요.', 409);
}

// A manual-only grant requires a separate, explicit selection at save time.
// It can never satisfy an employee's optional or required skill assignment.
function includeManual(
  available: Set<string>,
  inventory: Inventory | null,
  id: string,
  manual: unknown,
  common?: string[],
) {
  if (manual === undefined) return available;
  const choices = new Set(available);
  const ids = new Set(list(manual, catalogLimits.allow));
  for (const item of inventory?.items ?? []) {
    if (!ids.has(item.id) || !canRunSkill(item) || !skillProblem(item)) continue;
    if (item.projectId ? item.projectId !== id : common && !common.includes(item.id)) continue;
    choices.add(item.id);
  }
  return choices;
}

function discoverGlobal(providers: Providers): Inventory {
  const scan = providers.scan('', null);
  const items = scan.items.filter((item) => item.projectId === undefined && item.id !== inboxId);
  items.unshift({
    id: inboxId,
    kind: 'mcp',
    source: productName,
    name: '직원 인계함',
    description:
      '이 작업에 전달된 인계문 한 건만 읽습니다. 별도 인증과 네트워크 연결이 필요 없습니다.',
    enabled: true,
    version: '1',
    tools: ['office_inbox'],
  });
  return { ...scan, items, guides: [], providers: providers.availability?.() };
}

export async function configureAi(
  db: DatabaseSync,
  transaction: <T>(work: () => T) => T,
  providers: Providers,
  id: string,
  key: string,
  action: AiAction,
  body: unknown,
): Promise<AiSettingsData | AiGlobalSettings> {
  // Only the dedicated global routes supply the empty project ID.
  const global = id === '';
  if (!global && action !== 'save' && action !== 'discover')
    reject('전역 설정에서 연결을 확인해 주세요.', 404);
  const raw = fields(
    body,
    action === 'mcp'
      ? ['version', 'verify', 'endpoint']
      : action !== 'save'
        ? ['version']
        : global
          ? ['version', 'system', 'add', 'remove', 'manual']
          : ['version', 'project', 'members', 'manual'],
  );
  if (
    global &&
    action === 'save' &&
    (('manual' in raw && !('system' in raw)) ||
      Object.keys(raw).filter((k) => k !== 'version' && k !== 'manual').length !== 1)
  )
    reject('전역 설정 저장과 도구 추가·삭제는 한 번에 하나씩 진행하세요.');
  const hash = createHash('sha256')
    .update(JSON.stringify(['office.ai', action, id, raw]))
    .digest('hex');
  const read = () => (global ? globalAiSettings(db) : aiSettings(db, id));
  const check = () => {
    const info = global ? null : projectInfo(db, id);
    if (info?.archived) reject('보관된 프로젝트는 설정을 변경할 수 없습니다.', 409);
    const shared = globalAiSettings(db);
    if (shared.version !== raw.version)
      reject('AI 작업 환경이 변경됐습니다. 최신 설정을 다시 확인해 주세요.', 409);
    return { info, shared };
  };
  if (existing(db, key, hash)) return read();
  const { info, shared } = check();
  const previous = shared.inventory;
  let current: Local | undefined;
  let outdated: Set<string> | undefined;
  let additions: ReturnType<typeof parseToolImport> | undefined;

  // No filesystem or process work while holding the database writer lock.
  if (!info) {
    if (action === 'mcp')
      outdated = await verifyMcp(db, shared.inventory, raw.verify, raw.endpoint);
    else if (action === 'connect') shared.connection = await providers.connect();
    else if (action === 'login' || action === 'logout') {
      if (!providers.account) reject('이 실행 환경에서는 계정 설정을 변경할 수 없습니다.');
      if (
        db
          .prepare(
            "SELECT 1 FROM runs WHERE closedAt IS NULL AND status IN ('queued','running','cancelling') AND json_extract(settings,'$.live') IS NOT NULL LIMIT 1",
          )
          .get()
      )
        reject('진행 중인 Codex 업무가 끝난 뒤 계정을 변경하세요.', 409);
      shared.connection = await providers.account(action);
    } else if (action === 'discover') {
      const registered = shared.inventory?.items.filter((i) => i.managed) ?? [];
      shared.inventory = discoverGlobal(providers);
      for (const item of registered) {
        if (item.kind !== 'skill') continue;
        try {
          item.skillNeed = inspectSkillText(registeredSkill(db, item));
        } catch (error) {
          if ((error as { statusCode?: number }).statusCode !== 409) throw error;
          item.skillNeed = 'missing';
          shared.inventory.warnings.push('직접 추가한 스킬의 원본이 변경되었거나 삭제됐습니다.');
        }
      }
      shared.inventory.items.unshift(...registered);
    } else if ('add' in raw) {
      additions = parseToolImport(raw.add);
    } else if (!('remove' in raw)) {
      const system = policy(fields(raw.system, policyKeys), shared.system);
      allowed(
        system.allow,
        shared.system.allow,
        includeManual(choices(shared.inventory, id), shared.inventory, id, raw.manual),
      );
      shared.system = system;
    }
  } else {
    current = localSettings(db, id);
    if (action === 'discover') {
      const scan = providers.scan(id, info.path);
      const legacy = shared.inventory?.checkedAt
        ? []
        : (current.inventory?.items.filter((item) => !item.projectId) ?? []);
      reconcileProject(current, {
        ...scan,
        items: [...legacy, ...scan.items.filter((item) => item.projectId === id)],
      });
    } else {
      const draft = validate(
        raw,
        roster(db, id).map((m) => m.role),
        info.path,
        current.project,
      );
      const grant = draft.project.autonomy;
      const prior = current.project.autonomy;
      if (grant) {
        if (grant.enabled) {
          if (
            grant.inherit !== (prior?.inherit ?? false) ||
            autonomyKeys.some((k) => grant[k] && !shared.system.autonomy?.[k])
          )
            reject('프로젝트 자율 개발 권한은 전역 허용 범위 안에서 선택해 주세요.');
          if (!info.path || (prior?.enabled && current.autonomyRoot !== info.path))
            reject(
              '프로젝트 경로가 바뀌었습니다. 자율 개발 권한을 해제한 뒤 다시 설정해 주세요.',
              409,
            );
          current.autonomyRoot = info.path;
        } else {
          // A caller cannot detach a grant from its inherited scope during revocation.
          grant.inherit = prior?.inherit === true;
        }
      }
      const inventory = mergedInventory(id, shared.inventory, current.inventory);
      carryExclusions(inventory, draft);
      const local = choices(inventory, id);
      allowed(
        draft.project.allow,
        current.project.allow,
        includeManual(local, inventory, id, raw.manual, shared.system.allow),
      );
      // Excluding or revoking a blocked item is always possible.
      const skillItems = new Map(
        inventory?.items
          .filter((item) => item.kind === 'skill' && (!item.projectId || item.projectId === id))
          .map((item) => [item.id, item]),
      );
      const skillIds = new Set(skillItems.keys());
      const externalIds = new Set(
        inventory?.items.flatMap(
          (item) => item.verified?.tools.map((t) => item.id + '#' + t.name) ?? [],
        ),
      );
      for (const [role, entry] of Object.entries(draft.members)) {
        if (entry.allow.filter((id) => externalIds.has(id)).length > 4)
          reject('직원 한 명에게는 외부 MCP 도구를 4개까지 지정할 수 있습니다.');
        const before = current.members[role as Role];
        allowed(entry.allow, before?.allow ?? [], local);
        allowed(entry.exclude ?? [], before?.exclude ?? [], skillIds);
        if (entry.exclude?.some((id) => entry.allow.includes(id) || entry.required.includes(id)))
          reject('한 직원의 스킬을 사용 안 함과 사용 허용으로 동시에 설정할 수 없습니다.');
        allowed(
          entry.required,
          before?.required ?? [],
          new Set(entry.allow.filter((key) => local.has(key) && skillIds.has(key))),
        );
        const requiredNames = new Map<string, string>();
        for (const key of entry.required) {
          const skill = skillItems.get(key);
          if (!skill) continue;
          const name = skillKey(skill);
          const other = requiredNames.get(name);
          if (other && !(before?.required.includes(other) && before.required.includes(key)))
            reject(
              '같은 이름의 스킬을 여러 개 항상 사용할 수 없습니다. 출처를 확인하고 하나만 선택하세요.',
              409,
            );
          requiredNames.set(name, key);
        }
      }
      const values = validateMcpValues(inventory, draft.project.allow, draft.mcpValues);
      current.project = {
        ...draft.project,
        ...(Object.keys(values).length && { mcpValues: values }),
      };
      current.members = draft.members;
      restrictAutonomy(current, shared.system.autonomy, info.path);
    }
  }
  return transaction(() => {
    if (existing(db, key, hash)) return read();
    if (check().info?.version !== info?.version)
      reject('프로젝트가 변경됐습니다. 최신 설정을 다시 확인해 주세요.', 409);
    if (global && action === 'discover') reconcileGlobal(db, shared, previous);
    if (action === 'save' && (current || 'system' in raw))
      pruneResolvedChanges(db, shared, id, current);
    if (outdated) clearToolGrants(db, shared, outdated);
    if (additions) registerTool(db, shared, additions);
    if ('remove' in raw) unregisterTool(db, shared, raw.remove);
    persistSettings(db, id, key, hash, shared, current);
    return read();
  });
}
