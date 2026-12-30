import { t as tr } from './i18n.ts';
import type { Execution } from './execution.ts';

// The server checks GitHub and compares versions. It never chooses a link for the client.
export const downloads = 'https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest';
export type Update =
  | { status: 'current' }
  | { status: 'available'; latestVersion: string }
  | { status: 'unavailable' };

export function updateStatus(
  local: boolean,
  internet: boolean,
  { data, isFetching, isError }: { data?: Update; isFetching: boolean; isError: boolean },
) {
  if (!local) return tr('desk.connectingToTheApp');
  if (!internet) return tr('desk.offlineReconnectToCheckForUpdates');
  if (isFetching) return tr('desk.checkingForUpdates');
  if (isError || data?.status === 'unavailable') return tr('desk.updateCheckFailedTryAgainLater');
  if (data?.status === 'available')
    return tr('desk.updateV') + data.latestVersion + tr('desk.available2');
  if (data?.status === 'current') return tr('desk.youreUpToDate');
  return tr('desk.checkForUpdatesManually');
}

function readUpdate(result: unknown): Update {
  if (result && typeof result === 'object' && 'status' in result) {
    if (result.status === 'current') return { status: 'current' };
    if (
      result.status === 'available' &&
      'latestVersion' in result &&
      typeof result.latestVersion === 'string' &&
      /^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/.test(result.latestVersion)
    )
      return { status: 'available', latestVersion: result.latestVersion };
  }
  return { status: 'unavailable' };
}

export function updateQuery(
  execution: Execution,
  connected: boolean,
  request: (signal: AbortSignal) => Promise<unknown>,
) {
  return {
    queryKey: ['updates'] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }) => readUpdate(await request(signal)),
    enabled: connected && execution === 'codex',
    // Enabling the observer after reconnect performs a single check. A demo only checks on click.
    staleTime: 0,
    networkMode: 'always' as const,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    refetchInterval: 6 * 60 * 60 * 1000,
    refetchIntervalInBackground: true,
  };
}
