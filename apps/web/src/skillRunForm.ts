import type {
  AiGlobalSettings,
  AiSettingsData,
  CatalogItem,
} from '../../../packages/contracts/ai.ts';
import { canRunSkill, skillLookups, skillPlan } from '../../../packages/contracts/skillRun.ts';
import { runLimits, type Frame } from './skillRunFiles.ts';

export type RunContext = {
  item: CatalogItem;
  data: AiGlobalSettings | AiSettingsData;
  projectId?: string;
};

export type RunInput = {
  instruction: string;
  material: string;
  frames: Frame[];
  web: boolean;
  team: boolean;
  lookup: string;
};

export function initialInput(item: CatalogItem, material = ''): RunInput {
  return {
    instruction: '',
    material,
    frames: [],
    web: false,
    team: skillPlan(item).mode === 'agents',
    lookup: '',
  };
}

export function runGate({ item, data, projectId }: RunContext) {
  if (
    !canRunSkill(item) ||
    (item.projectId ? item.projectId !== projectId : !data.system.allow.includes(item.id)) ||
    (projectId && (!('project' in data) || !data.project.allow.includes(item.id)))
  )
    return '스킬 출처와 저장된 허용 설정을 확인한 뒤 다시 열어 주세요.';
  if (projectId && 'project' in data && !data.project.enabled)
    return '이 프로젝트의 Codex 자료 전송이 꺼져 있습니다. 실행하려면 AI 작업 환경에서 자료 전송을 허용하세요. 자료만 내보내기는 지금도 가능합니다.';
  if (!data.connection?.ready || data.connection.login !== 'chatgpt')
    return '전역 설정에서 ChatGPT에 로그인하고 연결을 확인하세요. 자료만 내보내기는 지금도 가능합니다.';
  return '';
}

// Construct an allow-listed body only. In particular, never include file or path
// metadata, a server URL, saved lookup values, member policies or a raw upload.
export function runBody(ctx: RunContext, input: RunInput) {
  const { item, data, projectId } = ctx;
  const { instruction, material, frames, web, team, lookup } = input;
  const plan = skillPlan(item);
  const problem = runGate(ctx);
  if (problem) throw new Error(problem);
  if (!instruction.trim() || instruction.length > runLimits.instruction)
    throw new Error('요청 내용을 4,000자 이내로 입력해 주세요.');
  if (material.length > runLimits.material)
    throw new Error('참고 자료를 30,000자 이내로 줄여 주세요.');
  if (plan.mode === 'media' && !frames.length && !material.trim())
    throw new Error('분석할 영상이나 이미지를 추가하거나 참고 자료에 자막을 넣어 주세요.');
  if (plan.web && !web) throw new Error('웹 조사를 하려면 이번 요청의 웹 검색을 허용해 주세요.');
  if (lookup && (!projectId || !skillLookups(data).some((option) => option.id === lookup)))
    throw new Error('허용한 조회가 변경되었습니다. 다시 선택해 주세요.');
  const images = frames.map((frame) => frame.url);
  if (
    images.length > runLimits.frames ||
    images.some((url) => !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/u.test(url)) ||
    images.reduce((n, url) => n + url.length, 0) > runLimits.dataUrls
  )
    throw new Error('전송할 이미지가 잘못됐거나 합계 2MB를 넘습니다. 다시 선택해 주세요.');
  return {
    version: data.version,
    id: item.id,
    instruction,
    material,
    images,
    web,
    team,
    ...(projectId ? { projectId } : {}),
    ...(lookup ? { lookup } : {}),
  };
}
