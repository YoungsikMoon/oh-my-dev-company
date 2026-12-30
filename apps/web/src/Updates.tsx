import { t as tr } from './i18n.ts';
import { createContext, useContext, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpCircle } from 'lucide-react';
import { productVersion } from '../../../packages/contracts/product.ts';
import { api } from './api';
import type { Execution } from './execution';
import { updateQuery, updateStatus } from './updateCheck';

function watchNetwork(change: () => void) {
  window.addEventListener('online', change);
  window.addEventListener('offline', change);
  return () => {
    window.removeEventListener('online', change);
    window.removeEventListener('offline', change);
  };
}

export function useUpdates(supported: boolean | undefined, local: boolean, execution: Execution) {
  // The loopback task stream can remain connected without Internet access.
  const internet = useSyncExternalStore(watchNetwork, () => navigator.onLine);
  const connected = !!supported && local && internet;
  const query = useQuery(
    updateQuery(execution, connected, (signal) => api('/updates', { signal })),
  );
  const latest = supported && query.data?.status === 'available' ? query.data.latestVersion : null;
  return {
    supported,
    local,
    connected,
    latest,
    checking: query.isFetching,
    status: updateStatus(local, internet, query),
    check: () => {
      if (connected && !query.isFetching) void query.refetch({ cancelRefetch: false });
    },
  };
}

export const UpdateContext = createContext<ReturnType<typeof useUpdates> | null>(null);
export function VersionButton({ open }: { open: () => void }) {
  const latest = useContext(UpdateContext)?.latest;
  return (
    <button
      type="button"
      className="app-version"
      onClick={open}
      title={
        latest ? tr('desk.updateV') + latest + tr('desk.downloadInfo') : tr('desk.aboutAndUpdates')
      }
      aria-label={
        tr('desk.aboutAndUpdatesCurrentV') +
        productVersion +
        (latest ? tr('desk.newV') + latest : '')
      }
      aria-haspopup="dialog"
    >
      v{productVersion}
      {latest && (
        <span>
          <ArrowUpCircle size={14} aria-hidden="true" /> {tr('desk.update')}
        </span>
      )}
    </button>
  );
}
