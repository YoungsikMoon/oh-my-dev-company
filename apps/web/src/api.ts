import { t as tr } from './i18n.ts';
import { useEffect, useState, type RefObject } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { languageHeaders, requestLanguage } from './i18n.ts';
import { executionFor, type Execution, type Session } from './execution.ts';
import type { Change, Project, Result } from '../../../packages/contracts/index.ts';

export const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 15000, retry: false, refetchOnWindowFocus: false } },
});
export const base = '/api/v1';
type Payload = Record<string, unknown>;
export class Failure extends Error {
  status: number;
  readonly code?: string;
  readonly params?: Record<string, unknown>;
  readonly diagnostic?: string;
  constructor(
    status: number,
    msg: string,
    detail?: { code?: string; params?: Record<string, unknown>; diagnostic?: string },
  ) {
    super(msg);
    this.code = detail?.code;
    this.params = detail?.params;
    this.diagnostic = detail?.diagnostic;
    this.status = status;
  }
}
export async function api<T>(
  path: string,
  opts: {
    signal?: AbortSignal;
    body?: Payload;
    key?: string;
    timeoutMs?: number;
    language?: Pending['language'];
    languageProbe?: boolean;
  } = {},
): Promise<T> {
  // Workspace verification may wait for the native Git worker (up to two minutes).
  const timeout = AbortSignal.timeout(
    opts.timeoutMs ?? (/\/(delivery|apply|delete)$/.test(path) ? 130_000 : 12_000),
  );
  const response = await fetch(base + path, {
    method: opts.body ? 'POST' : 'GET',
    cache: 'no-store',
    signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
    headers: {
      ...languageHeaders(opts.language),
      'X-Office-Client': 'board',
      ...(path === '/session' && opts.languageProbe ? { 'X-OMDC-Language-Probe': '1' } : {}),
      ...(path === '/session' &&
      '__omdcDesktop' in window &&
      typeof window.__omdcDesktop === 'string'
        ? { 'X-OMDC-Desktop': window.__omdcDesktop }
        : {}),
      ...(opts.body ? { 'Content-Type': 'application/json', 'Idempotency-Key': opts.key! } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await response.json();
  if (!response.ok)
    throw new Failure(response.status, data.message || tr('desk.couldntProcessTheRequest'), data);
  return data;
}

export function refresh(postId?: string) {
  void client.invalidateQueries({ queryKey: ['projects'] });
  void client.invalidateQueries({ queryKey: ['list'] });
  void client.invalidateQueries({ queryKey: postId ? ['post', postId] : ['post'] });
}
export function forgetProject(id: string) {
  // The response and the live notice can arrive in either order.
  const known = client.getQueryData<Project[]>(['projects']);
  if (known && !known.some((p) => p.id === id)) return;
  void client.cancelQueries({ queryKey: ['projects'] });
  client.setQueryData<Project[]>(['projects'], (items) => items?.filter((p) => p.id !== id));
  void client.invalidateQueries({ queryKey: ['projects'] });
}

export function resetProjectQueries(id: string) {
  void client.resetQueries({
    predicate: ({ queryKey: [kind, key, scope], state }) => {
      if (kind === 'ai' || kind === 'knowledge') return key === id;
      if (kind === 'list') return new URLSearchParams(String(key)).get('projectId') === id;
      if (kind === 'post' || kind === 'run' || kind === 'delivery') {
        const data = state.data;
        return (
          scope === id ||
          (!!data && typeof data === 'object' && 'projectId' in data && data.projectId === id)
        );
      }
      return false;
    },
  });
}

export function useConnection(onPostDeleted: RefObject<(id: string) => void>) {
  const [state, setState] = useState<'starting' | 'connected' | 'disconnected'>('starting');
  const [retry, restart] = useState(0);
  const [ready, setReady] = useState(false);
  const [updates, setUpdates] = useState<boolean>();
  const [execution, setExecution] = useState<Execution>('unsupported');
  useEffect(() => {
    let disposed = false,
      events: EventSource | undefined,
      timer: number | undefined;
    const controller = new AbortController();
    let ownerRefresh: number | undefined;
    function updateOwner() {
      if (
        ownerRefresh !== undefined ||
        !client.getQueryCache().find({ queryKey: ['owner'], exact: false })
      )
        return;
      ownerRefresh = window.setTimeout(() => {
        ownerRefresh = undefined;
        void client.invalidateQueries({ queryKey: ['owner'] });
      }, 700);
    }
    function later() {
      if (disposed) return;
      events?.close();
      setState('disconnected');
      clearTimeout(timer);
      timer = window.setTimeout(() => restart((n) => n + 1), 3000);
    }
    async function connect() {
      try {
        const session = await api<Session>('/session', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (disposed) return;
        events = new EventSource(base + '/events?after=' + session.cursor);
        events.onopen = () => {
          if (disposed) return;
          setExecution(executionFor(session));
          setUpdates(session.updates === true);
          setState('connected');
          setReady(true);
          void client.invalidateQueries();
        };
        events.onmessage = (ev) => {
          const c: Change = JSON.parse(ev.data);
          updateOwner();
          if (
            [
              'project.changed',
              'round.created',
              'round.closed',
              'delivery.applied',
              'post.completed',
              'post.reopened',
              'report.supplemented',
              'comment.created',
            ].includes(c.kind)
          )
            void client.invalidateQueries({ queryKey: ['knowledge', c.projectId] });
          if (c.kind === 'project.changed') {
            void client.invalidateQueries({ queryKey: ['ai'] });
            void client.invalidateQueries({ queryKey: ['delivery'] });
            refresh();
            return;
          }
          if (c.kind === 'round.closed')
            void client.invalidateQueries({ queryKey: ['ai', c.projectId] });
          if (c.kind === 'github.changed')
            void client.invalidateQueries({ queryKey: ['github-run'] });
          if (c.kind === 'delivery.applied' || c.kind === 'github.changed')
            void client.invalidateQueries({ queryKey: ['delivery'] });
          if (c.kind === 'task.assigned' || c.kind === 'integration.started')
            void client.invalidateQueries({ queryKey: ['projects'] });
          // An assignment or a review can change the inbox even before a round closes.
          if (c.seq) void client.invalidateQueries({ queryKey: ['list'] });
          if (c.runId) {
            const key = ['run', c.runId];
            // An event can arrive while the very first snapshot is still in flight.
            void client.invalidateQueries({ queryKey: key }).then(() => {
              const seq = client.getQueryData<{ seq: number }>(key)?.seq;
              if (seq !== undefined && c.seq && seq < c.seq)
                void client.invalidateQueries({ queryKey: key });
            });
          }
          if (
            !c.seq ||
            c.seq === 2 ||
            ['round.created', 'round.closed', 'delivery.applied'].includes(c.kind)
          )
            refresh(c.postId);
          else void client.invalidateQueries({ queryKey: ['post', c.postId] });
        };
        events.addEventListener('ai.changed', () => {
          void client.invalidateQueries({ queryKey: ['ai'] });
          void client.invalidateQueries({ queryKey: ['knowledge'] });
          void client.invalidateQueries({ queryKey: ['delivery'] });
        });
        events.addEventListener('project.deleted', (event) => {
          if (!disposed) {
            updateOwner();
            forgetProject(JSON.parse(event.data));
          }
        });
        events.addEventListener('post.deleted', (event) => {
          if (!disposed) {
            void client.invalidateQueries({ queryKey: ['knowledge'] });
            updateOwner();
            onPostDeleted.current(JSON.parse(event.data));
          }
        });
        events.addEventListener('reset', later);
        events.onerror = later;
      } catch {
        later();
      }
    }
    // Losing the network does not necessarily disconnect a local office.
    // Check the loopback server before disabling input on a stalled SSE stream.
    function probe() {
      if (events?.readyState !== EventSource.OPEN) return;
      void api<Session>('/session', { signal: controller.signal, timeoutMs: 3500 }).catch(later);
    }
    function reconnect() {
      if (events?.readyState !== EventSource.OPEN) restart((n) => n + 1);
    }
    window.addEventListener('offline', probe);
    window.addEventListener('online', reconnect);
    void connect();
    return () => {
      disposed = true;
      window.removeEventListener('offline', probe);
      window.removeEventListener('online', reconnect);
      controller.abort();
      events?.close();
      clearTimeout(timer);
      clearTimeout(ownerRefresh);
    };
  }, [retry, onPostDeleted]);
  return { ready, execution, updates, state, retry: () => restart((n) => n + 1) };
}

export interface Pending {
  path: string;
  body: Payload;
  key: string;
  // External records have no live policy to distinguish demo from the real office.
  execution?: Execution;
  language?: { display: 'ko' | 'en'; ai: import('./i18n.ts').AIResponse };
}
const pendingName = 'office.pending.v1';
const demoPendingName = 'office.pending.demo.v1';
// A request with an unknown outcome may only be replayed with its original key and body.
export function storedPending(): Pending | null {
  const entry = sessionStorage.getItem(pendingName);
  return entry ? JSON.parse(entry) : null;
}

// Only a simulated task can leave the active slot. Never discard an unconfirmed live request.
export function restorePending(execution: Execution): Pending | null {
  const active = storedPending();
  const parked = sessionStorage.getItem(demoPendingName);
  if (
    execution === 'codex' &&
    active &&
    ((active.path === '/external-posts' && active.execution === 'demo') ||
      ((active.path === '/posts' || /^\/posts\/[^/]+\/follow-ups$/.test(active.path)) &&
        !Object.hasOwn(active.body, 'live')))
  ) {
    const original = JSON.stringify(active);
    if (parked && parked !== original) return active;
    sessionStorage.setItem(demoPendingName, original);
    sessionStorage.removeItem(pendingName);
    return null;
  }
  if (execution === 'demo' && !active && parked) {
    sessionStorage.setItem(pendingName, parked);
    sessionStorage.removeItem(demoPendingName);
    return storedPending();
  }
  return active;
}

export async function execute<T = Result>(command: Pending): Promise<T> {
  const saved = storedPending();
  const replay = saved?.key === command.key;
  const language = replay
    ? (saved.language ?? { display: 'ko' as const, ai: 'display' as const })
    : requestLanguage();
  const request = { ...command, language };
  sessionStorage.setItem(pendingName, JSON.stringify(request));
  try {
    const result = await api<T>(command.path, request);
    sessionStorage.removeItem(pendingName);
    return result;
  } catch (err) {
    if (
      err instanceof Failure &&
      err.status >= 400 &&
      err.status < 500 &&
      !(replay && [401, 403].includes(err.status))
    )
      sessionStorage.removeItem(pendingName);
    throw err;
  }
}
export const explain = (err: unknown) =>
  err instanceof Failure
    ? err.code?.startsWith('HTTP_4') && err.diagnostic && err.diagnostic !== err.message
      ? err.message + ' · ' + err.diagnostic
      : err.message
    : tr('desk.checkTheServerConnectionAndTryAgain');
