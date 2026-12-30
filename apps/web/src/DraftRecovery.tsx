import { useLayoutEffect, useRef, useState } from 'react';
import type { DraftResult, DraftScope } from '../../../packages/contracts/drafts.ts';
import { api } from './api';
import { ownerDraft, type DraftStatus } from './ownerDraft';
import './ownerDraft.css';

const empty: DraftStatus = { phase: 'idle' };

// These calls are local storage, not executable commands. In particular do
// not use execute(), which would put draft bodies on the replay queue.
export function useOwnerDraft(
  project: string,
  scope: DraftScope | undefined,
  value: string,
  restore: (text: string) => void,
) {
  const slot = scope && project ? JSON.stringify([project, scope]) : '';
  const [status, show] = useState(empty);
  const [preparing, setPreparing] = useState(false);
  const current = useRef({ value, restore });
  const active = useRef<ReturnType<typeof ownerDraft> | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const submitted = useRef(false);
  const [epoch, recheck] = useState(0);
  useLayoutEffect(() => {
    current.current = { value, restore };
    if (submitted.current && !value) {
      // A command receipt clears the slot in the same DB transaction. Get
      // its new revision before the next comment on this thread.
      submitted.current = false;
      recheck((n) => n + 1);
    }
  });
  useLayoutEffect(() => {
    setPreparing(false);
    submitted.current = false;
    show(empty);
    if (!slot || !scope) return;
    const path = '/projects/' + encodeURIComponent(project) + '/drafts';
    const initial = current.current.value;
    const session = ownerDraft(
      scope,
      initial,
      (body) =>
        api<DraftResult>(path, { body: { ...body }, key: crypto.randomUUID(), timeoutMs: 4000 }),
      (state) => {
        if (active.current === session) show(state);
      },
      (text) => {
        if (active.current === session) current.current.restore(text);
      },
    );
    active.current = session;
    const flush = () => void session.flush();
    show({ phase: 'loading' });
    void session.load();
    window.addEventListener('pagehide', flush);
    return () => {
      active.current = undefined;
      window.clearTimeout(timer.current);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [slot, epoch]);

  const locked = status.phase === 'choice' || status.phase === 'loading' || preparing;
  const busy = useRef(false);
  return {
    status,
    locked,
    preparing,
    edit(text: string) {
      const session = active.current;
      if (!session) return;
      submitted.current = false;
      session.edit(text);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void session.flush(), 320);
    },
    flush: () => void active.current?.flush(),
    consume: () => void active.current?.consume(value),
    retry: () => void active.current?.retry(),
    choose: (choice: 'restore' | 'keep') => active.current?.choose(choice),
    async prepare(key: string) {
      if (locked || busy.current) return false;
      const session = active.current;
      if (!session) return true;
      busy.current = true;
      setPreparing(true);
      try {
        const allowed = await session.prepare(value, key);
        return allowed && active.current === session && current.current.value === value;
      } finally {
        busy.current = false;
        if (active.current === session) setPreparing(false);
      }
    },
    async send(run: (key: string) => void) {
      const key = crypto.randomUUID();
      if (await this.prepare(key)) {
        submitted.current = !!value;
        run(key);
      }
    },
  };
}

export function DraftNotice({
  draft,
  disabled = false,
}: {
  draft: ReturnType<typeof useOwnerDraft>;
  disabled?: boolean;
}) {
  const { phase, remote, uncertain, hasInput } = draft.status;
  if (phase === 'idle' || phase === 'loading') return null;
  const message =
    phase === 'dirty'
      ? '이 기기에 글 저장 중…'
      : phase === 'saved'
        ? '입력한 글을 이 기기에 저장했습니다.'
        : phase === 'restored'
          ? '이 기기에서 글만 복원했습니다. 전송 전에 내용을 확인하세요.'
          : phase === 'refused'
            ? '민감한 내용이 있거나 형식이 맞지 않아 이 글은 저장하지 않았습니다.'
            : phase === 'offline'
              ? '저장 상태를 확인할 수 없습니다. 창을 닫기 전에 다시 확인하세요.'
              : uncertain
                ? '이전 전송 결과를 확인한 뒤 불러오세요.'
                : remote
                  ? '다른 초안이 있습니다. 사용할 글을 선택하세요.'
                  : '이 위치에는 저장본이 없습니다. 이전 글을 보냈거나 지웠는지 확인하세요.';
  return (
    <div className="owner-draft" data-phase={phase}>
      <span role="status">{message}</span>
      {phase === 'offline' && (
        <button type="button" className="link" disabled={disabled} onClick={draft.retry}>
          다시 확인
        </button>
      )}
      {phase === 'choice' && (
        <>
          {remote && (
            <details>
              <summary>저장본 미리보기</summary>
              <p>{remote}</p>
            </details>
          )}
          <button
            type="button"
            className="link"
            disabled={disabled}
            onClick={() => draft.choose('restore')}
          >
            {remote ? '저장본 불러오기' : '입력 비우기'}
          </button>
          <button
            type="button"
            className="link"
            disabled={disabled}
            onClick={() => draft.choose('keep')}
          >
            {hasInput ? '현재 글로 저장' : '저장본 지우기'}
          </button>
        </>
      )}
    </div>
  );
}
