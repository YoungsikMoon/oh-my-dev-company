import {
  catalogSource as sourceOf,
  managedSource,
  inboxId,
  type CatalogItem,
} from '../../../packages/contracts/ai.ts';
import { diagnoseSkill as diagnose } from '../../../packages/contracts/skillAvailability.ts';
import { skillPlan as planFor } from '../../../packages/contracts/skillRun.ts';
import { productName } from '../../../packages/contracts/product.ts';
import { t, language, resources, type MessageKey } from './i18n.ts';

// Existing contracts return Korean system messages without message IDs. Only translate
// known values in their own fields. IDs, grants, free text and server records stay intact.
const defaults = resources.ko.translation.tools;
function messages<K extends keyof typeof defaults>(keys: readonly K[]) {
  const entries = new Map(keys.map((key) => [defaults[key], key]));
  return (value: string) => {
    const key = entries.get(value);
    return key && language() === 'en' ? t(`tools.${key}` as MessageKey) : value;
  };
}
const systemMessage = messages([
  'missingReason',
  'missingAction',
  'textReason',
  'textAction',
  'mcpReason',
  'mcpAction',
  'browserReason',
  'browserAction',
  'figmaReason',
  'figmaAction',
  'videoReason',
  'videoAction',
  'mediaReason',
  'mediaAction',
  'petsReason',
  'petsAction',
  'documentsReason',
  'documentsAction',
  'webReason',
  'webAction',
  'serviceReason',
  'serviceAction',
  'gitReason',
  'gitAction',
  'agentsReason',
  'agentsAction',
  'setupReason',
  'setupAction',
  'shellReason',
  'shellAction',
  'testsReason',
  'testsAction',
  'previewReason',
  'previewAction',
  'lookupReason',
  'lookupAction',
  'contextReason',
  'contextAction',
  'validationReason',
  'validationAction',
  'skillEnableAgain',
  'skillCheckSource',
  'planDocument',
  'documentDescription',
  'tableExample',
  'deckExample',
  'reportExample',
  'planResearch',
  'researchDescription',
  'openaiExample',
  'researchExample',
  'planAgents',
  'agentsDescription',
  'agentsExample',
  'planVideo',
  'videoDescription',
  'videoExample',
  'planFigma',
  'figmaDescription',
  'figmaExample',
  'planGit',
  'gitDescription',
  'gitExample',
  'planBrowser',
  'browserDescription',
  'browserExample',
  'planMedia',
  'mediaDescription',
  'mediaExample',
  'planCode',
  'codeDescription',
  'codeExample',
  'planService',
  'serviceDescription',
  'serviceExample',
  'planGeneral',
  'generalDescription',
  'generalExample',
  'notSkill',
  'skillDisabled',
  'needsMcp',
  'verifySkillSource',
]);
const description = messages([
  'localSkill',
  'localPlugin',
  'localServer',
  'recordedPlugin',
  'customSkill',
  'customPlugin',
  'readonlyServer',
  'unsupportedServer',
]);
export const inventoryWarning = messages([
  'inventoryOmitted',
  'inventoryLinks',
  'inventoryLimit',
  'inventoryModified',
]);
export const featureLabel = messages(['skill', 'mcpServer', 'automaticHooks', 'inventoryApps']);
export const skillLabels = {
  get ready() {
    return t('tools.skillReady');
  },
  get limited() {
    return t('tools.skillLimited');
  },
  get blocked() {
    return t('tools.skillBlocked');
  },
};
export function catalogSource(item: CatalogItem) {
  const source = sourceOf(item);
  return item.managed && source === managedSource
    ? t('tools.localSource', { product: productName })
    : source;
}
export function catalogName(item: CatalogItem) {
  return item.id === inboxId ? t('tools.teamHandoffInbox') : item.name;
}
export function catalogDescription(item: CatalogItem) {
  return item.id === inboxId ? t('tools.inboxDescription') : description(item.description);
}
export function diagnoseSkill(item: CatalogItem) {
  const result = diagnose(item);
  if (language() === 'ko') return result;
  const { reason, action } = result;
  const dependencies = defaults.needsMcp + ' · ';
  return {
    ...result,
    reason: reason.startsWith(dependencies)
      ? t('tools.needsMcp') + ' · ' + reason.slice(dependencies.length)
      : systemMessage(reason),
    action: systemMessage(action),
  };
}
export function skillProblem(item: CatalogItem) {
  const result = diagnoseSkill(item);
  return result.status === 'blocked' ? result.reason : '';
}
export function skillPlan(item: CatalogItem) {
  const plan = planFor(item);
  return {
    ...plan,
    title: systemMessage(plan.title),
    description: systemMessage(plan.description),
    example: systemMessage(plan.example),
  };
}
