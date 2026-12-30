import { t as tr } from './i18n.ts';
import { useLayoutEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import type { LiveChoice } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import { Frames } from './Frames';
import { mediaFiles, prepareMedia, runLimits, type Frame } from './skillRunFiles';

// The preview is dialog-local. Draft storage and the retry queue only ever see
// the server-issued reference, never a filename, object URL or image bytes.
export function useTaskFrames(
  projectId: string,
  boardId: string,
  version: number | undefined,
  submission: string,
) {
  const input = useRef<HTMLInputElement>(null);
  const reading = useRef<AbortController | null>(null);
  const uploading = useRef<AbortController | null>(null);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [consent, setConsent] = useState(false);
  const [issue, setIssue] = useState('');
  const [pending, setPending] = useState<'read' | 'upload' | ''>('');

  useLayoutEffect(() => {
    setFrames([]);
    setConsent(false);
    setIssue('');
    setPending('');
    return () => {
      reading.current?.abort();
      uploading.current?.abort();
      reading.current = uploading.current = null;
    };
  }, [projectId, boardId, version]);

  useLayoutEffect(() => {
    if (!uploading.current) return;
    uploading.current.abort();
    uploading.current = null;
    setPending('');
    setConsent(false);
    setIssue(tr('tasks.taskOrSettingsChangedReviewAttachedFramesAgain'));
  }, [submission]);

  async function select(files: File[]) {
    if (!files.length || reading.current || uploading.current) return;
    const controller = new AbortController();
    reading.current = controller;
    setPending('read');
    setConsent(false);
    setIssue('');
    try {
      const next = await prepareMedia(files, frames, controller.signal);
      if (!controller.signal.aborted) setFrames(next);
    } catch (error) {
      if (!controller.signal.aborted)
        setIssue(error instanceof Error ? error.message : tr('tasks.reviewAttachments'));
    } finally {
      if (reading.current === controller) {
        reading.current = null;
        setPending('');
      }
    }
  }

  async function send(live: LiveChoice | undefined, submit: (live?: LiveChoice) => void) {
    if (reading.current || uploading.current) return;
    if (!frames.length) return submit(live);
    if (!consent || !live || live.version !== version) return;
    const controller = new AbortController();
    uploading.current = controller;
    setPending('upload');
    setIssue('');
    try {
      const { id } = await api<{ id: string }>('/ai/skill-frames', {
        key: crypto.randomUUID(),
        body: { projectId, version, images: frames.map((frame) => frame.url) },
        signal: controller.signal,
      });
      if (!controller.signal.aborted) submit({ ...live, framesId: id });
    } catch (error) {
      if (!controller.signal.aborted) setIssue(explain(error));
    } finally {
      if (uploading.current === controller) {
        uploading.current = null;
        setPending('');
      }
    }
  }

  return {
    send,
    invalid: !!pending || (!!frames.length && !consent),
    uploading: pending === 'upload',
    control: version !== undefined && (
      <section className="task-frames" aria-label={tr('tasks.attachImagesAndVideoFrames')}>
        <div>
          <input
            ref={input}
            hidden
            type="file"
            multiple
            accept={mediaFiles}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void select(files);
            }}
          />
          <button
            type="button"
            className="outline"
            disabled={!!pending || frames.length >= runLimits.frames}
            onClick={() => input.current?.click()}
          >
            <ImagePlus size={17} aria-hidden="true" /> {tr('tasks.attachMedia')}
          </button>
          <small role="status">
            {pending === 'read'
              ? tr('tasks.preparingFramesOnThisPc')
              : tr('chat.frameUsage', { used: frames.length, limit: runLimits.frames })}
          </small>
        </div>
        <small>{tr('tasks.imagesUpTo15MbEachChooseOne')}</small>
        {!!frames.length && (
          <>
            <Frames
              frames={frames}
              remove={
                pending
                  ? undefined
                  : (index) => {
                      setFrames(frames.filter((_, i) => i !== index));
                      setConsent(false);
                      setIssue('');
                    }
              }
            />
            <small>{tr('tasks.zoomInToCheckForSensitiveDetailsAnd')}</small>
            <label>
              <input
                type="checkbox"
                required
                checked={consent}
                disabled={!!pending}
                onChange={(e) => setConsent(e.target.checked)}
              />
              {tr('chat.sendFramesConsent', { count: frames.length })}
            </label>
          </>
        )}
        {issue && <small role="alert">{issue}</small>}
      </section>
    ),
  };
}
