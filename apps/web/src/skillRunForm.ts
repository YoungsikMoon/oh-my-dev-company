import { t } from './i18n.ts';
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
    return t('tools.checkTheSkillSourceAndSavedPermissions');
  if (projectId && 'project' in data && !data.project.enabled)
    return t('tools.codexSharingIsOffForThisProject');
  if (!data.connection?.ready || data.connection.login !== 'chatgpt')
    return t('tools.signInToChatgptInSettingsAnd');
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
    throw new Error(t('tools.enterARequestUpTo4000'));
  if (material.length > runLimits.material)
    throw new Error(t('tools.shortenReferencesTo30000Characters'));
  if (plan.mode === 'media' && !frames.length && !material.trim())
    throw new Error(t('tools.addAVideoOrImageToAnalyze'));
  if (plan.web && !web) throw new Error(t('tools.allowWebSearchForThisRequestTo'));
  if (lookup && (!projectId || !skillLookups(data).some((option) => option.id === lookup)))
    throw new Error(t('tools.theAllowedQueryChangedSelectItAgain'));
  const images = frames.map((frame) => frame.url);
  if (
    images.length > runLimits.frames ||
    images.some((url) => !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/u.test(url)) ||
    images.reduce((n, url) => n + url.length, 0) > runLimits.dataUrls
  )
    throw new Error(t('tools.invalidImagesOrTotalSizeExceeds2'));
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
