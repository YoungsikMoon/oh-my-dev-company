import { resources, t, type MessageKey } from './i18n.ts';

// Older event streams store fixed system labels. Match those exact labels only,
// never rewrite event payloads, employee messages, evidence or user-supplied text.
const activityKeys = new Map<string, MessageKey>();
for (const [key, value] of Object.entries(resources.ko.translation.workflow)) {
  if (key.startsWith('activity') && !['activityTime', 'activityHistory'].includes(key))
    activityKeys.set(value, `workflow.${key}` as MessageKey);
}
export function activityLabel(value: string) {
  const key = activityKeys.get(value);
  return key ? t(key) : value;
}
