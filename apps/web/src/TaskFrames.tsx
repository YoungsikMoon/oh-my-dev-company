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
    setIssue('업무 내용이나 설정이 바뀌었습니다. 첨부 장면을 다시 확인하세요.');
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
        setIssue(error instanceof Error ? error.message : '첨부할 자료를 확인하세요.');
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
      <section className="task-frames" aria-label="이미지와 영상 장면 첨부">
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
            <ImagePlus size={17} aria-hidden="true" /> 이미지·영상 첨부
          </button>
          <small role="status">
            {pending === 'read'
              ? '이 PC에서 장면을 준비하고 있습니다.'
              : frames.length + ' / ' + runLimits.frames + '장'}
          </small>
        </div>
        <small>
          이미지는 한 장당 15MB, 영상은 한 번에 한 개씩 200MB까지 선택하세요. 영상에서 장면을
          자동으로 추출합니다. 원본 파일과 음성은 보내지 않습니다.
        </small>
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
            <small>
              장면을 눌러 확대하고 민감한 정보가 담긴 장면은 제외하세요. 등록한 장면은 이 업무가
              끝나면 앱의 임시 저장 목록에서 삭제됩니다.
            </small>
            <label>
              <input
                type="checkbox"
                required
                checked={consent}
                disabled={!!pending}
                onChange={(e) => setConsent(e.target.checked)}
              />
              이 업무에 첨부한 장면 {frames.length}장을 OpenAI에 전송하는 데 동의합니다.
            </label>
          </>
        )}
        {issue && <small role="alert">{issue}</small>}
      </section>
    ),
  };
}
