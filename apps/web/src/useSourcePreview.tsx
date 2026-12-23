import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AiSettingsData, SourcePreview } from '../../../packages/contracts/ai.ts';
import { api } from './api';
import { previewFiles, setFileIncluded, type DraftFiles } from './execution';

export function useSourcePreview(
  projectId: string | undefined,
  data: AiSettingsData | undefined,
  title: string,
  instruction: string,
  ready: boolean,
  { omitted, change }: DraftFiles,
  boardId?: string,
  projectVersion?: number,
) {
  const auto = !!data?.project.discoveryFolders?.length;
  const active = auto && !!projectId && ready && !!title.trim() && !!instruction.trim();
  const version = data?.version;
  const text = active
    ? JSON.stringify([projectId, projectVersion, boardId, version, title, instruction])
    : '';
  const [settled, setSettled] = useState('');
  useEffect(() => {
    if (!text) {
      setSettled('');
      return;
    }
    const timer = setTimeout(() => setSettled(text), 500);
    return () => clearTimeout(timer);
  }, [text]);
  // A response from a different draft, project or policy must never enable submission.
  const enabled = active && text === settled;
  const q = useQuery({
    queryKey: ['source-preview', projectId, enabled ? settled : ''],
    enabled,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      api<SourcePreview>('/projects/' + encodeURIComponent(projectId!) + '/source-preview', {
        signal,
        key: crypto.randomUUID(),
        body: { version, title, instruction, boardId },
        timeoutMs: 30000,
      }),
  });
  const hidden = projectId ? omitted?.get(projectId) : undefined;
  if (!auto) {
    const fixed = data?.project.sources ?? [];
    const conflicts = fixed.filter((path) => hidden?.has(path));
    return {
      count: fixed.length,
      blocked: conflicts.length > 0,
      stamp: undefined,
      control: (
        <>
          {fixed.join(' · ')}
          {projectId && conflicts.length > 0 && (
            <div role="alert">
              제외한 파일이 고정 자료로 변경되었습니다. {conflicts.join(' · ')}{' '}
              <button
                type="button"
                className="link"
                onClick={() => {
                  let next = omitted;
                  for (const path of conflicts) next = setFileIncluded(next, projectId, path, true);
                  if (next) change(next);
                }}
              >
                이 파일도 포함
              </button>
            </div>
          )}
        </>
      ),
    };
  }
  const preview = enabled && q.isSuccess && q.fetchStatus === 'idle' ? q.data : undefined;
  // Preserve the user's exclusions by path even if an edited instruction reorders results.
  const { selected, excluded } = previewFiles(preview?.files ?? [], hidden);
  const refresh = (
    <button type="button" className="link" onClick={() => void q.refetch()}>
      다시 찾기
    </button>
  );
  const control = preview ? (
    <div className="source-preview">
      <div className="ai-row">
        <strong>
          전송할 파일 {selected.length}개 ·{' '}
          {Math.ceil(selected.reduce((n, f) => n + f.bytes, 0) / 1024)} KiB
        </strong>
        {refresh}
      </div>
      <ul aria-label="전송할 파일과 선택 이유" tabIndex={0}>
        {preview.files.map((f) => (
          <li key={f.path}>
            <label>
              <input
                type="checkbox"
                checked={!hidden?.has(f.path)}
                onChange={(e) => {
                  const checked = e.target.checked;
                  if (projectId) change(setFileIncluded(omitted, projectId, f.path, checked));
                }}
              />
              <code>{f.path}</code>
            </label>
            <small>{hidden?.has(f.path) ? '전송 제외' : f.reason}</small>
          </li>
        ))}
      </ul>
      {!selected.length && <div role="alert">전송할 파일을 한 개 이상 선택하세요.</div>}
      {preview.truncated && (
        <div>탐색 한도에 도달했습니다. 빠진 자료는 프로젝트 설정에서 고정할 수 있습니다.</div>
      )}
    </div>
  ) : enabled && q.isError ? (
    <div role="alert">
      {q.error.message} {refresh}
    </div>
  ) : (
    <div role="status">
      {active
        ? '이 PC에서 관련 파일을 찾고 있습니다.'
        : '제목과 지시 내용을 입력하면 전송할 파일을 먼저 보여 드립니다.'}
    </div>
  );
  return {
    count: preview ? selected.length : undefined,
    blocked: !preview || !selected.length,
    stamp: preview?.stamp,
    excluded,
    control,
  };
}
