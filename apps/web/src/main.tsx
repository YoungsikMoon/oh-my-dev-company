import { useLayoutEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useTranslation } from 'react-i18next';
import { i18n, language, onSystemLanguage, t } from './i18n.ts';
import { QueryClientProvider } from '@tanstack/react-query';
import { Snackbar } from '@mui/material';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { client } from './api';
import App from './App';
import { LanguageWelcome, useStartupLanguage } from './LanguageWelcome';
import './office.css';
import './workspace.css';

import './desk.css';
import './domainTree.css';
function Office() {
  useTranslation(undefined, { i18n });
  const lang = language();
  const start = useStartupLanguage();
  const ready = start.phase === 'ready' || start.phase === 'temporary';
  useLayoutEffect(() => {
    document.documentElement.lang = lang;
    document.title = t('common.appTitle');
    window.addEventListener('languagechange', onSystemLanguage);
    return () => window.removeEventListener('languagechange', onSystemLanguage);
  }, [lang]);
  const [dark, setDark] = useState(() => {
    try {
      const mode = localStorage.getItem('office.theme');
      if (mode === 'light' || mode === 'dark') return mode === 'dark';
    } catch {}
    return matchMedia('(prefers-color-scheme: dark)').matches;
  });
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    // A theme is a legacy profile marker. Do not create it before a choice on a fresh install.
    if (!ready) return;
    try {
      localStorage.setItem('office.theme', dark ? 'dark' : 'light');
    } catch {}
  }, [dark, ready]);
  const theme = useMemo(
    () =>
      createTheme({
        typography: { fontFamily: 'Pretendard, "Malgun Gothic", system-ui, sans-serif' },
        palette: {
          mode: dark ? 'dark' : 'light',
          primary: { main: dark ? '#b2aaff' : '#5045d5' },
          background: { paper: dark ? '#202124' : '#fff' },
        },
        shape: { borderRadius: 9 },
      }),
    [dark],
  );
  if (!ready) return <LanguageWelcome {...start} />;
  return (
    <ThemeProvider theme={theme}>
      <QueryClientProvider client={client}>
        <App dark={dark} toggleTheme={() => setDark(!dark)} />
        <Snackbar
          open={start.phase === 'temporary'}
          autoHideDuration={7000}
          onClose={start.dismiss}
          message={t('common.storageError')}
        />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Office />);
