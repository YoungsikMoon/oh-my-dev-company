import type { Board } from '../../../packages/contracts/index.ts';
import type { DraftRequest, DraftResult, DraftScope } from '../../../packages/contracts/drafts.ts';

// A channel selected by the user is a different slot from an automatic
// recommendation. Never move a draft to a fallback channel after archival.
export function taskScope(
  boards: Pick<Board, 'id' | 'domainId' | 'active' | 'archived'>[],
  domainId?: string,
  boardId?: string,
): DraftScope | undefined {
  if (!boardId) return domainId ? { kind: 'task', domainId } : { kind: 'task' };
  const board = boards.find((b) => b.id === boardId && b.active && !b.archived);
  if (!board?.domainId || (domainId && board.domainId !== domainId)) return;
  return { kind: 'task', domainId: board.domainId, boardId };
}

export type DraftStatus = {
  phase: 'loading' | 'idle' | 'dirty' | 'restored' | 'saved' | 'choice' | 'refused' | 'offline';
  remote?: string;
  uncertain?: boolean;
  hasInput?: boolean;
  replyIds?: string[];
};

// One queue per location. Draft operations never invoke a business command.
// The view owns debounce and lifetime. A detached writer can finish but its
// callback must never replace input in another composer.
export function ownerDraft(
  scope: DraftScope,
  initial: string,
  request: (v: DraftRequest) => Promise<DraftResult>,
  display: (s: DraftStatus) => void,
  restore: (s: string) => void,
) {
  let current = initial,
    edits = 0,
    dirty = false;
  let saved: DraftResult | undefined;
  let phase: DraftStatus['phase'] = 'loading';
  let queue: Promise<unknown> = Promise.resolve();
  function serialize<T>(run: () => Promise<T>) {
    const next = queue.then(run, run);
    queue = next;
    return next;
  }
  function show(next: DraftStatus['phase']) {
    phase = next;
    display({
      phase,
      replyIds: saved?.replyIds,
      ...(phase === 'choice' && {
        remote: saved?.text,
        uncertain: saved?.uncertain,
        hasInput: !!current.trim(),
      }),
    });
  }
  async function read(reason: 'open' | 'race' | 'lost' | 'retry', attempted?: string) {
    try {
      saved = await request({ op: 'read', scope });
    } catch {
      show('offline');
      return;
    }
    const text = saved.text ?? '';
    if (saved.uncertain || reason === 'race') return show('choice');
    if (text === current) {
      dirty = false;
      return show(text ? 'saved' : 'idle');
    }
    if (reason === 'lost') {
      if (text !== attempted) return show('choice');
      return show(dirty ? 'dirty' : 'saved');
    }
    if (text) {
      if (edits || current || reason !== 'open') return show('choice');
      current = text;
      restore(text);
      return show('restored');
    }
    // An old in-memory draft may have been consumed in another window,
    // or carried here by a location switch. It has no implicit authority
    // to become an unsent instruction in this slot.
    if (initial && !edits && current === initial) return show('choice');
    show(dirty ? 'dirty' : 'idle');
  }

  async function write(text: string, requestKey?: string) {
    if (!saved || phase === 'choice') return false;
    const revision = saved.revision;
    const version = edits;
    const value = text.trim() ? text : '';
    if (!requestKey && value === (saved.text ?? '') && !saved.uncertain) {
      dirty = false;
      show(value ? 'saved' : 'idle');
      return true;
    }
    try {
      const result = await request(
        !value
          ? { op: 'clear', scope, revision }
          : requestKey
            ? { op: 'prepare', scope, revision, text: value, requestKey }
            : { op: 'save', scope, revision, text: value },
      );
      saved = result;
      dirty = version !== edits;
      show(dirty ? 'dirty' : value ? 'saved' : 'idle');
      return !dirty;
    } catch (error) {
      const status = error instanceof Error && 'status' in error ? Number(error.status) : 0;
      if (status === 422) {
        if (version === edits) {
          show('refused');
          return !!requestKey;
        }
      } else await read(status === 409 ? 'race' : 'lost', value);
      return false;
    }
  }
  const flush = () =>
    serialize(async () => {
      if (!dirty || phase === 'choice' || phase === 'offline' || phase === 'refused') return;
      await write(current);
    });
  return {
    load: () => serialize(() => read('open')),
    retry: () =>
      serialize(async () => {
        await read('retry');
        if (dirty && phase === 'dirty') await write(current);
      }),
    edit(value: string) {
      edits++;
      current = value;
      dirty = true;
      if (phase === 'choice') show('choice');
      else if (phase !== 'offline') show('dirty');
    },
    flush,
    choose(action: 'restore' | 'keep') {
      if (phase !== 'choice' || !saved) return;
      edits++;
      if (action === 'restore') {
        current = saved.text ?? '';
        dirty = false;
        restore(current);
        show(current ? 'restored' : 'idle');
      } else {
        dirty = true;
        show('dirty');
        void flush();
      }
    },
    prepare: (text: string, requestKey: string) =>
      serialize(async () => {
        if (phase === 'choice') return false;
        // An auto-generated suggestion, image-only submission or refused
        // secret must not replace the last user-authored text.
        if (!text.trim() || current !== text || phase === 'refused' || (!edits && !saved?.text))
          return true;
        if (phase === 'offline') return true;
        return write(text, requestKey);
      }),
    consume: (text: string) =>
      serialize(async () => {
        if (current !== text || phase === 'choice' || phase === 'offline' || phase === 'refused')
          return;
        current = '';
        edits++;
        dirty = true;
        await write('');
      }),
  };
}
