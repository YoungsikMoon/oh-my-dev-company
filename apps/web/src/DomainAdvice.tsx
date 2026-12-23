import { useEffect, useState, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Sparkles, Trash2 } from 'lucide-react';
import type {
  Domain,
  DomainDraft,
  DomainMemory,
  PostDetail,
  Project,
} from '../../../packages/contracts/index.ts';
import type {
  DomainAdvice,
  DomainPreview,
  DomainSuggestion,
  MemorySource,
} from '../../../packages/contracts/domains.ts';
import { api, explain } from './api';
import { projectPath, Editor } from './ManagementForms';
import { DomainForm, initialDomain } from './DomainFields';
import type { DomainProps } from './DomainManager';

const labels: Record<string, string> = {
  project: '프로젝트',
  description: '설명',
  domains: '공유된 도메인',
  domain: '도메인',
  channels: '공유된 도메인의 채널',
  tasks: '최근 업무 제목',
  roles: '활성 역할',
  files: '상대 경로',
  documents: '문서 발췌',
  title: '근거 업무',
  mode: '업무 방식',
  applied: '코드 반영',
  report: '최종 보고 발췌',
};
function Ask({
  project,
  source,
  accept,
}: {
  project: Project;
  source?: MemorySource;
  accept: (result: DomainAdvice) => void;
}) {
  const [preview, setPreview] = useState<DomainPreview>();
  const [error, fail] = useState('');
  const [waiting, wait] = useState(false);
  const controller = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => controller.current?.abort(), []);
  async function request() {
    if (waiting) return;
    const control = new AbortController();
    controller.current = control;
    wait(true);
    fail('');
    try {
      const result = await api<DomainAdvice | DomainPreview>(
        projectPath(project) + '/domain-assist',
        {
          key: crypto.randomUUID(),
          timeoutMs: 160000,
          signal: control.signal,
          body: {
            purpose: source ? 'memory' : 'structure',
            source,
            version: project.version,
            stamp: preview?.stamp,
          },
        },
      );
      if ('stamp' in result) setPreview(result);
      else {
        accept(result);
        setPreview(undefined);
      }
    } catch (e) {
      fail(explain(e));
      setPreview(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="dm-assist">
      <p>
        {source
          ? '최신 완료 보고에서 재사용할 결정과 검증 결과를 요약합니다.'
          : '허용된 파일 경로, 지정 문서 발췌와 업무 정보를 바탕으로 새 도메인을 제안합니다.'}
      </p>
      {preview && (
        <>
          <dl>
            {Object.entries(preview.context).map(([key, value]) => {
              const rows = Array.isArray(value) ? value : [value];
              if (!rows.length || value === '') return null;
              return (
                <div key={key}>
                  <dt>{labels[key] ?? key}</dt>
                  <dd>
                    {rows
                      .map((row) =>
                        key === 'roles'
                          ? (project.members.find((m) => m.role === row)?.position ?? row)
                          : key === 'mode'
                            ? row === 'analysis'
                              ? '분석'
                              : '개발'
                            : key === 'applied' && preview.context.mode === 'analysis'
                              ? '해당 없음'
                              : typeof row === 'object'
                                ? row.path + '\n' + row.excerpt
                                : typeof row === 'boolean'
                                  ? row
                                    ? '반영'
                                    : '미반영'
                                  : row,
                      )
                      .join('\n')}
                  </dd>
                </div>
              );
            })}
          </dl>
          <small>
            위 자료를 OpenAI에 한 번 보냅니다. {preview.model} 사용량이 발생할 수 있습니다.{' '}
            {source ? '초안은 검토 후 저장하세요.' : '기존 채널이나 업무는 이동하지 않습니다.'}
          </small>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button type="button" className="outline" disabled={waiting} onClick={request}>
        <Sparkles size={15} />
        {waiting
          ? preview
            ? 'AI 응답 대기 중…'
            : '확인 중…'
          : preview
            ? source
              ? '전송하고 요약하기'
              : '전송하고 추천받기'
            : '전송할 자료 확인'}
      </button>
    </div>
  );
}

type Choice = {
  draft: DomainDraft;
  selected: boolean;
  reason: string;
  existingChannels: string[];
  existingTasks?: string[];
};
function choice(item: DomainSuggestion): Choice {
  const { reason, existingChannels, existingTasks, ...draft } = item;
  return { draft, reason, existingChannels, existingTasks, selected: true };
}
export function DomainIdeas({ project, busy, save, close, show, openAi }: DomainProps) {
  const [version] = useState(project.version);
  const [list, setList] = useState<Choice[]>();
  const selected = list?.filter((item) => item.selected) ?? [];
  const names = selected.map((item) => item.draft.name.trim());
  const duplicate = names.some(
    (name, i) =>
      names.findIndex((n) => n.toLowerCase() === name.toLowerCase()) !== i ||
      project.domains?.some((d) => d.name.toLowerCase() === name.toLowerCase()),
  );
  function change(index: number, patch: Partial<DomainDraft>) {
    const before = list![index].draft.name;
    setList(
      list!.map(({ draft, ...item }, i) => {
        if (i === index) return { ...item, draft: { ...draft, ...patch } };
        if (patch.name !== undefined && draft.relatedNames?.includes(before))
          return {
            ...item,
            draft: {
              ...draft,
              relatedNames: draft.relatedNames.map((n) => (n === before ? patch.name! : n)),
            },
          };
        return { ...item, draft };
      }),
    );
  }
  return (
    <Editor
      title="AI로 도메인 구성하기"
      label={'추천 구성 적용 · ' + selected.length + '개'}
      close={close}
      busy={busy}
      stale={version !== project.version}
      disabled={!names.length || names.includes('') || duplicate}
      submit={() =>
        save(projectPath(project) + '/domains', {
          op: 'create',
          version,
          items: selected.map(({ draft }) => ({
            ...draft,
            relatedNames: draft.relatedNames
              ?.map((n) => n.trim())
              .filter((n) => names.includes(n) && n !== draft.name.trim()),
          })),
        })
      }
    >
      {!list ? (
        <>
          <Ask
            project={project}
            accept={(result) => {
              if ('items' in result) setList(result.items.map(choice));
            }}
          />
          <div className="dm-actions">
            <button type="button" className="plain" onClick={openAi}>
              AI 작업 환경 열기
            </button>
            <button type="button" className="link" onClick={() => show('new-domain')}>
              추천 없이 직접 만들기
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            {list.length
              ? '선택한 도메인과 새 채널만 추가합니다. 구성 편집에서 내용을 바꿀 수 있습니다.'
              : '새 도메인으로 추천할 항목이 없습니다. 직접 추가할 수 있습니다.'}
          </p>
          {duplicate && <p role="alert">중복된 도메인 이름을 변경해 주세요.</p>}
          {list.map(({ draft, selected: checked, reason, existingChannels, existingTasks }, i) => (
            <div key={i} className="dm-idea">
              <label className="mg-toggle">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setList(
                      list.map((entry, j) => (i === j ? { ...entry, selected: !checked } : entry)),
                    )
                  }
                />
                {draft.name || '새 도메인'}
                <small>채널 {draft.presets.length}개</small>
              </label>
              {reason && <p>{reason}</p>}
              {!!existingTasks?.length && (
                <small>분류를 추천하는 업무 · {existingTasks.join(', ')} (이동하지 않음)</small>
              )}
              {!!existingChannels.length && (
                <small>기존 채널 이동 검토 · {existingChannels.join(', ')} (별도 이동)</small>
              )}
              <details open={!reason || undefined}>
                <summary>구성 편집</summary>
                <fieldset className="mg-fields" disabled={!checked}>
                  <DomainForm
                    project={project}
                    d={draft}
                    peers={list
                      .filter((other, j) => j !== i && other.selected)
                      .map((a) => a.draft.name)
                      .filter(Boolean)}
                    review
                    change={(patch) => change(i, patch)}
                  />
                </fieldset>
              </details>
            </div>
          ))}
          <button
            className="link"
            type="button"
            disabled={list.length >= 20}
            onClick={() =>
              setList([
                ...list,
                { selected: true, reason: '', existingChannels: [], draft: initialDomain() },
              ])
            }
          >
            <Plus size={15} />
            직접 추가
          </button>
        </>
      )}
    </Editor>
  );
}

export function DomainKnowledge({
  domain,
  postId,
  project,
  save,
  busy,
  close,
  openPost,
}: DomainProps & { domain: Domain; postId?: string }) {
  const [version] = useState(project.version);
  const [selected, select] = useState<DomainMemory>();
  const [remove, confirm] = useState(false);
  const [text, write] = useState('');
  const [draft, review] = useState(false);
  const [confirmed, check] = useState(false);
  const detail = useQuery({
    queryKey: ['post', postId, project.id, '', domain.id],
    enabled: !!postId,
    queryFn: ({ signal }) =>
      api<PostDetail>(
        '/posts/' +
          encodeURIComponent(postId!) +
          '?projectId=' +
          encodeURIComponent(project.id) +
          '&domainId=' +
          encodeURIComponent(domain.id),
        { signal },
      ),
    staleTime: 0,
  });
  const post = detail.data;
  const source =
    post &&
    post.projectId === project.id &&
    project.boards.some((b) => b.id === post.boardId && b.domainId === domain.id)
      ? { domainId: domain.id, postId: post.id, runId: post.runId }
      : undefined;
  const [reviewRun, setReviewRun] = useState('');
  // Refreshes may bring a new round. Never attach a draft to a different report.
  useEffect(() => {
    if (post?.runId && !detail.isFetching) setReviewRun((previous) => previous || post.runId);
  }, [post?.runId, detail.isFetching]);
  const existing = post && domain.memories.find((m) => m.runId === post.runId);
  const report = post?.comments.find((c) => c.kind === 'report' && c.runId === post.runId);
  const unapproved = report?.actual && report.mode === 'development' && !report.appliedAt;
  const update = (s: string) => {
    write(s);
    check(false);
  };
  return (
    <Editor
      title={domain.name + ' · 업무 지식'}
      label={remove ? '삭제' : selected || existing ? '수정 저장' : '지식 저장'}
      busy={busy}
      destructive={remove}
      close={close}
      stale={version !== project.version || (!!reviewRun && reviewRun !== post?.runId)}
      disabled={
        !remove &&
        (!text.trim() ||
          (draft && !confirmed) ||
          (!!postId &&
            (!source ||
              !reviewRun ||
              !report ||
              post?.status !== 'succeeded' ||
              !!unapproved ||
              detail.isFetching ||
              detail.isError)))
      }
      submit={() =>
        save(projectPath(project) + '/domains', {
          version,
          domainId: domain.id,
          ...(remove
            ? { op: 'forget', memoryId: selected?.id }
            : { op: 'remember', text, memoryId: selected?.id ?? existing?.id, ...source }),
        })
      }
    >
      {remove ? (
        <>
          <strong>이 지식을 삭제할까요?</strong>
          <p>{selected?.text}</p>
          <small>원본 업무와 보고는 유지됩니다.</small>
        </>
      ) : (
        <>
          {postId &&
            (!source || detail.isError ? (
              <p role="status">
                {detail.isPending
                  ? '보고를 확인하고 있습니다.'
                  : '이 도메인에 속한 업무를 다시 선택해 주세요.'}
              </p>
            ) : (
              <>
                <details className="dm-extra">
                  <summary>근거 보고 · {post?.title}</summary>
                  <p className="dm-report">{report?.body}</p>
                </details>
                {post?.status !== 'succeeded' ? (
                  <p role="alert">최신 업무가 완료된 후 등록하세요.</p>
                ) : unapproved ? (
                  <p role="alert">원본에 반영된 뒤 개발 결과를 저장할 수 있습니다.</p>
                ) : !report?.actual ? (
                  <small>모의 보고는 AI가 참고할 지식에서 제외됩니다.</small>
                ) : !domain.share ? (
                  <small>
                    AI 요약은 도메인 설정에서 AI 맥락 공유를 허용한 후 사용할 수 있습니다.
                  </small>
                ) : (
                  !draft &&
                  !text && (
                    <Ask
                      project={project}
                      source={source}
                      accept={(result) => {
                        if ('text' in result) {
                          update(result.text);
                          review(true);
                          setReviewRun(source.runId);
                        }
                      }}
                    />
                  )
                )}
                {existing && (
                  <button className="link" type="button" onClick={() => update(existing.text)}>
                    등록된 지식 불러오기
                  </button>
                )}
              </>
            ))}
          <label>
            {draft ? 'AI가 작성한 초안' : selected || existing ? '지식 수정' : '새 지식'}
            <textarea
              maxLength={1200}
              rows={4}
              value={text}
              onChange={(e) => update(e.target.value)}
              placeholder="확인된 결정, 검증 결과나 회귀 주의점을 적어 주세요."
            />
          </label>
          {draft && (
            <label className="mg-toggle">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => check(e.target.checked)}
              />
              근거 보고와 실제 반영 여부를 확인했습니다.
            </label>
          )}
          <small>
            {domain.share
              ? '관련 업무 시 OpenAI에 공유될 수 있습니다.'
              : 'AI 맥락 공유가 꺼져 있습니다.'}{' '}
            90일이 지난 지식과 이 도메인의 새 코드 반영 전에 보고에서 저장한 지식은 재검토할 때까지
            제외됩니다.
          </small>
          {!postId && (
            <>
              {selected && (
                <button
                  className="link"
                  type="button"
                  onClick={() => {
                    select(undefined);
                    write('');
                  }}
                >
                  수정 취소
                </button>
              )}
              {domain.memories.map((m) => (
                <article className="dm-idea" key={m.id}>
                  <small>
                    {m.updatedAt.slice(0, 10)}
                    {m.stale && ' · 재검토 필요'}
                    {m.synthetic && ' · 모의 보고'}
                  </small>
                  <p className="dm-report">{m.text}</p>
                  <div className="dm-actions">
                    {m.postId && openPost && (
                      <button
                        type="button"
                        title={m.runId}
                        className="link"
                        onClick={() => openPost(m.postId!, m.runId)}
                      >
                        {m.title || '근거 보고'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="plain"
                      onClick={() => {
                        select(m);
                        write(m.text);
                      }}
                    >
                      {m.stale ? '재검토' : '수정'}
                    </button>
                    <button
                      type="button"
                      className="plain"
                      onClick={() => {
                        select(m);
                        confirm(true);
                      }}
                    >
                      <Trash2 size={14} />
                      삭제
                    </button>
                  </div>
                </article>
              ))}
            </>
          )}
        </>
      )}
    </Editor>
  );
}
