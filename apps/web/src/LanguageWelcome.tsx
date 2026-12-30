import { useEffect, useState } from 'react';
import { ArrowRight, Box } from 'lucide-react';
import { productName } from '../../../packages/contracts/product.ts';
import { api } from './api';
import {
  checkLanguageOnLaunch,
  language,
  resources,
  setPreferences,
  t,
  type Language,
} from './i18n.ts';
import './languageWelcome.css';

type Phase = 'checking' | 'offline' | 'choose' | 'ready' | 'temporary';

// Keep the dashboard unmounted until the user has selected a language. In particular, a
// regular demo session would otherwise create its example data in the system language.
export function useStartupLanguage() {
  const [phase, setPhase] = useState<Phase>(checkLanguageOnLaunch ? 'checking' : 'ready');
  useEffect(() => {
    if (phase !== 'checking') return;
    const controller = new AbortController();
    const { signal } = controller;
    void api<{ legacyProfile?: boolean }>('/session', {
      languageProbe: true,
      signal,
      timeoutMs: 8000,
    })
      .then(({ legacyProfile }) => {
        if (signal.aborted) return;
        if (legacyProfile === true) {
          setPreferences({ display: 'ko', ai: 'display' });
          setPhase('ready');
        } else setPhase('choose');
      })
      .catch(() => {
        if (!signal.aborted) setPhase('offline');
      });
    return () => controller.abort();
  }, [phase]);
  function choose(display: Language) {
    setPhase(setPreferences({ display, ai: 'display' }) ? 'ready' : 'temporary');
  }
  return { phase, choose, retry: () => setPhase('checking'), dismiss: () => setPhase('ready') };
}

export function LanguageWelcome({ phase, choose, retry }: ReturnType<typeof useStartupLanguage>) {
  if (phase === 'checking')
    return (
      <p className="wait" role="status">
        {t('desk.connecting')}
      </p>
    );
  if (phase === 'offline')
    return (
      <div className="problem" role="alert">
        {t('desk.disconnected')}{' '}
        <button className="link" onClick={retry}>
          {t('desk.retry')}
        </button>
      </div>
    );
  const options: Language[] = language() === 'ko' ? ['ko', 'en'] : ['en', 'ko'];
  return (
    <main className="language-welcome" aria-labelledby="choose-language-title">
      <div>
        <div className="language-brand" lang="en">
          <span>
            <Box size={22} aria-hidden />
          </span>
          {productName}
        </div>
        <h1 id="choose-language-title">
          {options.map((lang) => (
            <span key={lang} lang={lang}>
              {resources[lang].translation.common.chooseLanguage}
            </span>
          ))}
        </h1>
        {options.map((lang, i) => (
          <button
            key={lang}
            lang={lang}
            type="button"
            autoFocus={i === 0}
            onClick={() => choose(lang)}
          >
            {lang === 'ko' ? '한국어' : 'English'}
            <ArrowRight size={18} aria-hidden />
          </button>
        ))}
        <p>
          {options.map((lang) => (
            <span key={lang} lang={lang}>
              {resources[lang].translation.common.changeLanguageLater}
            </span>
          ))}
        </p>
      </div>
    </main>
  );
}
