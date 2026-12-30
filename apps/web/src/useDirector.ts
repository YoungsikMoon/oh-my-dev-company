import { t as tr } from './i18n.ts';
import { useRef, useState, useEffect } from 'react';
import { type ChatAttachments, sharedAttachments } from './chatAttachments';
import { useQuery } from '@tanstack/react-query';
import type { PostDetail } from '../../../packages/contracts/index.ts';
import type { AiSettingsData } from '../../../packages/contracts/ai.ts';
import type { DirectorRequest, DirectorResponse } from '../../../packages/contracts/director.ts';
import { api, client, explain, refresh } from './api';
import {
  activeMessage,
  directorRequest,
  directorOutcome,
  durableRequest,
  type ChatInput,
} from './chatIntent';

type Operation = 'draft' | 'setting';

// Only held in this window, including during navigation. After the server
// acknowledges a request, the post is the single source of truth.
type Dispatch = {
  key: string;
  body: DirectorRequest;
  problem?: string;
  uncertain?: boolean;
};

function useChatDispatch(post: PostDetail, online: boolean) {
  const id = post.id;
  const path = '/posts/' + encodeURIComponent(id);
  const slot = ['director-dispatch', id] as const;
  const { data: outgoing } = useQuery<Dispatch | null>({
    queryKey: slot,
    enabled: false,
    queryFn: () => null,
  });
  const [stopping, setStopping] = useState(false);
  const [issue, setIssue] = useState('');
  const progress = activeMessage(post);
  const recorded = outgoing && post.directorMessages?.some((m) => m.requestKey === outgoing.key);
  const waiting = !!(outgoing && !recorded && !outgoing.problem);
  const uncertain = !!(outgoing?.uncertain && !recorded);
  useEffect(() => {
    if (recorded) client.setQueryData(slot, null);
  }, [recorded, id, outgoing?.key]);
  useEffect(() => {
    if (!online || (!progress && !waiting)) return;
    // The server owns the job after submission. Poll only this open thread,
    // including the short interval before its first receipt, never re-send.
    const timer = setInterval(() => {
      void client.refetchQueries(
        { queryKey: ['post', id], type: 'active' },
        { cancelRefetch: false },
      );
    }, 550);
    return () => clearInterval(timer);
  }, [online, id, progress?.requestKey, waiting]);
  function clear() {
    setIssue('');
    if (outgoing?.problem && !uncertain) client.setQueryData(slot, null);
  }
  async function dispatch(request: Dispatch, reconcile = false) {
    const { key, body } = request;
    client.setQueryData(slot, { key, body });
    setIssue('');
    try {
      if (reconcile) {
        const known = await api<PostDetail>(path);
        if (known.directorMessages?.some((m) => m.requestKey === key)) return;
      }
      await api<DirectorResponse>(path + '/director', { key, body, timeoutMs: 180000 });
    } catch (e) {
      const status = e instanceof Error && 'status' in e ? Number(e.status) : 0;
      const uncertain =
        !status || status >= 500 || (reconcile && (status === 401 || status === 403));
      client.setQueryData<Dispatch | null>(slot, (previous) =>
        previous?.key === key ? { key, body, problem: explain(e), uncertain } : previous,
      );
      void client.invalidateQueries({ queryKey: ['ai', post.projectId] });
    } finally {
      refresh(id);
    }
  }
  function send(body: DirectorRequest, key: string = crypto.randomUUID()) {
    const existing = client.getQueryData<Dispatch | null>(slot);
    if (!online || progress || (existing && (!existing.problem || existing.uncertain))) return;
    void dispatch({ key, body });
    return key;
  }
  async function stop() {
    if (!online || !progress || stopping) return;
    setStopping(true);
    try {
      await api(path + '/director-cancel', {
        body: { commentId: progress.commentId, requestKey: progress.requestKey },
        key: crypto.randomUUID(),
      });
    } catch (e) {
      setIssue(explain(e));
    } finally {
      setStopping(false);
      refresh(id);
    }
  }
  return {
    send,
    progress,
    stopping,
    stop,
    waiting,
    uncertain,
    clear,
    discard() {
      if (uncertain) client.setQueryData(slot, null);
    },
    issue: (progress && issue) || (!recorded && outgoing?.problem) || '',
    reconcile: () => {
      if (
        outgoing &&
        uncertain &&
        online &&
        !progress &&
        client.getQueryData<Dispatch | null>(slot)?.uncertain
      )
        void dispatch(outgoing, true);
    },
  };
}

export function useDirector(
  post: PostDetail,
  live: boolean,
  online: boolean,
  projectVersion?: number,
) {
  const projectId = post.projectId;
  const chat = useChatDispatch(post, online);
  const path = '/projects/' + encodeURIComponent(projectId);
  const query = useQuery({
    queryKey: ['ai', projectId],
    enabled: live && online,
    queryFn: ({ signal }) => api<AiSettingsData>(path + '/ai', { signal }),
  });
  const data = live ? query.data : undefined;
  const enabled = data?.project.directorEnabled === true;
  const ready =
    enabled && !query.isError && data.connection?.ready && data.connection.login === 'chatgpt';
  const [pending, setPending] = useState<Operation>();
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const current = useRef(post);
  current.current = post;
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [post.id],
  );
  async function start(operation: Operation, execute: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError('');
    setPending(operation);
    try {
      await execute(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setError(explain(e));
      void query.refetch();
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(undefined);
      }
    }
  }
  function change(done: () => void) {
    if (!data) return;
    void start('setting', async (signal) => {
      const saved = await api<{ enabled: boolean; version: number }>(path + '/director-setting', {
        body: { version: data.version, enabled: !enabled },
        key: crypto.randomUUID(),
        signal,
        timeoutMs: 30000,
      });
      await client.invalidateQueries({ queryKey: ['ai'] });
      if (!signal.aborted && saved.enabled !== enabled) done();
    });
  }
  function draft(
    text: string,
    attachments: ChatAttachments,
    finish: (value: DirectorResponse, request: DirectorRequest) => void,
  ) {
    if (!data || !ready || chat.uncertain || chat.waiting || chat.progress) return;
    const request = {
      ...directorRequest(post, data.version, 'draft', text),
      projectVersion,
    };
    void start('draft', async (signal) => {
      const result = await api<DirectorResponse>(
        '/posts/' + encodeURIComponent(post.id) + '/director',
        {
          body: { ...request, ...sharedAttachments(attachments) },
          key: crypto.randomUUID(),
          signal,
          timeoutMs: 170000,
        },
      );
      if (result.commentId) refresh(post.id);
      if (signal.aborted) return;
      const outcome = directorOutcome(current.current, request, result);
      if (outcome === 'invalid' || outcome === 'stale') {
        setError(
          outcome === 'stale'
            ? tr('chat.conversationChangedCheckTheLatestMessagesAndTry')
            : tr('chat.directorReplyUnavailable'),
        );
        return;
      }
      finish(result, request);
    });
  }
  const notice = !live
    ? ''
    : query.isError
      ? tr('tasks.couldntLoadAiSettings')
      : !data
        ? tr('chat.checkingChatSettings')
        : enabled && !ready
          ? tr('chat.checkTheChatgptConnectionInSettings')
          : '';
  return {
    enabled,
    ready,
    notice,
    loading: live && !data && (query.isPending || query.isFetching),
    failed: live && query.isError,
    pending: pending ?? (chat.waiting || chat.progress ? ('chat' as const) : undefined),
    error: error || chat.issue,
    change,
    draft,
    chat,
    sendChat(input: ChatInput, key?: string) {
      if (!data || !ready || active.current) return;
      setError('');
      return chat.send(durableRequest(post, data.version, projectVersion, input), key);
    },
    retry: () => void query.refetch(),
    dismiss: () => {
      chat.clear();
      setError('');
    },
    cancel: () => {
      if (chat.progress) return void chat.stop();
      active.current?.abort();
      refresh(post.id);
    },
  };
}
