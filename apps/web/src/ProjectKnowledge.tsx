import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookPlus, ChevronDown, FileSearch, Plus, RefreshCw } from 'lucide-react';
import type { Project } from '../../../packages/contracts/index.ts';
import type {
  KnowledgeInput,
  KnowledgeMemory,
  KnowledgeView,
} from '../../../packages/contracts/knowledge.ts';
import { api, client, explain } from './api';
import { Editor, projectPath } from './ManagementForms';
import {
  canShareWithAgent,
  matchesText,
  memoryAccess,
  memoryDraft,
  memoryScope,
  moveMemory,
} from './knowledgeView';
import './projectKnowledge.css';

type Props = {
  project: Project;
  demo: boolean;
  blocked: boolean;
  openPost?: (id: string) => void;
  openEditor?: (edit: string) => void;
  openAi: () => void;
};
type Write = Exclude<KnowledgeInput, { op: 'read' }>;
type Save = (input: Write) => Promise<boolean>;
type Actions = { busy: boolean; disabled: boolean; close: () => void; save: Save; error: string };
type Edit = {
  op: 'save' | 'delete' | 'reset';
  memory?: KnowledgeMemory;
  sourcePostId?: string;
  revision: number;
};
const kinds = { owner: '대표 확인', verified: '검증 기록', inferred: 'AI 추정' };
const date = (iso: string) =>
  new Date(iso).toLocaleString('ko-KR', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export function ProjectKnowledge(props: Props) {
  const { project, demo, blocked, openPost, openEditor, openAi } = props;
  const path = projectPath(project) + '/knowledge';
  const key = ['knowledge', project.id];
  // Memories stay out of local/session storage. Drop the cache on leaving this project.
  const query = useQuery({
    queryKey: key,
    gcTime: 0,
    staleTime: 0,
    queryFn: ({ signal }) =>
      api<KnowledgeView>(path, {
        signal,
        key: crypto.randomUUID(),
        body: { op: 'read' },
        timeoutMs: 30000,
      }),
  });
  const data = query.data;
  const [editing, edit] = useState<Edit>();
  const [filter, search] = useState('');
  const [all, expand] = useState(false);
  const [showHistory, setHistory] = useState(false);
  const [error, fail] = useState('');
  const [notice, notify] = useState('');
  const [pending, start] = useState<Write['op']>();
  const lock = useRef(false);
  const disabled = blocked || project.archived || query.isFetching || query.isError;
  const locked = disabled || !!pending;
  const close = () => {
    edit(undefined);
    fail('');
  };
  const save: Save = async (input) => {
    if (disabled || lock.current || input.revision !== data?.revision) return false;
    lock.current = true;
    start(input.op);
    fail('');
    notify('');
    try {
      const saved = await api<KnowledgeView>(path, {
        key: crypto.randomUUID(),
        body: input,
        timeoutMs: 120000,
      });
      await client.cancelQueries({ queryKey: key });
      client.setQueriesData<KnowledgeView>({ queryKey: key, exact: true }, (current) =>
        current && current.revision > saved.revision ? current : saved,
      );
      if (input.op === 'save' || input.op === 'delete') {
        void client.invalidateQueries({ queryKey: ['projects'] });
        void client.invalidateQueries({ queryKey: ['ai', project.id] });
      }
      if (input.op === 'save') {
        search('');
        expand(false);
      }
      notify(
        {
          save: '기억을 저장했습니다.',
          delete: '기억을 삭제했습니다.',
          reset: '파일 분석 기록을 초기화했습니다.',
          refresh: '파일 구조를 확인했습니다.',
        }[input.op],
      );
      return true;
    } catch (e) {
      fail(explain(e));
      void client.invalidateQueries({ queryKey: key, exact: true });
      return false;
    } finally {
      lock.current = false;
      start(undefined);
    }
  };
  if (!data)
    return query.isError ? (
      <p className="know-notice" role="alert">
        프로젝트 지식을 불러오지 못했습니다.{' '}
        <button type="button" className="link" onClick={() => void query.refetch()}>
          다시 조회
        </button>
      </p>
    ) : (
      <p role="status">프로젝트 지식을 불러오는 중입니다.</p>
    );
  const domain = (id?: string) => project.domains?.find((d) => d.id === id)?.name;
  const title = (id: string) => data.history.find((p) => p.postId === id)?.title ?? '이전 업무';
  const scope = (item: KnowledgeMemory) =>
    item.postId
      ? '업무 · ' + title(item.postId)
      : item.domainId
        ? (domain(item.domainId) ?? '이전 도메인')
        : '프로젝트 전체';
  const memories = data.memories.filter((m) =>
    matchesText(
      filter,
      m.text,
      scope(m),
      kinds[m.source],
      memoryAccess(m),
      m.sourcePostId ? title(m.sourcePostId) : '',
    ),
  );
  const begin = (entry: Omit<Edit, 'revision'>) => {
    fail('');
    notify('');
    edit({ ...entry, revision: data.revision });
  };
  return (
    <section className="know">
      <header className="know-head">
        <div>
          <h2>저장한 기억 {data.memories.length}건</h2>
          <p className="mg-text">
            반복해서 쓰는 규칙이나 해결 방법을 남겨 두세요. 공유할 항목은 직접 선택합니다.
          </p>
        </div>
        <button
          type="button"
          className="primary"
          disabled={locked}
          onClick={() => begin({ op: 'save' })}
        >
          <Plus size={16} />
          기억 추가
        </button>
      </header>
      {project.archived && (
        <p className="mg-text">보관한 프로젝트의 기억과 파일 구조는 읽기만 가능합니다.</p>
      )}
      {query.isError && (
        <p className="know-notice" role="alert">
          최신 기록을 확인하지 못했습니다.{' '}
          <button type="button" className="link" onClick={() => void query.refetch()}>
            다시 조회
          </button>
        </p>
      )}
      {!editing && error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="know-notice">
          {notice}
        </p>
      )}
      <div className="know-columns">
        <div>
          {!!data.memories.length && (
            <input
              type="search"
              placeholder="내용, 적용 범위, 공유 대상 검색"
              aria-label="저장한 기억 검색"
              value={filter}
              onChange={(e) => {
                search(e.target.value);
                expand(false);
              }}
            />
          )}
          {!memories.length && (
            <p className="know-empty">
              {filter
                ? '조건에 맞는 기억이 없습니다.'
                : '아직 저장한 기억이 없습니다. 최근 업무에서 참고할 내용을 남길 수도 있습니다.'}
            </p>
          )}
          <ul className="know-list">
            {(all ? memories : memories.slice(0, 5)).map((m) => (
              <li key={m.id}>
                <div className="know-meta">
                  <b>{scope(m)}</b>
                  <span className={m.stale ? 'know-stale' : ''}>{memoryAccess(m)}</span>
                </div>
                <p>{m.text}</p>
                {m.sourcePostId && openPost && (
                  <button
                    type="button"
                    className="link know-title"
                    onClick={() => openPost(m.sourcePostId!)}
                  >
                    근거 업무 · {title(m.sourcePostId)}
                  </button>
                )}
                <div className="know-meta">
                  <span>
                    {kinds[m.source]} · <time dateTime={m.updatedAt}>{date(m.updatedAt)}</time>
                  </span>
                  <div className="know-controls">
                    <button
                      type="button"
                      className="link"
                      disabled={locked}
                      onClick={() => begin({ op: 'save', memory: m })}
                    >
                      {m.stale ? '재검토' : '수정'}
                    </button>
                    <button
                      type="button"
                      className="plain"
                      disabled={locked}
                      onClick={() => begin({ op: 'delete', memory: m })}
                    >
                      삭제
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {memories.length > 5 && (
            <button className="link" type="button" onClick={() => expand(!all)}>
              {all ? '접기' : '검색 결과 ' + memories.length + '건 모두 보기'}
            </button>
          )}
          {openEditor && project.domains?.some((d) => !d.archived && d.memories.length > 0) && (
            <details className="know-more">
              <summary>도메인에 따로 저장한 업무 지식</summary>
              {project.domains
                .filter((d) => !d.archived && d.memories.length > 0)
                .map((d) => (
                  <button
                    className="link know-title"
                    type="button"
                    key={d.id}
                    onClick={() => openEditor('memory:' + d.id)}
                  >
                    {d.name} · {d.memories.length}건
                  </button>
                ))}
            </details>
          )}
        </div>
        <section className="know-history">
          <h2>최근 업무</h2>
          {!data.history.length && (
            <p className="mg-text">업무를 진행하면 여기에서 이전 기록을 확인할 수 있습니다.</p>
          )}
          <ul className="know-list">
            {(showHistory ? data.history : data.history.slice(0, 4)).map((entry) => (
              <li key={entry.postId}>
                <div className="know-meta">
                  <span>
                    {domain(entry.domainId) ?? '프로젝트'} ·{' '}
                    {entry.verified ? '검증 근거 있음' : '검증 미확인'}
                  </span>
                </div>
                {openPost ? (
                  <button
                    type="button"
                    className="link know-title"
                    onClick={() => openPost(entry.postId)}
                  >
                    {entry.title}
                  </button>
                ) : (
                  <b>{entry.title}</b>
                )}
                {!!entry.files?.length && (
                  <details>
                    <summary>분석 범위 내 참고·변경 파일 {entry.files.length}개</summary>
                    <ul>
                      {entry.files.map((file) => (
                        <li key={file}>{file}</li>
                      ))}
                    </ul>
                  </details>
                )}
                <div className="know-meta">
                  <time dateTime={entry.updatedAt}>{date(entry.updatedAt)}</time>
                  <button
                    type="button"
                    className="link"
                    disabled={locked}
                    onClick={() => begin({ op: 'save', sourcePostId: entry.postId })}
                  >
                    <BookPlus size={15} />
                    기억 남기기
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {data.history.length > 4 && (
            <button className="link" type="button" onClick={() => setHistory(!showHistory)}>
              {showHistory ? '접기' : '최근 업무 ' + data.history.length + '건 모두 보기'}
            </button>
          )}
        </section>
      </div>
      <section className="know-files">
        <div className="know-head">
          <div>
            <h2>
              <FileSearch size={17} />
              파일 구조 {data.files.length > 0 && <span> {data.files.length}개</span>}
            </h2>
            <p className="mg-text">
              {demo
                ? '데모에서는 실제 폴더를 분석하지 않습니다.'
                : !project.folder
                  ? '기본 정보에서 프로젝트 폴더를 먼저 연결하세요.'
                  : 'AI 작업 환경에서 지정한 폴더와 파일을 이 PC에서 분석합니다.'}
            </p>
          </div>
          {!demo && !!project.folder && (
            <div className="know-controls">
              <button className="link" type="button" disabled={!!pending} onClick={openAi}>
                분석 범위 설정
              </button>
              <button
                className="outline"
                type="button"
                disabled={locked}
                onClick={() => void save({ op: 'refresh', revision: data.revision })}
              >
                <RefreshCw size={15} />
                {pending === 'refresh' ? '분석 중…' : data.updatedAt ? '다시 분석' : '구조 분석'}
              </button>
            </div>
          )}
        </div>
        {data.updatedAt && (
          <>
            <p className="know-meta">
              <span>
                최근 확인 <time dateTime={data.updatedAt}>{date(data.updatedAt)}</time>
                {data.commit && ' · 커밋 ' + data.commit.slice(0, 8)}
              </span>
              <span>
                검사 {data.scanned}개 · 재사용 {data.reused}개
              </span>
            </p>
            {data.stale && (
              <p className="know-stale">분석한 파일 구조가 오래됐습니다. 다시 분석해 주세요.</p>
            )}
            {data.truncated && (
              <p className="know-stale">분석 한도 안에서 확인한 파일만 표시합니다.</p>
            )}
            {!data.stale && <FileList data={data} />}
            <button
              type="button"
              disabled={locked}
              className="plain know-reset"
              onClick={() => begin({ op: 'reset' })}
            >
              파일 분석 기록 초기화
            </button>
          </>
        )}
      </section>
      {editing && (
        <KnowledgeEditor
          project={project}
          data={data}
          editing={editing}
          busy={!!pending}
          disabled={disabled}
          save={save}
          error={error}
          close={close}
        />
      )}
    </section>
  );
}

function FileList({ data }: { data: KnowledgeView }) {
  const [query, change] = useState('');
  const [take, more] = useState(10);
  const files = data.files.filter((file) =>
    matchesText(
      query,
      file.path,
      file.language,
      ...file.symbols,
      ...file.imports,
      ...(file.roles ?? []),
      ...(file.usedBy ?? []),
    ),
  );
  if (!data.files.length)
    return <p className="mg-text">현재 범위에서 분석할 파일을 찾지 못했습니다.</p>;
  return (
    <details className="know-more">
      <summary>파일과 참조 관계 보기</summary>
      <input
        type="search"
        aria-label="분석한 파일 검색"
        placeholder="경로, 역할, 함수, 참조 파일 검색"
        value={query}
        onChange={(e) => {
          change(e.target.value);
          more(10);
        }}
      />
      {files.slice(0, take).map((file) => (
        <details key={file.path} className="know-file">
          <summary>
            {file.path}{' '}
            <small>
              {file.language}
              {file.test ? ' · 테스트' : ''}
            </small>
          </summary>
          {!!file.roles?.length && <p>예상 역할 · {file.roles.join(', ')} (참고용)</p>}
          <p>주요 이름 · {file.symbols.join(', ') || '확인된 이름 없음'}</p>
          <p>참조 · {file.imports.join(', ') || '확인된 참조 없음'}</p>
          {!!file.usedBy?.length && (
            <p>이 파일을 참조하는 후보 (분석 범위 내) · {file.usedBy.join(', ')}</p>
          )}
        </details>
      ))}
      {!files.length && <p>일치하는 파일이 없습니다.</p>}
      {files.length > take && (
        <button type="button" className="link" onClick={() => more(take + 10)}>
          <ChevronDown size={16} />더 보기 ({take}/{files.length})
        </button>
      )}
    </details>
  );
}

function KnowledgeEditor({
  project,
  data,
  editing,
  busy,
  disabled,
  close,
  save,
  error,
}: Actions & { project: Project; data: KnowledgeView; editing: Edit }) {
  const { memory, revision, op } = editing;
  const [draft, update] = useState(() => memoryDraft(revision, memory, editing.sourcePostId));
  const selectedDomain = project.domains?.find((d) => d.id === draft.domainId && !d.archived);
  const histories = data.history;
  const source = histories.find((item) => item.postId === draft.sourcePostId);
  const current = histories.find((item) => item.postId === draft.postId);
  const stale =
    revision !== data.revision ||
    (!!memory && data.memories.find((m) => m.id === memory.id)?.stale !== memory.stale);
  const invalid = !!draft.domainId && !selectedDomain;
  const needsRefresh = !!draft.sourcePostId && data.stale;
  const sourceLocked = !!draft.sourcePostId && (!source?.verified || !source.covered);
  const shareAI = draft.shareAI && !sourceLocked && !needsRefresh;
  const submit = () => {
    if (op === 'delete' && memory) return save({ op, id: memory.id, revision });
    if (op === 'reset') return save({ op, revision });
    return save({
      ...draft,
      text: draft.text.trim(),
      shareAI,
      shareAgent: draft.shareAgent && canShareWithAgent(draft),
    });
  };
  return (
    <Editor
      title={
        op === 'reset'
          ? '파일 분석 기록을 초기화할까요?'
          : op === 'delete'
            ? '기억을 삭제할까요?'
            : memory
              ? '기억 수정'
              : '기억 추가'
      }
      label={op === 'reset' ? '초기화' : op === 'delete' ? '기억 삭제' : '기억 저장'}
      close={close}
      busy={busy}
      submit={submit}
      error={error}
      destructive={op !== 'save'}
      disabled={
        disabled ||
        stale ||
        (op === 'save' &&
          (invalid || needsRefresh || !draft.text.trim() || draft.text.length > 420))
      }
    >
      {stale && (
        <p role="alert">
          기록이 변경되었습니다. 작성 중인 내용은 복사한 뒤 창을 닫고 다시 확인해 주세요.
        </p>
      )}
      {op === 'reset' ? (
        <p>
          <strong>{project.name}</strong>의 파일 분석 기록을 삭제하고 근거 업무에 연결된 기억은 AI
          공유를 끕니다. 기억 내용과 업무, 원본 파일은 유지됩니다.
        </p>
      ) : op === 'delete' ? (
        <>
          <p>
            <strong>{project.name}</strong>에 저장한 아래 기억을 삭제합니다. 이전 업무의 보고와
            대화는 남습니다.
          </p>
          <p className="know-copy">{memory?.text}</p>
        </>
      ) : (
        <>
          {draft.sourcePostId && (
            <p className="know-copy">
              <b>근거 업무</b>　{source?.title ?? '이전 업무'}
              <br />
              <small>
                다음 업무에 필요한 내용만 직접 적어 주세요. 보고서 전체를 복사하지 않습니다.
              </small>
            </p>
          )}
          {needsRefresh && <p role="alert">파일 구조를 다시 분석한 뒤 근거를 확인하세요.</p>}
          {memory?.stale && !needsRefresh && (
            <p role="alert">
              근거가 바뀌었거나 오래된 기억입니다. 내용을 확인한 뒤 다시 공유할 대상을 선택하세요.
            </p>
          )}
          <label>
            적용 범위
            <select
              value={memoryScope(draft)}
              onChange={(e) => update(moveMemory(draft, e.target.value))}
            >
              <option value="project">프로젝트 전체</option>
              {!!draft.domainId && !selectedDomain && (
                <option value={'domain:' + draft.domainId} disabled>
                  사용할 수 없는 도메인
                </option>
              )}
              <optgroup label="도메인">
                {project.domains
                  ?.filter((d) => !d.archived)
                  .map((d) => (
                    <option key={d.id} value={'domain:' + d.id}>
                      {d.name}
                    </option>
                  ))}
              </optgroup>
              {!!draft.postId && !current && (
                <option value={'post:' + draft.postId}>기존 업무에만 적용</option>
              )}
              {!!histories.length && (
                <optgroup label="개별 업무">
                  {histories.map((p) => (
                    <option key={p.postId} value={'post:' + p.postId}>
                      {p.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {invalid && <small role="alert">새 적용 범위를 선택하세요.</small>}
          </label>
          <label>
            기억할 내용
            <textarea
              value={draft.text}
              rows={4}
              maxLength={420}
              placeholder="예) 주문 취소 후 목록으로 돌아갈 때 검색 조건과 페이지를 유지합니다."
              onChange={(e) => update({ ...draft, text: e.target.value })}
            />
            <small>암호, 인증 키, 개인정보는 적지 마세요. · {draft.text.length}/420</small>
          </label>
          <fieldset className="know-access">
            <legend>공유 대상</legend>
            <label className="mg-toggle">
              <input
                type="checkbox"
                disabled={sourceLocked || needsRefresh}
                checked={shareAI}
                onChange={(e) => update({ ...draft, shareAI: e.target.checked })}
              />
              AI 직원이 관련 업무에서 참고
            </label>
            <p className="mg-text">
              {sourceLocked
                ? source?.verified
                  ? '근거 업무의 참고·변경 파일이 모두 분석된 경우에만 공유할 수 있습니다.'
                  : '검증을 마친 실제 업무만 AI에 공유할 수 있습니다. 개발 업무는 원본 반영도 필요합니다.'
                : '선택하면 자료 전송과 공유가 허용된 관련 업무에서 이 내용을 OpenAI로 보낼 수 있습니다.'}
            </p>
            {canShareWithAgent(draft) ? (
              <>
                <label className="mg-toggle">
                  <input
                    type="checkbox"
                    checked={draft.shareAgent}
                    onChange={(e) => update({ ...draft, shareAgent: e.target.checked })}
                  />
                  외부 AI 조회 허용
                </label>
                <p className="mg-text">
                  이 프로젝트에 연결한 외부 AI가 CLI·MCP를 통해 읽을 수 있습니다.
                </p>
              </>
            ) : (
              <p className="mg-text">
                외부 AI에는 근거 업무가 없는 프로젝트 전체 기억만 공유할 수 있습니다.
              </p>
            )}
            {!draft.shareAgent && !shareAI && (
              <p className="know-local">현재 이 PC에만 저장합니다.</p>
            )}
          </fieldset>
        </>
      )}
    </Editor>
  );
}
