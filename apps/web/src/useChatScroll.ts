import { useLayoutEffect, useRef, useState } from 'react';
import { atChatEnd, type ChatItem } from './chatTimeline';

type Bookmark = {
  bottom: boolean;
  top: number;
  anchor?: string;
  offset?: number;
  last?: string;
  history?: string;
};
// Never persist task content or drafts. Retain only coordinates and record keys for this window.
const positions = new Map<string, Bookmark>();
function remember(id: string, point: Bookmark) {
  positions.delete(id);
  positions.set(id, point);
  if (positions.size > 64) positions.delete(positions.keys().next().value!);
}

export function savedHistory(id: string) {
  return positions.get(id)?.history ?? '';
}

export function forgetChatPosition(id: string) {
  positions.delete(id);
}

export function useChatScroll(
  id: string,
  rows: ChatItem[],
  history: string,
  linkedComment?: string,
  progressKey?: string,
) {
  const scroller = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const link = useRef<string | undefined>(undefined);
  const [away, setAway] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const newest = rows.at(-1)?.key;

  function savePosition(follow = false) {
    const box = scroller.current;
    if (!box?.clientHeight) return;
    const bottom = atChatEnd(box, follow ? positions.get(id) : undefined);
    if (follow && bottom && box.scrollHeight - box.scrollTop - box.clientHeight > 28)
      box.scrollTop = box.scrollHeight;
    const point: Bookmark = {
      bottom,
      history,
      top: box.scrollTop,
      last: bottom ? newest : (positions.get(id)?.last ?? newest),
    };
    if (!bottom) {
      const top = box.getBoundingClientRect().top;
      const children = box.children;
      let start = 0,
        end = children.length;
      while (start < end) {
        const mid = Math.floor((start + end) / 2);
        if (children[mid].getBoundingClientRect().bottom <= top) start = mid + 1;
        else end = mid;
      }
      const anchor = children[start] as HTMLElement | undefined;
      if (anchor) {
        point.anchor = anchor.dataset.row;
        point.offset = anchor.getBoundingClientRect().top - top;
      }
    }
    remember(id, point);
    setAway(!bottom);
    if (bottom) setNewCount(0);
  }

  function goTo(row?: string) {
    const box = scroller.current;
    if (!box) return;
    if (!row) box.scrollTop = box.scrollHeight;
    else {
      const el = Array.from(box.children).find((el) => (el as HTMLElement).dataset.row === row);
      if (!el) return;
      const center = Math.max(12, (box.clientHeight - el.clientHeight) / 2);
      box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - center;
    }
    savePosition();
  }

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const saved = positions.get(id);
    const firstLink =
      linkedComment &&
      linkedComment !== link.current &&
      rows.some((row) => row.comment?.id === linkedComment);
    if (!linkedComment) link.current = undefined;
    if (firstLink) {
      link.current = linkedComment;
      goTo('c-' + linkedComment);
    } else if (!saved || saved.bottom) {
      goTo();
    } else {
      const target = Array.from(box.children).find(
        (el) => (el as HTMLElement).dataset.row === saved.anchor,
      );
      // The post may arrive before its graph. Preserve the bookmark until the
      // selected team message is present, unless the user scrolls somewhere else.
      if (!restored.current && saved.anchor && !target) return;
      if (target)
        box.scrollTop +=
          target.getBoundingClientRect().top -
          box.getBoundingClientRect().top -
          (saved.offset ?? 0);
      else if (!restored.current) box.scrollTop = saved.top;
      const old = rows.findIndex((r) => r.key === saved.last);
      if (old !== -1) setNewCount(rows.length - 1 - old);
      savePosition();
    }
    restored.current = true;
  }, [rows, linkedComment, id, history]);

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const observer = new ResizeObserver(() => {
      if (positions.get(id)?.bottom) savePosition(true);
    });
    observer.observe(box);
    // Reports, streamed progress and saved attachments can grow after the row
    // arrives. Keep following only while the reader is still at the bottom.
    for (const card of box.querySelectorAll('.om-report, .om-progress, .om-saved-files'))
      observer.observe(card);
    return () => observer.disconnect();
  }, [id, rows, progressKey]);
  return { scroller, away, newCount, capture: () => savePosition(true), goTo };
}
