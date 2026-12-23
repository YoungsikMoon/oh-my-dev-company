import type { AiSettingsData, AiConnection } from '../../../packages/contracts/ai.ts';
import {
  autoSkill,
  automationCandidate,
  preferredSkills,
  skillKey,
} from '../../../packages/contracts/skillAvailability.ts';
import type { Project, Role } from '../../../packages/contracts/index.ts';
import { startForm } from './newTaskForm.ts';
import { activeBoards } from './domainView.ts';
import { extendedSkills } from './skillOffer.ts';

export type AiPage = 'start' | 'team' | 'tools' | 'advanced';
export type AiDrafts = Map<string, AiSettingsData>;

export function connectionReady(connection?: AiConnection | null) {
  return !!connection?.ready && connection.login === 'chatgpt';
}
export function sourcesOf(text: string[]) {
  return [...new Set(text.map((line) => line.trim().replaceAll('\\', '/')).filter(Boolean))];
}
export function hasFiles(policy: AiSettingsData['project']) {
  return !!(sourcesOf(policy.sources).length || sourcesOf(policy.discoveryFolders ?? []).length);
}
export function hasSources(policy: AiSettingsData['project']) {
  return policy.enabled && (hasFiles(policy) || extendedSkills(policy));
}
export const instructionExample =
  '신규 고객 문의를 접수하고 담당자에게 전달하는 절차를 한 페이지로 정리해 주세요. 단계별 담당자와 확인 항목을 표로 작성해 주세요.';
export function analysisExample(project: Project, withoutFiles = false) {
  const boards = activeBoards(project);
  const board = boards.find((b) => b.workflow === 'general') ?? boards[0];
  const form = startForm([project], project.id, board?.id);
  if (!form.boardId) return;
  return {
    ...form,
    mode: 'analysis' as const,
    workflow: 'general' as const,
    title: withoutFiles ? '고객 문의 대응 절차' : '프로젝트 시작 안내',
    instruction: withoutFiles
      ? instructionExample
      : '선택한 문서를 읽고 프로젝트의 목적과 처음 실행하는 방법을 요약해 주세요. 문서에 없는 정보는 확인이 필요하다고 표시해 주세요.',
  };
}
export function staffSummary(data: AiSettingsData, role: Role) {
  const own = data.members[role];
  const model = own?.model || data.project.model || data.system.model;
  const allowed = new Set(data.project.allow);
  const global = new Set(data.system.allow);
  const preferred = preferredSkills(data, role);
  const skills: string[] = [],
    tools: string[] = [];
  for (const item of data.inventory?.items ?? []) {
    if (!allowed.has(item.id) || (!item.projectId && !global.has(item.id))) continue;
    if (
      item.kind === 'skill' &&
      preferred.get(skillKey(item)) === item.id &&
      ((data.project.autoSkills && autoSkill(item)) ||
        automationCandidate(data, item) ||
        own?.allow.includes(item.id))
    )
      skills.push(item.name);
    if (item.kind === 'mcp' && own?.allow.includes(item.id)) {
      for (const tool of item.tools ?? []) {
        const id = item.id + '#' + tool;
        if (global.has(id) && allowed.has(id) && own.allow.includes(id)) tools.push(tool);
      }
    }
  }
  return {
    model: data.connection?.models.find((m) => m.id === model)?.name || model || '자동 선택',
    skills,
    tools,
  };
}
