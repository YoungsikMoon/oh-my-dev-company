import {
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type DragEvent,
  type ClipboardEvent,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { Dialog, DialogTitle, DialogContent } from '@mui/material';
import { ImagePlus, X, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Comment } from '../../../packages/contracts/index.ts';
import { prepareMedia, runLimits } from './skillRunFiles';
import { api } from './api';
import './chatImages.css';

const types = ['image/png', 'image/jpeg', 'image/webp'];

export function ImageStrip({
  images,
  remove,
}: {
  images: string[];
  remove?: (index: number) => void;
}) {
  const [selected, select] = useState<number>();
  const current = selected !== undefined && images[selected] ? selected : undefined;
  function step(n: number) {
    if (current !== undefined) select((current + n + images.length) % images.length);
  }
  return (
    <div className="om-images">
      {images.map((url, i) => (
        <div className="om-thumb" key={i}>
          <button
            type="button"
            onClick={() => select(i)}
            aria-label={'이미지 ' + (i + 1) + ' 크게 보기'}
          >
            <img alt={'첨부 이미지 ' + (i + 1)} loading="lazy" src={url} />
          </button>
          {remove && (
            <button
              type="button"
              className="om-thumb-remove"
              aria-label={'이미지 ' + (i + 1) + ' 삭제'}
              onClick={() => remove(i)}
            >
              <X size={13} />
            </button>
          )}
        </div>
      ))}
      {current !== undefined && (
        <Dialog
          open
          onClose={() => select(undefined)}
          maxWidth="xl"
          aria-label="첨부 이미지 미리보기"
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') step(-1);
            if (e.key === 'ArrowRight') step(1);
          }}
        >
          <DialogTitle className="om-image-title">
            이미지 {current + 1} / {images.length}
            {images.length > 1 && (
              <>
                <button
                  type="button"
                  className="icon"
                  onClick={() => step(-1)}
                  aria-label="이전 이미지"
                >
                  <ChevronLeft size={19} />
                </button>
                <button
                  type="button"
                  className="icon"
                  onClick={() => step(1)}
                  aria-label="다음 이미지"
                >
                  <ChevronRight size={19} />
                </button>
              </>
            )}
            <button
              type="button"
              className="icon"
              aria-label="미리보기 닫기"
              onClick={() => select(undefined)}
            >
              <X size={19} />
            </button>
          </DialogTitle>
          <DialogContent>
            <img
              className="om-image-large"
              src={images[current]}
              alt={'첨부 이미지 ' + (current + 1)}
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function CommentImages({ comment }: { comment: Comment }) {
  const root = useRef<HTMLDivElement>(null);
  const [visible, show] = useState(false);
  useLayoutEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          show(true);
          observer.disconnect();
        }
      },
      { rootMargin: '300px' },
    );
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  const images = useQuery({
    queryKey: ['chat-images', comment.postId, comment.id],
    queryFn: ({ signal }) =>
      api<string[]>(
        '/posts/' +
          encodeURIComponent(comment.postId) +
          '/comments/' +
          encodeURIComponent(comment.id) +
          '/images',
        { signal },
      ),
    enabled: visible,
    staleTime: Infinity,
    gcTime: 0,
  });
  return (
    <div className="om-saved-images" ref={root}>
      {images.data ? (
        <ImageStrip images={images.data} />
      ) : images.isError ? (
        <button type="button" className="link" onClick={() => void images.refetch()}>
          이미지 다시 불러오기
        </button>
      ) : (
        <span>이미지 {comment.imageCount}장</span>
      )}
    </div>
  );
}

export function useChatImages(
  images: string[] | undefined,
  change: (images: string[]) => void,
  editor: RefObject<HTMLTextAreaElement | null>,
  locked: boolean,
) {
  const input = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [reading, read] = useState(false);
  const [dragging, drag] = useState(false);
  const [issue, error] = useState('');
  const [consent, allow] = useState<string[]>();
  useLayoutEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
  async function add(files: File[]) {
    if (locked || controller.current || !files.length) return;
    error('');
    if (files.some((file) => !types.includes(file.type)))
      return error('JPG, PNG, WebP 이미지를 선택하세요.');
    if (files.length + (images?.length ?? 0) > runLimits.frames)
      return error('이미지는 한 번에 6장까지 첨부할 수 있습니다.');
    const job = new AbortController();
    controller.current = job;
    read(true);
    try {
      const frames = await prepareMedia(
        files,
        (images ?? []).map((url) => ({ url })),
        job.signal,
      );
      if (!job.signal.aborted) {
        allow(undefined);
        change(frames.map((frame) => frame.url));
        editor.current?.focus({ preventScroll: true });
      }
    } catch (e) {
      if (!job.signal.aborted) error(e instanceof Error ? e.message : '이미지를 읽지 못했습니다.');
    } finally {
      if (!job.signal.aborted) read(false);
      controller.current = null;
    }
  }
  const events = {
    onPaste(e: ClipboardEvent) {
      if (!e.clipboardData.files.length) return;
      e.preventDefault();
      void add(Array.from(e.clipboardData.files));
    },
    onDragOver(e: DragEvent) {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = locked ? 'none' : 'copy';
      drag(!locked);
    },
    onDragLeave(e: DragEvent) {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
        drag(false);
    },
    onDrop(e: DragEvent) {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      drag(false);
      void add(Array.from(e.dataTransfer.files));
    },
  };
  const agreed = !!images?.length && consent === images;
  return {
    reading,
    dragging,
    events,
    agreed,
    reset: () => allow(undefined),
    picker: (
      <>
        <input
          ref={input}
          type="file"
          hidden
          multiple
          accept={types.join(',')}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void add(files);
          }}
        />
        <button
          type="button"
          className="om-image-add"
          disabled={locked || reading || (images?.length ?? 0) >= runLimits.frames}
          aria-label="이미지 첨부"
          title="이미지 첨부 · 붙여넣기 또는 끌어놓기 · 최대 6장, 한 장당 15MB"
          onClick={() => input.current?.click()}
        >
          <ImagePlus size={17} />
        </button>
      </>
    ),
    preview: (
      <>
        {!!images?.length && (
          <ImageStrip
            images={images}
            remove={
              locked || reading
                ? undefined
                : (i) => {
                    error('');
                    allow(undefined);
                    change(images.filter((_, k) => k !== i));
                  }
            }
          />
        )}
        {issue && (
          <div className="om-image-error" role="alert">
            {issue}
            <button type="button" aria-label="이미지 오류 닫기" onClick={() => error('')}>
              <X size={14} />
            </button>
          </div>
        )}
      </>
    ),
    consent: (
      <label className="om-image-consent">
        <input
          type="checkbox"
          checked={agreed}
          disabled={locked || reading}
          onChange={(e) => allow(e.target.checked ? images : undefined)}
        />
        이번 요청에 이미지 {images?.length}장을 OpenAI로 전송
      </label>
    ),
  };
}
