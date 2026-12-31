import { useState } from 'react';
import { Copy } from 'lucide-react';
import { t as tr } from './i18n.ts';

export function CommitId({ id }: { id: string }) {
  const [copy, setCopy] = useState<{ id: string; ok: boolean }>();
  return (
    <span className="rd-commit-id">
      <code dir="ltr">{id}</code>
      <button
        type="button"
        className="link"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(id);
            setCopy({ id, ok: true });
          } catch {
            setCopy({ id, ok: false });
          }
        }}
      >
        <Copy size={13} aria-hidden="true" />
        {tr('delivery.copyCommit')}
      </button>
      <span role="status">
        {copy?.id === id && (copy.ok ? tr('chat.copied') : tr('chat.selectAndCopyManually2'))}
      </span>
    </span>
  );
}
