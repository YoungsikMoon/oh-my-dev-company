import { t as tr } from './i18n.ts';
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
              {tr('chat.anExcludedFileIsNowPinned')} {conflicts.join(' · ')}{' '}
              <button
                type="button"
                className="link"
                onClick={() => {
                  let next = omitted;
                  for (const path of conflicts) next = setFileIncluded(next, projectId, path, true);
                  if (next) change(next);
                }}
              >
                {tr('chat.includeThisFile')}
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
      {tr('chat.searchAgain')}
    </button>
  );
  const control = preview ? (
    <div className="source-preview">
      <div className="ai-row">
        <strong>
          {tr('chat.filesToShare')} {selected.length}
          {tr('tasks.itemDivider')} {Math.ceil(selected.reduce((n, f) => n + f.bytes, 0) / 1024)}{' '}
          KiB
        </strong>
        {refresh}
      </div>
      <ul aria-label={tr('chat.selectedFilesAndReasons')} tabIndex={0}>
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
            <small>{hidden?.has(f.path) ? tr('chat.exclude') : f.reason}</small>
          </li>
        ))}
      </ul>
      {!selected.length && <div role="alert">{tr('chat.selectAtLeastOneFileToShare')}</div>}
      {preview.truncated && <div>{tr('chat.searchLimitReachedPinMissingFilesInProject')}</div>}
    </div>
  ) : enabled && q.isError ? (
    <div role="alert">
      {q.error.message} {refresh}
    </div>
  ) : (
    <div role="status">
      {active
        ? tr('chat.findingRelevantFilesOnThisPc')
        : tr('chat.enterATitleAndInstructionsToPreviewShared')}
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
