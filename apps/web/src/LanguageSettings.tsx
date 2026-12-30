import { useState } from 'react';
import {
  preferences,
  setPreferences,
  t,
  type Display,
  type AIResponse,
  type Preferences,
} from './i18n.ts';

export function LanguageSettings() {
  const [current, update] = useState(preferences);
  const [saved, markSaved] = useState(true);
  function change(patch: Partial<Preferences>) {
    const next = { ...current, ...patch };
    update(next);
    markSaved(setPreferences(next));
  }
  return (
    <section className="languages" aria-labelledby="language-heading">
      <h2 id="language-heading">{t('common.language')}</h2>
      <label>
        <strong>{t('common.interfaceLanguage')}</strong>
        <select
          value={current.display}
          aria-describedby="display-note"
          onChange={(event) => change({ display: event.target.value as Display })}
        >
          <option value="system">{t('common.automatic')}</option>
          <option value="ko" lang="ko">
            한국어
          </option>
          <option value="en" lang="en">
            English
          </option>
        </select>
      </label>
      <p id="display-note">
        {t('common.immediate')} {current.display === 'system' && t('common.systemHelp')}
      </p>
      <label>
        <strong>{t('common.aiLanguage')}</strong>
        <select
          value={current.ai}
          aria-describedby="ai-language-note"
          onChange={(event) => change({ ai: event.target.value as AIResponse })}
        >
          <option value="display">{t('common.same')}</option>
          <option value="auto">{t('common.detect')}</option>
          <option value="ko" lang="ko">
            한국어
          </option>
          <option value="en" lang="en">
            English
          </option>
        </select>
      </label>
      <p id="ai-language-note">
        {t('common.aiHelp')} {current.ai === 'auto' && t('common.detectHelp')}
      </p>
      {!saved && <p role="alert">{t('common.storageError')}</p>}
    </section>
  );
}
