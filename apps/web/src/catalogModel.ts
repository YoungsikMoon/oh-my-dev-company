import {
  catalogSource,
  inboxId,
  inboxTool,
  type AiGlobalSettings,
  type AiSettingsData,
  type CatalogItem,
  type McpTool,
} from '../../../packages/contracts/ai.ts';
import {
  autoSkill,
  automationCandidate,
  preferredSkills,
  skillKey,
  skillProblem,
} from '../../../packages/contracts/skillAvailability.ts';
import type { Member, Role } from '../../../packages/contracts/index.ts';
import { skillUse } from './skillChoices.ts';

export type Kind = CatalogItem['kind'];
export type CatalogScope =
  | { scope: 'system'; data: AiGlobalSettings }
  | { scope: 'project' | 'member'; data: AiSettingsData; role: Role };
export const kinds = {
  skill: {
    label: '스킬',
    action: '업무 방법 알려주기',
    description: '반복할 업무의 처리 방법을 적은 지침',
    example: '코드 검토 시 오류의 재현 조건과 수정 방법을 함께 정리합니다.',
  },
  plugin: {
    label: '플러그인',
    action: '기능 묶음 가져오기',
    description: '스킬과 외부 연결 설정을 담은 패키지',
    example: '가져온 묶음에서 필요한 지침과 조회 도구만 골라 허용합니다.',
  },
  mcp: {
    label: 'MCP',
    action: '외부 자료 조회하기',
    description: '외부 서비스에서 정보를 읽는 연결 방식',
    example: '담당 직원에게 허용한 조회 도구로 문서나 이슈 정보를 확인합니다.',
  },
} as const;

export function origin(item: CatalogItem) {
  if (item.id === inboxId) return '앱 내장';
  if (item.managed) return '앱에 추가됨';
  return item.projectId ? '프로젝트에서 발견' : 'PC에서 발견';
}

export function matchesTool(item: CatalogItem, text: string, plugin?: CatalogItem) {
  const kind = kinds[item.kind];
  const words = text.trim().toLocaleLowerCase().split(/\s+/);
  const content = [
    item.name,
    item.description,
    catalogSource(item),
    plugin?.name,
    item.endpoint,
    origin(item),
    kind.action,
    kind.label,
    ...(item.tools ?? []),
    ...(item.features ?? []),
    ...(item.dependencies ?? []),
    ...(item.verified?.tools.map((tool) => tool.description) ?? []),
  ]
    .join(' ')
    .toLocaleLowerCase();
  return words.every((word) => content.includes(word));
}

export function missingFields(tool: McpTool, values?: Record<string, string>) {
  return tool.fields
    .filter(
      (f) => f.required && !(values && Object.hasOwn(values, f.name) && values[f.name].trim()),
    )
    .map((f) => f.name);
}

// Display the same permission boundaries that the worker checks again for every call.
export function permissionIssue(ctx: CatalogScope, item: CatalogItem, id = item.id) {
  if (item.id === inboxId) {
    if (ctx.scope === 'member' && ctx.role === 'lead')
      return '기술이사는 인계함을 사용하지 않습니다.';
    if (item.enabled !== true) return '내장 서버 사용 불가';
  }
  const part = item.kind !== 'mcp' ? '' : id === item.id ? '서버 ' : '도구 ';
  if (ctx.scope !== 'system' && !item.projectId && !ctx.data.system.allow.includes(id))
    return '모든 프로젝트에서 ' + part + '허용 필요';
  if (ctx.scope === 'member' && !ctx.data.project.allow.includes(id))
    return '이 프로젝트에서 ' + part + '허용 필요';
  return '';
}

export function itemIssue(ctx: CatalogScope, item: CatalogItem) {
  if (item.kind === 'plugin')
    return item.managed ? '' : '설치 정보만 확인했습니다. 구성별로 허용하세요.';
  if (item.kind === 'skill') return skillProblem(item) || permissionIssue(ctx, item);
  if (item.id !== inboxId) {
    if (!item.managed) return 'PC의 서버 설정은 실행을 지원하지 않습니다.';
    if (!item.endpoint) return '로컬 명령과 기존 SSE 방식은 등록만 지원합니다.';
    if (!item.verified) return '연결 확인 필요';
    if (!item.verified.tools.length) return '지원하는 읽기 전용 도구가 없습니다.';
  }
  return permissionIssue(ctx, item);
}

export function unsupportedMcp(item: CatalogItem) {
  return (
    item.kind === 'mcp' &&
    item.id !== inboxId &&
    (!item.managed || !item.endpoint || item.verified?.tools.length === 0)
  );
}

export function supportsTool(item: CatalogItem, name: string) {
  if (item.kind !== 'mcp') return false;
  if (item.id === inboxId) return item.enabled === true && item.id + '#' + name === inboxTool;
  return !!(item.managed && item.endpoint && item.verified?.tools.some((t) => t.name === name));
}

export interface CatalogPreferences {
  preferred: Map<string, string>;
  required: Map<string, string[]>;
}

function requiredKeys(data: AiSettingsData, role: Role) {
  const names = new Map<string, string[]>();
  const ids = new Set(data.members[role]?.required);
  if (ids.size)
    for (const item of data.inventory?.items ?? []) {
      if (item.kind !== 'skill' || !ids.has(item.id)) continue;
      const key = skillKey(item);
      names.set(key, [...(names.get(key) ?? []), item.id]);
    }
  return names;
}

export function catalogPreferences(ctx: CatalogScope): CatalogPreferences {
  return {
    preferred:
      ctx.scope === 'system'
        ? new Map()
        : preferredSkills(ctx.data, ctx.scope === 'member' ? ctx.role : undefined),
    required: ctx.scope === 'member' ? requiredKeys(ctx.data, ctx.role) : new Map(),
  };
}

export function catalogState(
  ctx: CatalogScope,
  item: CatalogItem,
  preferences = catalogPreferences(ctx),
) {
  const policy =
    ctx.scope === 'system'
      ? ctx.data.system
      : ctx.scope === 'project'
        ? ctx.data.project
        : ctx.data.members[ctx.role];
  const selected = !!policy?.allow.includes(item.id);
  const skill = item.kind === 'skill';
  const expanded = skill && ctx.scope !== 'system' && automationCandidate(ctx.data, item);
  // A project may use a skill as bounded guidance even if a worker cannot
  // explicitly pin it. Preserve the original checks for mandatory assignments.
  const required = ctx.scope === 'member' && ctx.data.members[ctx.role]?.required.includes(item.id);
  const issue = expanded && !required ? permissionIssue(ctx, item) : itemIssue(ctx, item);
  const key = skill ? skillKey(item) : '';
  const preferred = preferences.preferred.get(key);
  const requiredConflict = !!preferences.required.get(key)?.some((id) => id !== item.id);
  const canInherit =
    skill &&
    ctx.scope !== 'system' &&
    !!ctx.data.project.autoSkills &&
    !issue &&
    (expanded || autoSkill(item)) &&
    (ctx.scope === 'member' || selected);
  const shadowed = !!(
    skill &&
    !issue &&
    preferred &&
    preferred !== item.id &&
    (canInherit || (ctx.scope === 'member' && selected))
  );
  const automatic =
    canInherit &&
    !shadowed &&
    preferred === item.id &&
    (ctx.scope !== 'member' || !selected || !!skillProblem(item));
  const activeTool =
    item.kind === 'mcp' && item.tools?.some((name) => policy?.allow.includes(item.id + '#' + name));
  const usage =
    ctx.scope === 'member' && item.kind === 'skill'
      ? skillUse(ctx.data.members[ctx.role] ?? { allow: [], required: [] }, item.id, automatic)
      : undefined;
  // Keep obsolete explicit selections visible so users can revoke them.
  const chosen = !!(selected || activeTool || (usage && usage !== 'off'));
  let status: string;
  if (unsupportedMcp(item)) status = '지원하지 않음';
  else if (issue) status = chosen ? '설정 확인 필요' : '사용 제한';
  else if (item.kind === 'plugin') status = '개별 기능 확인';
  else if (usage === 'required' && requiredConflict) status = '중복 필수 지정';
  else if (
    shadowed &&
    (selected ||
      (ctx.scope === 'member' && !ctx.data.members[ctx.role]?.exclude?.includes(item.id)))
  )
    status = '다른 출처 우선';
  else if (usage === 'required') status = '항상 사용';
  else if (usage === 'optional') status = automatic ? '자동 선택 후보' : '직원 지정 후보';
  else if (usage === 'off') status = '사용 안 함';
  else if (!selected) status = '허용 필요';
  else if (item.kind === 'mcp') status = activeTool ? '도구 선택됨' : '도구 선택 필요';
  else if (automatic) status = '자동 선택 후보';
  else status = ctx.scope === 'system' ? '공통 허용' : '프로젝트 허용';
  return {
    chosen,
    selected,
    usage,
    issue,
    status,
    automatic,
    canInherit,
    shadowed,
    requiredConflict,
  };
}

export function blockedSkills(data: AiSettingsData, members: Member[]) {
  const items = new Map(data.inventory?.items.map((item) => [item.id, item]));
  return members.flatMap((member) => {
    const policy = data.members[member.role];
    if (!policy || !member.active) return [];
    const required = requiredKeys(data, member.role);
    return policy.required.flatMap((id) => {
      const item = items.get(id);
      const reason = !item
        ? '목록에서 찾을 수 없습니다. 다시 검색하거나 지정을 해제하세요.'
        : skillProblem(item) ||
          (required.get(skillKey(item))?.some((other) => other !== id)
            ? '같은 이름으로 항상 사용할 스킬은 한 출처만 지정하세요.'
            : '') ||
          (item.projectId && item.projectId !== member.projectId
            ? '다른 프로젝트의 스킬입니다.'
            : permissionIssue({ scope: 'member', data, role: member.role }, item)) ||
          (!policy.allow.includes(id) || policy.exclude?.includes(id)
            ? '직원별 사용 설정을 확인하세요.'
            : '');
      return reason ? [{ member, id, item, reason }] : [];
    });
  });
}
