import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Dialog, DialogTitle, DialogContent } from '@mui/material';
import { FileText, X, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Comment } from '../../../packages/contracts/index.ts';
import { type ChatFile, chatDocumentExtensions } from '../../../packages/contracts/chatFiles.ts';
import type { ChatAttachments } from './chatAttachments';
import { api } from './api';
import './chatImages.css';

function ImageStrip({ images, remove }: { images: string[]; remove?: (index: number) => void }) {
  const [selected, select] = useState<number>();
  const current = selected !== undefined && images[selected] ? selected : undefined;
  function step(n: number) {
    if (current !== undefined) select((current + n + images.length) % images.length);
  }
  return (
    <>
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
    </>
  );
}

function FileStrip({ files, remove }: { files: ChatFile[]; remove?: (index: number) => void }) {
  const [selected, select] = useState<number>();
  const current = selected !== undefined ? files[selected] : undefined;
  return (
    <>
      {files.map(({ name, text }, i) => {
        const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
        return (
          <div className="om-thumb om-file" key={i}>
            <button
              type="button"
              aria-label={name + ' 미리보기'}
              title={name}
              onClick={() => select(i)}
            >
              <FileText size={19} aria-hidden="true" />
              <span>
                <strong dir="auto">{name}</strong>
                <small>
                  {ext.slice(1).toUpperCase()}
                  {chatDocumentExtensions.includes(ext) ? ' 텍스트' : ''} ·{' '}
                  {text.length.toLocaleString('ko-KR')}자
                </small>
              </span>
            </button>
            {remove && (
              <button
                type="button"
                className="om-thumb-remove"
                aria-label={name + ' 삭제'}
                onClick={() => remove(i)}
              >
                <X size={13} />
              </button>
            )}
          </div>
        );
      })}
      {current && (
        <Dialog
          open
          onClose={() => select(undefined)}
          fullWidth
          maxWidth="md"
          aria-label="첨부 파일 미리보기"
        >
          <DialogTitle className="om-image-title">
            <span dir="auto">{current.name}</span>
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
            <p className="om-file-note">
              텍스트 {current.text.length.toLocaleString('ko-KR')}자 · 원본 파일과 문서 속 이미지,
              서식은 포함하지 않습니다.
            </p>
            <pre className="om-file-text" tabIndex={0}>
              {current.text}
            </pre>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

export function AttachmentStrip({
  images,
  files,
  remove,
}: ChatAttachments & { remove?: (kind: 'images' | 'files', index: number) => void }) {
  return (
    <div className="om-attachments">
      {!!images?.length && (
        <ImageStrip images={images} remove={remove && ((i) => remove('images', i))} />
      )}
      {!!files?.length && (
        <FileStrip files={files} remove={remove && ((i) => remove('files', i))} />
      )}
    </div>
  );
}

export function CommentAttachments({ comment }: { comment: Comment }) {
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
  const path =
    '/posts/' + encodeURIComponent(comment.postId) + '/comments/' + encodeURIComponent(comment.id);
  const images = useQuery({
    queryKey: ['chat-images', comment.postId, comment.id],
    queryFn: ({ signal }) => api<string[]>(path + '/images', { signal }),
    enabled: visible && !!comment.imageCount,
    staleTime: Infinity,
    gcTime: 0,
  });
  const files = useQuery({
    queryKey: ['chat-files', comment.postId, comment.id],
    queryFn: ({ signal }) => api<{ files: ChatFile[] }>(path + '/files', { signal }),
    enabled: visible && !!comment.fileCount,
    staleTime: Infinity,
    gcTime: 0,
  });
  return (
    <div
      className={comment.imageCount ? 'om-saved-files om-saved-images' : 'om-saved-files'}
      ref={root}
    >
      <AttachmentStrip images={images.data} files={files.data?.files} />
      {!!comment.imageCount &&
        !images.data &&
        (images.isError ? (
          <button type="button" className="link" onClick={() => void images.refetch()}>
            이미지 다시 불러오기
          </button>
        ) : (
          <span>이미지 {comment.imageCount}장</span>
        ))}
      {!!comment.fileCount &&
        !files.data &&
        (files.isError ? (
          <button type="button" className="link" onClick={() => void files.refetch()}>
            파일 다시 불러오기
          </button>
        ) : (
          <span>파일 {comment.fileCount}개</span>
        ))}
    </div>
  );
}
