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
  if (!local) return '앱과 연결하는 중입니다.';
  if (!internet) return '오프라인입니다. 인터넷 연결 후 확인하세요.';
  if (isFetching) return '최신 버전을 확인하고 있습니다.';
  if (isError || data?.status === 'unavailable')
    return '최신 버전을 확인하지 못했습니다. 잠시 후 다시 시도하세요.';
  if (data?.status === 'available') return '새 버전 v' + data.latestVersion + ' 출시';
  if (data?.status === 'current') return '최신 버전을 사용하고 있습니다.';
  return '업데이트를 수동으로 확인할 수 있습니다.';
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
