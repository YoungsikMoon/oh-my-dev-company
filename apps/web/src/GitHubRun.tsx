import { t as tr } from './i18n.ts';
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { api, explain } from './api';
import { githubStatus, recordedCommitUrl } from './githubStatus';

export type GitHubStage = {
  id: string;
  kind: 'approval' | 'push' | 'ci' | 'decision';
  title: string;
  status: 'waiting' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown' | 'incomplete';
  detail: string;
  url?: string;
  commit?: string;
  time: string;
  role?: string;
  route?: { domainId: string; domainName: string; boardId: string; boardName: string };
};
export type Job = { name: string; status: string; seconds?: number; step?: string; url?: string };
export type Target = {
  remote: string;
  branch: string;
  workflow: string;
  checks: string[];
  deployment: 'none' | 'automatic' | 'unknown' | 'test' | 'production';
  databaseChange?: boolean;
  pullRequest?: boolean;
  rate?: number;
};
export type TargetReview = Target & {
  repo: string;
  head: string;
  login: string;
  workflowName: string;
  workflowId: number;
  protected: boolean;
  already?: boolean;
  reason?: string;
};
export type Proposal = {
  branch: string;
  base: string;
  mode: 'create' | 'merge' | 'observe';
  exists?: boolean;
  title?: string;
  body?: string;
  number?: number;
  url?: string;
  merged?: string;
  draft?: boolean;
  review?: string;
  requested?: number;
  mergeState?: string;
  checks?: { status: string; url?: string; run?: number; attempt?: number };
};
export type TargetResult = {
  proposal?: Proposal;
  mergeUrl?: string;
  target: TargetReview;
  status: string;
  detail: string;
  url?: string;
  commitUrl?: string;
  run?: number;
  attempt?: number;
  jobs?: Job[];
  category?: string;
  issue?: string;
  runId?: number;
  cost?: number;
  minutes?: number;
};
export type GitHubRun = {
  history?: { results: TargetResult[]; report: string; time: string }[];
  status:
    | 'idle'
    | 'waiting'
    | 'running'
    | 'succeeded'
    | 'failed'
    | 'incomplete'
    | 'unknown'
    | 'cancelled';
  stages: GitHubStage[];
  results: TargetResult[];
  enabled: boolean;
  revision: number;
  report?: string;
  commit?: string;
  startedAt?: string;
  updatedAt?: string;
  decision?: string;
  canRemediate?: boolean;
  paused?: boolean;
  repair?: { state: 'queued' | 'started' | 'blocked'; runId?: string };
};
export const runUrl = (id: string) => '/runs/' + encodeURIComponent(id) + '/github';
export function useGitHubRun(runId?: string): GitHubRun | undefined {
  return useDeliveryQuery(runId).data;
}
export function useDeliveryQuery(runId?: string) {
  return useQuery({
    queryKey: ['github-run', runId],
    enabled: !!runId,
    staleTime: 0,
    queryFn: ({ signal }) => api<GitHubRun>(runUrl(runId!), { signal }),
    refetchInterval: (q) =>
      !q.state.data?.paused &&
      (['running', 'unknown'].includes(q.state.data?.status ?? '') ||
        q.state.data?.repair?.state === 'queued')
        ? 3000
        : false,
  });
}
export function GitHubSummary({ id }: { id: string }) {
  const d = useGitHubRun(id);
  if (!d || d.status === 'idle') return null;
  return (
    <div>
      <div className="om-meta" role="status">
        {githubStatus(d)}
      </div>
      {d.results.map((result, index) => {
        const { target, url, run } = result;
        const commitUrl = recordedCommitUrl(result, d.commit);
        return (
          (commitUrl || url) && (
            <div className="om-buttons" key={index}>
              <span>
                {target.repo} · {target.branch}
              </span>
              {commitUrl && (
                <GitHubLink runId={id} url={commitUrl}>
                  {tr('delivery.viewCommit')}
                </GitHubLink>
              )}
              {url && (
                <GitHubLink runId={id} url={url}>
                  Actions{run ? ' #' + run : ''}
                </GitHubLink>
              )}
            </div>
          )
        );
      })}
    </div>
  );
}
export function GitHubLink({
  runId,
  url,
  children,
}: {
  runId: string;
  url: string;
  children: ReactNode;
}) {
  const [error, setError] = useState('');
  return (
    <>
      <button
        type="button"
        className="link"
        onClick={async () => {
          setError('');
          try {
            await api(runUrl(runId) + '/open', { body: { url }, key: crypto.randomUUID() });
          } catch (e) {
            setError(explain(e));
          }
        }}
      >
        {children} <ExternalLink size={13} />
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
