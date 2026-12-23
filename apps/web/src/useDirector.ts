import { useRef, useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PostDetail } from '../../../packages/contracts/index.ts';
import type { AiSettingsData } from '../../../packages/contracts/ai.ts';
import type { DirectorRequest, DirectorResponse } from '../../../packages/contracts/director.ts';
import { api, client, explain, refresh } from './api';
import { directorRequest, directorOutcome } from './chatIntent';

type Operation = DirectorRequest['purpose'] | 'setting';

export function useDirector(
  post: PostDetail,
  live: boolean,
  online: boolean,
  projectVersion?: number,
) {
  const projectId = post.projectId;
  const path = '/projects/' + encodeURIComponent(projectId);
  const query = useQuery({
    queryKey: ['ai', projectId],
    enabled: live && online,
    queryFn: ({ signal }) => api<AiSettingsData>(path + '/ai', { signal }),
  });
  const data = live ? query.data : undefined;
  const enabled = data?.project.directorEnabled === true;
  const ready = enabled && data.connection?.ready && data.connection.login === 'chatgpt';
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
      if (operation === 'chat') refresh(post.id);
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
  function ask(
    purpose: DirectorRequest['purpose'],
    text: string,
    parentId: string | undefined,
    images: string[] | undefined,
    finish: (
      value: DirectorResponse,
      outcome: 'saved' | 'review' | 'draft',
      request: DirectorRequest,
    ) => void,
  ) {
    if (!data || !ready) return;
    const request = {
      ...directorRequest(post, data.version, purpose, text, parentId),
      projectVersion,
    };
    void start(purpose, async (signal) => {
      const result = await api<DirectorResponse>(
        '/posts/' + encodeURIComponent(post.id) + '/director',
        {
          body: images?.length ? { ...request, images, shareImages: true } : request,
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
            ? '대화가 변경되었습니다. 최신 내용을 확인하고 다시 요청하세요.'
            : '기술이사 응답을 확인할 수 없습니다.',
        );
        return;
      }
      finish(result, outcome, request);
    });
  }
  const notice = !live
    ? ''
    : query.isError
      ? 'AI 설정을 불러오지 못했습니다.'
      : !data
        ? '대화 설정 확인 중'
        : enabled && !ready
          ? '전역 설정에서 ChatGPT 연결을 확인하세요.'
          : '';
  return {
    enabled,
    ready,
    notice,
    loading: live && !data && (query.isPending || query.isFetching),
    failed: live && !data && query.isError,
    pending,
    error,
    change,
    ask,
    retry: () => void query.refetch(),
    dismiss: () => setError(''),
    cancel: () => {
      active.current?.abort();
      refresh(post.id);
    },
  };
}
