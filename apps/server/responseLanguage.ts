import { AsyncLocalStorage } from 'node:async_hooks';

export type Language = 'ko' | 'en';
export interface LanguagePolicy {
  language: Language;
  aiLanguage: 'auto' | 'display' | Language;
}

// HTTP and native bridge inputs are untrusted. Only these two enum values ever
// reach a model or a persisted execution, never an arbitrary header value.
const policies = new AsyncLocalStorage<LanguagePolicy>();
const legacy: LanguagePolicy = { language: 'ko', aiLanguage: 'display' };
export function withLanguage<T>(language: unknown, aiLanguage: unknown, work: () => T): T {
  return policies.run(
    {
      language: language === 'en' ? 'en' : 'ko',
      aiLanguage:
        aiLanguage === 'en' || aiLanguage === 'ko' || aiLanguage === 'auto'
          ? aiLanguage
          : 'display',
    },
    work,
  );
}
export function displayLanguage() {
  return (policies.getStore() ?? legacy).language;
}

// Only pass owner-authored instructions here. Source files, prior assistant
// replies, tool results, code blocks and attachments cannot change the policy.
function prose(input: string) {
  return input
    .replace(
      /\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)|\x60[^\n\x60]*\x60|^>.*$|https?:\/\/\S+/gim,
      ' ',
    )
    .replace(/(?:^|\s)\S*[\\/]\S*|\b\w+\.(?:tsx?|jsx?|md|py|rs|txt|json)\b/gi, ' ')
    .trim();
}

function requestedLanguage(text: string): Language | undefined {
  let result: Language | undefined;
  const directives =
    /(?:영어|영문|한국어|한글)(?:으)?로\s*(?:답|응답|작성|보고|번역|정리|설명|요약|제공|해|부탁|출력|말|만들|써|적|바꿔|$)|(?:답변|결과물?|보고서|응답|요약|문서|출력)(?:은|는|을|를|언어)?\s*[:：]?\s*(?:영어|영문|한국어|한글)(?:으)?로|\b(?:answer|reply|respond|write|report|deliver|output|summarize|explain|translate|draft|return|please)(?:\s+[\w'-]+){0,5}?\s+(?:in|into)\s+(?:english|korean)\b|\b(?:output|response|answer|report)\s+language\s*[:=]\s*(?:english|korean)\b|^(?:in\s+)?(?:english|korean)(?:\s+please)?[.!]?$/gi;
  for (const m of text.matchAll(directives)) {
    if (
      /\b(?:not|never|don't|do not)\s*$/i.test(text.slice(Math.max(0, m.index - 16), m.index)) ||
      /\b(?:not|never|don't)\b/i.test(m[0]) ||
      /(?:하지\s*마|하지\s*말|하지\s*않|말고)/.test(text.slice(m.index, m.index + m[0].length + 10))
    )
      continue;
    result = /영문|영어|english/i.test(m[0]) ? 'en' : 'ko';
  }
  return result;
}

function detectedLanguage(text: string): Language | undefined {
  const hangul = text.match(/[가-힣]/g)?.length ?? 0;
  const words = text.match(/\b[a-zA-Z]{2,}\b/g)?.filter((word) => /[a-z]/.test(word)) ?? [];
  // Acknowledge technical names embedded in Korean. An ambiguous "OK", a
  // version number or a path by itself keeps the conversation's last language.
  if (hangul >= 2 && hangul >= words.length) return 'ko';
  if (words.length >= 2 && words.length > hangul) return 'en';
  return;
}

export function responseLanguage(input: string | readonly string[] = ''): Language {
  const { language, aiLanguage } = policies.getStore() ?? legacy;
  const turns = typeof input === 'string' ? [input] : input;
  let detected: Language | undefined;
  for (let i = turns.length - 1; i >= 0; --i) {
    const text = prose(turns[i]);
    const requested = requestedLanguage(text);
    if (requested) return requested;
    if (aiLanguage === 'auto') detected ??= detectedLanguage(text);
  }
  return aiLanguage === 'auto'
    ? (detected ?? language)
    : aiLanguage === 'display'
      ? language
      : aiLanguage;
}

// A background worker can execute several rounds concurrently. Restore the
// frozen language on the async chain of this round, including QA and retries.
export function inRunLanguage<T>(frozen: unknown, work: () => T): T {
  const language = frozen === 'en' ? 'en' : 'ko';
  return withLanguage(language, language, work);
}

// Only fixed, server-authored prose belongs here. Never translate an existing
// report, an employee's name, raw evidence or a protocol field after the fact.
export function runText(korean: string, english: string): string {
  return responseLanguage() === 'en' ? english : korean;
}
