import { t as tr, locale } from './i18n.ts';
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
            aria-label={tr('chat.zoomImage', { index: i + 1 })}
          >
            <img alt={tr('chat.attachmentAlt', { index: i + 1 })} loading="lazy" src={url} />
          </button>
          {remove && (
            <button
              type="button"
              className="om-thumb-remove"
              aria-label={tr('chat.removeImage', { index: i + 1 })}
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
          aria-label={tr('chat.imagePreview')}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') step(-1);
            if (e.key === 'ArrowRight') step(1);
          }}
        >
          <DialogTitle className="om-image-title">
            {tr('chat.image2')} {current + 1} / {images.length}
            {images.length > 1 && (
              <>
                <button
                  type="button"
                  className="icon"
                  onClick={() => step(-1)}
                  aria-label={tr('chat.previousImage')}
                >
                  <ChevronLeft size={19} />
                </button>
                <button
                  type="button"
                  className="icon"
                  onClick={() => step(1)}
                  aria-label={tr('chat.nextImage')}
                >
                  <ChevronRight size={19} />
                </button>
              </>
            )}
            <button
              type="button"
              className="icon"
              aria-label={tr('chat.closePreview')}
              onClick={() => select(undefined)}
            >
              <X size={19} />
            </button>
          </DialogTitle>
          <DialogContent>
            <img
              className="om-image-large"
              src={images[current]}
              alt={tr('chat.attachmentAlt', { index: current + 1 })}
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
              aria-label={tr('chat.previewFile', { name })}
              title={name}
              onClick={() => select(i)}
            >
              <FileText size={19} aria-hidden="true" />
              <span>
                <strong dir="auto">{name}</strong>
                <small>
                  {ext.slice(1).toUpperCase()}
                  {chatDocumentExtensions.includes(ext) ? tr('chat.text') : ''} ·{' '}
                  {tr('chat.charsCount', {
                    count: text.length,
                    number: text.length.toLocaleString(locale()),
                  })}
                </small>
              </span>
            </button>
            {remove && (
              <button
                type="button"
                className="om-thumb-remove"
                aria-label={tr('chat.removeFile', { name })}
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
          aria-label={tr('chat.attachmentPreview')}
        >
          <DialogTitle className="om-image-title">
            <span dir="auto">{current.name}</span>
            <button
              type="button"
              className="icon"
              aria-label={tr('chat.closePreview')}
              onClick={() => select(undefined)}
            >
              <X size={19} />
            </button>
          </DialogTitle>
          <DialogContent>
            <p className="om-file-note">
              {tr('chat.extractedText', {
                length: tr('chat.charsCount', {
                  count: current.text.length,
                  number: current.text.length.toLocaleString(locale()),
                }),
              })}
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
            {tr('chat.reloadImages')}
          </button>
        ) : (
          <span>{tr('chat.imageCount', { count: comment.imageCount })}</span>
        ))}
      {!!comment.fileCount &&
        !files.data &&
        (files.isError ? (
          <button type="button" className="link" onClick={() => void files.refetch()}>
            {tr('chat.reloadFiles')}
          </button>
        ) : (
          <span>{tr('chat.fileCount', { count: comment.fileCount })}</span>
        ))}
    </div>
  );
}
