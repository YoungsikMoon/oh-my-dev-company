import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Workflow } from 'lucide-react';
import type { AiGlobalSettings } from '../../../packages/contracts/ai.ts';
import { api } from './api';
import { t } from './i18n.ts';
import './autonomyWelcome.css';

// Only the introduction is local. Permission always comes from saved settings.
const seen = 'office.ade.intro.v1';

export function AutonomyWelcome({ open }: { open: () => void }) {
  const [dismissed, dismiss] = useState(() => {
    try {
      return localStorage.getItem(seen) === 'yes';
    } catch {
      return false;
    }
  });
  const settings = useQuery({
    queryKey: ['ai', null],
    queryFn: ({ signal }) => api<AiGlobalSettings>('/ai', { signal }),
    enabled: !dismissed,
  });
  if (dismissed || !settings.data || settings.data.system.autonomy) return null;
  function finish() {
    dismiss(true);
    try {
      localStorage.setItem(seen, 'yes');
    } catch {}
  }
  return (
    <aside className="ade-welcome" aria-label={t('ade.title')}>
      <Workflow size={17} aria-hidden />
      <span>{t('ade.intro')}</span>
      <button
        type="button"
        className="link"
        aria-haspopup="dialog"
        onClick={() => {
          finish();
          open();
        }}
      >
        {t('ade.configure')}
      </button>
      <button type="button" className="plain" onClick={finish}>
        {t('ade.keepManual')}
      </button>
    </aside>
  );
}
