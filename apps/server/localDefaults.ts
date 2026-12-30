import { english } from './english.ts';
import { displayLanguage } from './responseLanguage.ts';

// Only for built-in labels at creation time. Callers must not pass stored
// values, even when a user has chosen a name that looks like a default.
export function builtIn(korean: string, useEnglish = displayLanguage() === 'en'): string {
  return useEnglish && Object.hasOwn(english, korean) ? english[korean] : korean;
}

export function displayText(korean: string, english: string): string {
  return displayLanguage() === 'en' ? english : korean;
}
