import { runText as tr } from './responseLanguage.ts';
import { automaticGoal, ownerGoal, type GoalLoop } from './goalLoop.ts';
import { type stageRoutes, staffCapabilities, type Routing } from './teamRouting.ts';
import type { ciRevision } from './ciRevision.ts';
import { parallelTeam } from '../../packages/contracts/index.ts';
import type {
  FlowEvent,
  FlowRoute,
  LiveChoice,
  Mode,
  Member,
  Role,
  RunSettings,
} from '../../packages/contracts/index.ts';
import {
  effectiveAutonomy,
  instructionOnly,
  type AiSettingsData,
  type CatalogItem,
} from '../../packages/contracts/ai.ts';
import { choose } from './analysisPolicy.ts';
import { Development } from './development.ts';
import type { assignedLookups, readAssignedTool } from './mcpPolicy.ts';
import { selectSources } from './sourceSelection.ts';
import type { IndexContext } from './knowledgeIndex.ts';
import type { Advisory } from './teamContext.ts';
import type { DomainScope } from './domainContext.ts';
import { readSkill } from './inventory.ts';
import { sensitive } from './inventory-files.ts';
import { automationCandidate, diagnoseSkill } from '../../packages/contracts/skillAvailability.ts';
import type { SkillFormat } from '../../packages/contracts/skillRun.ts';
import type { DocumentRequest } from './teamSkillTools.ts';
import { inspectSkillText } from '../../packages/contracts/skillRequirements.ts';
import type { runCodex } from './codex.ts';
import { reject } from './projects.ts';

export type Runner = (
  input: Parameters<typeof runCodex>[0],
) => Promise<{ text: string; model?: string; effort?: string; tokens?: number }>;
export type Tick = Omit<FlowEvent, 'createdAt' | 'seq' | 'status'> & {
  wire?: { kind: 'thread' | 'turn'; id: string; node: string };
  // Private to the queue. Never include candidate text or fingerprints in FlowEvent.
  memoryProposal?: { text: string; files: [string, string][] };
};
export interface Ticket {
  round?: number;
  mode?: Mode;
  id: string;
  postId: string;
  projectId: string;
  title: string;
  instruction: string;
  settings: RunSettings & { live: LiveChoice & { stamp: string }; ciRepair?: string };
}
export interface Dependencies {
  indexContext?: IndexContext;
  advisory?: (task: string, paths: string[]) => Advisory[];
  goalLoop?: GoalLoop;
  revision?: ReturnType<typeof ciRevision>;
  allowRepair?: boolean;
  verifyRepair?: (base: string | undefined, baseline: string) => void;
  scope?: DomainScope;
  routing?: Routing;
  images?: string[];
  saveDocument?: (input: DocumentRequest) => Promise<{ path: string }>;
  withSlot?: <T>(run: () => Promise<T>) => Promise<T>;
  data: AiSettingsData;
  inventoryHome?: string;
  registeredSkill: (item: CatalogItem) => string;
  lookup: (
    entry: ReturnType<typeof assignedLookups>[number],
  ) => ReturnType<typeof readAssignedTool>;
  workspace?: string;
  root: string;
  runner: Runner;
  signal: AbortSignal;
  publish: (step: Tick, evidence?: Record<string, string>) => void;
  check: () => void;
}

export type TeamSession = ReturnType<typeof prepareTeam>;

// One execution owns the call budget, checked inputs and accumulated evidence.
// Parallel turns share this state, but keep their individual attempt data private.
export function prepareTeam(ticket: Ticket, deps: Dependencies) {
  const started = Date.now();
  const { projectId, title, instruction, settings } = ticket;
  const { data, root, publish, runner, check, signal } = deps;
  const { members, criteria, restrictions, workflow, live } = settings;
  // The planner and automatic team both budget for one lead turn. Deduct any
  // rejected attempt before allocating workers, optional tools and QA.

  // The owner can reserve an independent acceptance turn before any edits.
  const qaFirst =
    ticket.mode === 'development' &&
    live.auto === true &&
    /(?:^|\s)\[qa-first\](?=\s|$)/i.test(restrictions ?? '');
  if (qaFirst && live.turns < 4)
    reject('사전 QA에는 기술이사·검사 설계·개발·독립 검토를 위한 호출 4회 이상이 필요합니다.', 409);
  const budget = {
    count: 0,
    totals: [] as number[],
    reserved: 0,
    extras: 0,
    teamTurns: live.turns - Number(qaFirst),
  };
  const loop = automaticGoal(settings, deps.goalLoop, () => ({
    calls: budget.count,
    ...(budget.totals.length === budget.count && {
      tokens: budget.totals.reduce((a, b) => a + b, 0),
    }),
  }));
  const attachedGoal = ownerGoal(settings.goal, instruction);
  const scope = deps.scope;
  if (
    scope &&
    (scope.domain.projectId !== projectId || !scope.domain.share || scope.domain.archived)
  )
    reject('도메인 공유 설정을 확인하세요.', 409);
  const preferred = new Set(scope?.domain.roles);
  const skillHints = scope?.domain.skills;
  const actor = (role: Role): Member =>
    members.find((m) => m.role === role && m.active && m.projectId === projectId) ??
    reject('배정 가능한 직원을 확인해 주세요.', 409);
  const develop = ticket.mode === 'development';
  const auto = live.auto === true;
  const autonomy = auto ? effectiveAutonomy(data) : undefined;
  const routing = auto && scope ? deps.routing : undefined;
  const findChannel = (route?: FlowRoute) =>
    routing?.options.find((o) => o.route.boardId === route?.boardId);
  const dual = !auto && parallelTeam(live.turns);
  const candidates = members
    .filter((m) => m.active && m.projectId === projectId && m.role !== 'lead' && m.role !== 'qa')
    .map((m) => m.role)
    .sort((a, b) => Number(preferred.has(b)) - Number(preferred.has(a)));
  const task = [title, instruction, attachedGoal, criteria, workflow].filter(Boolean).join(' ');
  // The original title is still useful context, but cannot request a
  // second search, document or review on a later follow-up.
  const toolTitle = (ticket.round ?? 1) > 1 ? '' : title;
  const ownerTask = [toolTitle, instruction, criteria].join(' ');
  // A single-channel autonomous team also needs to exclude staff whose
  // required skills or preferred model are unavailable before dispatch.
  const capabilities =
    routing || autonomy
      ? staffCapabilities(data, candidates.map(actor), task, ownerTask)
      : undefined;
  const assistants = capabilities?.map((c) => c.role) ?? candidates;
  const roles = develop
    ? assistants.filter((role) => role === 'dev' || role === 'front')
    : assistants;
  const automation =
    data.project.autoSkills && data.project.enabled ? data.project.skillAutomation : undefined;
  const noFiles = instructionOnly(data.project);
  if (noFiles && sensitive([title, instruction].join('\n')))
    reject('지시 또는 자료에 민감값이 감지돼 실행하지 않았습니다.');
  const images = deps.images ?? [];
  if (noFiles && develop) reject('개발에는 공유할 소스 파일이 필요합니다.', 409);
  if ((images.length && !automation?.media) || (live.framesId && !images.length))
    reject('첨부 장면의 전송 권한과 유효 시간을 다시 확인하세요.', 409);
  const lead = actor('lead'),
    qa = actor('qa');
  if (!roles.length)
    reject(
      develop ? '개발 담당자를 활성화해 주세요.' : '분석할 수 있는 직원을 활성화해 주세요.',
      409,
    );
  const { paths, sources, guides, baseline, preview } = noFiles
    ? {
        paths: [] as string[],
        sources: [
          { path: '업무지시', text: '업무 제목 · ' + title + '\n요청 내용 · ' + instruction },
        ],
        guides: [],
        baseline: '',
        preview: undefined,
      }
    : selectSources(
        root,
        data,
        title,
        instruction,
        live.excluded,
        scope?.domain.paths,
        deps.indexContext,
      );
  if (preview?.stamp !== live.sourceStamp)
    reject(
      '미리보기 이후 전송 대상이나 내용이 바뀌었습니다. 최신 파일을 확인한 뒤 다시 지시하세요.',
      409,
    );
  const scopeNote = preview
    ? [
        tr('자동 탐색 · 파일 ', 'Selected by discovery · ') +
          paths.length +
          tr('개 선택', '') +
          (preview.truncated ? tr(' (탐색 한도 도달)', ' (discovery limit reached)') : ''),
      ]
    : [];
  const evidence: Record<string, string> = {};
  const reviewFiles = new Set<string>();
  const activity: string[] = [];
  // Both sources must match the approved version again just before transmission.
  const skillText = (item: CatalogItem, role: Role) => {
    const text = item.managed
      ? deps.registeredSkill(item)
      : readSkill(projectId, root, item.id, deps.inventoryHome);
    // Older catalogs have no body hints. Always check the exact, freshly
    // digest-verified instructions before sending them to the model.
    const actual = { ...item, skillNeed: inspectSkillText(text) };
    const diagnosis = diagnoseSkill(actual);
    if (
      !automationCandidate(data, actual) &&
      (diagnosis.status === 'blocked' ||
        (diagnosis.status === 'limited' && !data.members[role]?.allow.includes(item.id)))
    )
      reject('스킬 ‘' + item.name + '’ 사용 범위를 다시 확인하세요. ' + diagnosis.reason, 409);
    return text;
  };
  choose(data, lead, task, false, ownerTask, skillHints);
  const reviewPolicy = choose(data, qa, task, false, ownerTask, skillHints);
  // QA always runs. Catch a changed mandatory file before spending a lead turn.
  for (const s of reviewPolicy.skills) {
    if (data.members.qa?.required.includes(s.id)) skillText(s, 'qa');
  }
  const dev = develop
    ? new Development(
        root,
        deps.workspace ?? reject('개발 작업 공간이 필요합니다.'),
        paths,
        sources,
        !!preview,
        data.project.createFiles ? data.project.discoveryFolders : undefined,
        data.project.localChecks === true || data.project.languageChecks === true
          ? {
              signal,
              check,
              localChecks: data.project.localChecks === true,
              fullVitest: data.project.fullVitest,
              languageChecks: data.project.languageChecks === true,
            }
          : undefined,
        !!loop,
        settings.goal?.criteria,
        data.project.fileOperations === true && !settings.ciRepair,
        data.project.browserChecks === true ? { signal, check } : undefined,
      )
    : undefined;
  const revision = deps.revision?.(paths, assistants, routing, dev?.base);
  if (settings.ciRepair && (!revision || !deps.verifyRepair))
    reject('CI 보완에 필요한 직전 승인 내역을 확인하지 못했습니다.', 409);
  if (revision)
    scopeNote.push(
      tr('이전 CI 보완 · ', 'Follow-up to CI issue · ') +
        revision.category +
        tr(' 분류 참고 · 원격 재검증 전', ' · Pending remote verification'),
    );
  const toolNotes: string[] = [];
  const toolResults: { name: string; text: string }[] = [];
  const leadReferences: typeof toolResults = [];

  return {
    ticket,
    deps,
    started,
    loop,
    attachedGoal,
    qaFirst,
    budget,
    request: { title, instruction, settings, members, criteria, restrictions, workflow, live },
    runtime: { data, root, publish, runner, check, signal },
    scope,
    skillHints,
    actor,
    auto,
    autonomy,
    routing,
    findChannel,
    stages: {} as ReturnType<typeof stageRoutes>,
    dual,
    task,
    toolTitle,
    ownerTask,
    capabilities,
    assistants,
    roles,
    automation,
    noFiles,
    images,
    lead,
    qa,
    paths,
    sources,
    guides,
    baseline,
    preview,
    reviewFiles,
    skillText,
    dev,
    revision,
    report: { scopeNote, evidence, activity, qaManifest: 0, omitted: false, mcpCalls: 0 },
    tools: {
      toolNotes,
      toolResults,
      leadReferences,
      documentFormat: undefined as SkillFormat | undefined,
    },
  };
}
