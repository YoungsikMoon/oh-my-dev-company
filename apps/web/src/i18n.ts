import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import ko_ade from './locales/ko/ade.json' with { type: 'json' };
import ko_common from './locales/ko/common.json' with { type: 'json' };
import ko_desk from './locales/ko/desk.json' with { type: 'json' };
import ko_projects from './locales/ko/projects.json' with { type: 'json' };
import ko_tasks from './locales/ko/tasks.json' with { type: 'json' };
import ko_chat from './locales/ko/chat.json' with { type: 'json' };
import ko_workflow from './locales/ko/workflow.json' with { type: 'json' };
import ko_delivery from './locales/ko/delivery.json' with { type: 'json' };
import ko_tools from './locales/ko/tools.json' with { type: 'json' };
import en_ade from './locales/en/ade.json' with { type: 'json' };
import en_common from './locales/en/common.json' with { type: 'json' };
import en_desk from './locales/en/desk.json' with { type: 'json' };
import en_projects from './locales/en/projects.json' with { type: 'json' };
import en_tasks from './locales/en/tasks.json' with { type: 'json' };
import en_chat from './locales/en/chat.json' with { type: 'json' };
import en_workflow from './locales/en/workflow.json' with { type: 'json' };
import en_delivery from './locales/en/delivery.json' with { type: 'json' };
import en_tools from './locales/en/tools.json' with { type: 'json' };
export const resources = {
  ko: {
    translation: {
      ade: ko_ade,
      common: ko_common,
      desk: ko_desk,
      projects: ko_projects,
      tasks: ko_tasks,
      chat: ko_chat,
      workflow: ko_workflow,
      delivery: ko_delivery,
      tools: ko_tools,
    },
  },
  en: {
    translation: {
      ade: en_ade,
      common: en_common,
      desk: en_desk,
      projects: en_projects,
      tasks: en_tasks,
      chat: en_chat,
      workflow: en_workflow,
      delivery: en_delivery,
      tools: en_tools,
    },
  },
};
type Catalog = typeof resources.ko.translation;
type SingularKey<K> = K extends `${infer Base}_other`
  ? Base
  : K extends `${string}_one`
    ? never
    : K;
export type MessageKey = {
  [S in keyof Catalog]: `${S}.${SingularKey<keyof Catalog[S] & string>}`;
}[keyof Catalog];
export type Language = 'ko' | 'en';
export type Display = Language | 'system';
export type AIResponse = Language | 'display' | 'auto';
export type Preferences = { display: Display; ai: AIResponse };
const storageKey = 'office.language.v1';
export function resolveLanguage(choice: Display, system: string): Language {
  return choice === 'system' ? (/^ko(?:-|$)/i.test(system) ? 'ko' : 'en') : choice;
}
export function startupLanguage(
  value: string | null,
  legacy = false,
  sample?: unknown,
): Preferences | undefined {
  // An isolated sample opened from an existing office inherits its explicit language.
  if (sample === 'ko' || sample === 'en') return { display: sample, ai: 'display' };
  try {
    const { display, ai } = JSON.parse(value ?? 'null') ?? {};
    if (['system', 'ko', 'en'].includes(display))
      return { display, ai: ['display', 'auto', 'ko', 'en'].includes(ai) ? ai : 'display' };
  } catch {}
  return legacy ? { display: 'ko', ai: 'display' } : undefined;
}
export function readLanguage(value: string | null, legacy = false): Preferences {
  return startupLanguage(value, legacy) ?? { display: 'system', ai: 'display' };
}
function initial(): Preferences | undefined {
  if (typeof window === 'undefined') return readLanguage(null, true);
  const sample = (window as Window & { __omdcSampleLanguage?: unknown }).__omdcSampleLanguage;
  try {
    return startupLanguage(
      localStorage.getItem(storageKey),
      !!(localStorage.getItem('office.theme') || localStorage.getItem('office.layout.v1')),
      sample,
    );
  } catch {
    return startupLanguage(null, false, sample);
  }
}
const known = initial();
export const checkLanguageOnLaunch = !known;
let choices = known ?? readLanguage(null);
export const preferences = () => choices;
const systemLanguage = () =>
  typeof window === 'undefined' ? 'ko' : (window.navigator?.language ?? 'en');
export const i18n = createInstance();
void i18n.use(initReactI18next).init({
  resources,
  lng: resolveLanguage(choices.display, systemLanguage()),
  fallbackLng: 'en',
  supportedLngs: ['ko', 'en'],
  initAsync: false,
  interpolation: { escapeValue: false, skipOnVariables: true },
  returnEmptyString: false,
});
export function language(): Language {
  return i18n.language === 'en' ? 'en' : 'ko';
}
export function locale() {
  return language() === 'ko' ? 'ko-KR' : 'en-US';
}
export function t(key: MessageKey, values: Record<string, unknown> = {}): string {
  // Limit input to text substitutions; never interpret user text as translation options.
  const result = i18n.t(key, {
    replace: values,
    ...(typeof values.count === 'number' ? { count: values.count } : {}),
    defaultValue: '—',
  });
  return typeof result === 'string' ? result : '—';
}
// Compact metrics already have a label. Korean also uses a classifier after the value.
export function counter(unit: 'items' | 'entries' | 'times' | 'turns' | 'people') {
  if (language() === 'en') return '';
  return t(
    (
      {
        items: 'chat.items',
        entries: 'projects.entries',
        times: 'workflow.times',
        turns: 'workflow.turns',
        people: 'workflow.people',
      } as const
    )[unit],
  );
}
export function requestLanguage() {
  return { display: language(), ai: choices.ai };
}
export function languageHeaders(policy = requestLanguage()) {
  return {
    'X-OMDC-Language': policy.display === 'en' ? 'en' : 'ko',
    'X-OMDC-AI-Language': ['ko', 'en', 'auto'].includes(policy.ai) ? policy.ai : 'display',
  };
}
export function setPreferences(next: Preferences) {
  choices = next;
  const lang = resolveLanguage(next.display, systemLanguage());
  if (lang !== language()) void i18n.changeLanguage(lang);
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}
export function onSystemLanguage() {
  if (choices.display === 'system')
    void i18n.changeLanguage(resolveLanguage('system', systemLanguage()));
}
