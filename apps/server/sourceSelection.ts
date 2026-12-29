import type { AiSettingsData, SourcePreview } from '../../packages/contracts/ai.ts';
import { discoveryIndex, type IndexContext } from './knowledgeIndex.ts';
import { digest } from './analysisPolicy.ts';
import { readGuides, readSources } from './inventory-files.ts';
import { discoverSources } from './sourceDiscovery.ts';
import { reject } from './projects.ts';

// The same local selection runs for the preview and the worker. No file text crosses the preview API.
export function selectSources(
  root: string,
  data: AiSettingsData,
  title: string,
  instruction: string,
  excluded: number[] = [],
  domainPaths: string[] = [],
  indexContext?: IndexContext,
) {
  const policy = data.project;
  const folders = policy.discoveryFolders;
  // This call only. Re-read the final selection for permission checks and the approval stamp.
  const fresh = new Map<string, ReturnType<typeof readSources>[number]>();
  const auto = folders?.length
    ? discoverSources(
        root,
        folders,
        title.trim() + '\n' + instruction.trim(),
        policy.sources,
        domainPaths,
        discoveryIndex(indexContext, root, policy, fresh),
        fresh,
      )
    : undefined;
  const requested = auto?.paths ?? policy.sources;
  if (!requested.length)
    reject(
      '관련 파일을 찾지 못했습니다. 업무에 파일명이나 함수명을 쓰거나 프로젝트 설정에서 파일을 지정하세요.',
      409,
    );
  const sources = readSources(root, requested, !!auto);
  const paths = sources.map((file) => file.path);
  const guides = policy.useGuides ? readGuides(root) : [];
  const baseline = digest([sources, guides]);
  const preview: SourcePreview | undefined = auto
    ? {
        files: auto.files,
        scanned: auto.scanned,
        truncated: auto.truncated,
        stamp: digest([root, data.version, title.trim(), instruction.trim(), folders, baseline]),
      }
    : undefined;
  if (!excluded.length) return { paths, sources, guides, baseline, preview };
  if (!preview || excluded.some((i) => i < 0 || i >= paths.length))
    reject('제외할 파일 목록이 바뀌었습니다.', 409);
  const selected = sources.filter((_, i) => !excluded.includes(i));
  if (!selected.length) reject('전송할 파일을 한 개 이상 선택하세요.', 409);
  return {
    paths: selected.map((f) => f.path),
    sources: selected,
    guides,
    baseline: digest([selected, guides]),
    preview,
  };
}
