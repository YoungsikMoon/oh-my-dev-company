import { useLayoutEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { client } from './api';
import App from './App';
import './office.css';
import './workspace.css';

import './desk.css';
import './domainTree.css';
function Office() {
  const [dark, setDark] = useState(() => {
    try {
      const mode = localStorage.getItem('office.theme');
      if (mode === 'light' || mode === 'dark') return mode === 'dark';
    } catch {}
    return matchMedia('(prefers-color-scheme: dark)').matches;
  });
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    try {
      localStorage.setItem('office.theme', dark ? 'dark' : 'light');
    } catch {}
  }, [dark]);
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
  return (
    <ThemeProvider theme={theme}>
      <QueryClientProvider client={client}>
        <App dark={dark} toggleTheme={() => setDark(!dark)} />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Office />);
