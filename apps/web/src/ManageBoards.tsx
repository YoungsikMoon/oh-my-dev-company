import { useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Pencil,
  Plus,
  FolderInput,
  Sparkles,
  Settings2,
  Trash2,
} from 'lucide-react';
import DomainManager from './DomainManager';
import { activeBoards, projectDomains } from './domainView';
import './domains.css';
import {
  presets,
  workflows,
  type Board,
  type Workflow,
} from '../../../packages/contracts/index.ts';
import { OfficeIcon } from './OfficeIcon';
import { workflowOptions } from './channelPresets';
import { ArchiveDialog, Editor, IconPicker, projectPath, type Area } from './ManagementForms';

function fields(board: Board) {
  const { id, name, description, workflow, icon, collaboration, active, archived } = board;
  return { boardId: id, name, description, workflow, icon, collaboration, active, archived };
}

function cannotDisable(board: Board, boards: Board[]) {
  if (board.archived || !board.active) return '';
  if (board.running) return '진행 중인 업무가 끝나면 비활성화하거나 보관할 수 있습니다.';
  if (!boards.some((b) => b.id !== board.id && b.active && !b.archived))
    return '사용 중인 채널이 하나 이상 필요합니다.';
  return '';
}

function BoardEditor({
  project,
  busy,
  save,
  board,
  domainId,
  close,
}: Area & { board?: Board; domainId?: string; close: () => void }) {
  const [version] = useState(project.version);
  const domains = projectDomains(project).filter((d) => !d.archived);
  const [parentId, setParentId] = useState(domainId ?? (domains.length === 1 ? domains[0].id : ''));
  const parent = domains.find((d) => d.id === parentId);
  const [form, change] = useState(() =>
    board
      ? fields(board)
      : {
          boardId: undefined,
          name: '',
          description: '',
          workflow: 'general' as Workflow,
          icon: presets.general.icon as string,
          collaboration: presets.general.collaboration as string,
          active: true,
          archived: false,
        },
  );
  const current = board && project.boards.find((b) => b.id === board.id);
  const lock = current ? cannotDisable(current, activeBoards(project)) : '';
  const duplicate = project.boards.some(
    (b) =>
      b.domainId === parentId &&
      b.id !== board?.id &&
      b.name.toLowerCase() === form.name.trim().toLowerCase(),
  );
  const [suggestedName, setSuggestedName] = useState('');
  const suggestions =
    board || !parent
      ? []
      : workflowOptions.filter(
          (key) =>
            !project.boards.some((b) => b.domainId === parent.id && b.name === presets[key].name),
        );
  function selectWorkflow(workflow: Workflow, suggestName = false) {
    const previous = presets[form.workflow];
    const next = presets[workflow];
    const useName =
      (suggestName && !form.name.trim()) || (!!suggestedName && form.name === suggestedName);
    const name = useName ? (suggestions.includes(workflow) ? next.name : '') : form.name;
    setSuggestedName(useName ? name : '');
    change({
      ...form,
      name,
      workflow,
      icon: form.icon === previous.icon ? next.icon : form.icon,
      collaboration:
        !form.collaboration.trim() || form.collaboration === previous.collaboration
          ? next.collaboration
          : form.collaboration,
    });
  }
  return (
    <Editor
      title={(board ? '채널 수정' : '채널 추가') + (domainId && parent ? ' · ' + parent.name : '')}
      label={board ? '저장' : '채널 추가'}
      close={close}
      busy={busy}
      stale={version !== project.version}
      disabled={
        !parent ||
        duplicate ||
        !form.name.trim() ||
        !form.collaboration.trim() ||
        (!form.active && !!lock)
      }
      submit={() =>
        save(projectPath(project) + '/boards', {
          ...form,
          ...(!board ? { domainId: parentId } : {}),
          version,
          name: form.name.trim(),
          description: form.description.trim(),
          collaboration: form.collaboration.trim(),
        })
      }
    >
      {!board && !domainId && (
        <label>
          소속 도메인
          <select
            autoFocus={!parent}
            required
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
          >
            <option value="" disabled>
              도메인 선택
            </option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          {!domains.length && <small role="alert">도메인을 먼저 추가하거나 복원해 주세요.</small>}
        </label>
      )}
      {suggestions.length > 0 && (
        <fieldset className="mg-suggestions">
          <legend>추천 채널</legend>
          <div>
            {suggestions.map((key) => (
              <button
                key={key}
                type="button"
                className="outline"
                onClick={() => selectWorkflow(key, true)}
              >
                <OfficeIcon icon={presets[key].icon} />
                {presets[key].name}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <div className="mg-pair">
        <label>
          채널 이름
          <input
            required
            autoFocus={!!parent}
            maxLength={60}
            value={form.name}
            aria-invalid={duplicate}
            placeholder={presets[form.workflow].name}
            onChange={(e) => change({ ...form, name: e.target.value })}
          />
          {duplicate && (
            <small role="alert">
              이 도메인에서 사용 중인 이름입니다. 보관한 채널도 확인해 주세요.
            </small>
          )}
        </label>
        <label>
          기본 업무 유형
          <select
            value={form.workflow}
            onChange={(e) => selectWorkflow(e.target.value as Workflow)}
          >
            {workflowOptions.map((key) => (
              <option key={key} value={key}>
                {workflows[key]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <IconPicker value={form.icon} change={(icon) => change({ ...form, icon })} />
      <label>
        설명
        <textarea
          rows={2}
          maxLength={500}
          value={form.description}
          placeholder="이 채널에 등록할 업무를 적어 주세요."
          onChange={(e) => change({ ...form, description: e.target.value })}
        />
      </label>
      <div>
        <label>
          기본 협업 방식
          <textarea
            required
            rows={3}
            maxLength={500}
            value={form.collaboration}
            onChange={(e) => change({ ...form, collaboration: e.target.value })}
          />
        </label>
        <button
          type="button"
          className="link"
          disabled={form.collaboration === presets[form.workflow].collaboration}
          onClick={() => change({ ...form, collaboration: presets[form.workflow].collaboration })}
        >
          업무 유형 기본값으로 되돌리기
        </button>
      </div>
      <div>
        <label className="mg-toggle">
          <input
            type="checkbox"
            checked={form.active}
            disabled={!!lock}
            onChange={(e) => change({ ...form, active: e.target.checked })}
          />
          채널 사용
        </label>
        <small>{lock || '사용을 해제하면 이 채널에 새 업무를 등록할 수 없습니다.'}</small>
      </div>
    </Editor>
  );
}

export default function ManageBoards({
  closeBoardEditor,
  openEditor,
  openPost,
  finishSetup,
  openAi,
  ...props
}: Area & {
  boardId?: string;
  closeBoardEditor?: () => void;
  openEditor?: (edit: string) => void;
  openPost?: (postId: string, runId?: string) => void;
  finishSetup: () => void;
  openAi: () => void;
}) {
  const { project, boardId, busy, save } = props;
  const boards = [...project.boards].sort((a, b) => a.position - b.position);
  const available = activeBoards(project);
  const domains = projectDomains(project);
  const [edit, setEdit] = useState(project.archived ? '' : (boardId ?? ''));
  const show = openEditor ?? setEdit;
  const close = () => {
    setEdit('');
    closeBoardEditor?.();
  };
  const board = boards.find((b) => b.id === edit && !b.archived);
  const creating = edit === 'new' || edit.startsWith('new:');
  const parent = creating ? edit.split(':')[1] : (board?.domainId ?? undefined);
  const [archive, confirm] = useState<{ board: Board; version: number } | null>(null);
  const readonly = busy || project.archived;

  function move(ids: string[], index: number, delta: number, domain = false) {
    const next = index + delta;
    if (next < 0 || next >= ids.length || readonly) return;
    const body = domain
      ? { op: 'order', ids: ids.toSpliced(index, 1).toSpliced(next, 0, ids[index]) }
      : {
          op: 'move',
          boardId: ids[index],
          targetId: boards.find((b) => b.id === ids[index])?.domainId ?? null,
          beforeId: ids[delta < 0 ? next : next + 1],
        };
    void save(projectPath(project) + '/domains', { version: project.version, ...body });
  }

  return (
    <>
      <div className="mg-line mg-toolbar">
        <p className="mg-text">
          {project.archived
            ? '프로젝트 설정에서 복원한 뒤 채널을 변경할 수 있습니다.'
            : '도메인 ' + domains.length + '개 · 채널 ' + boards.length + '개'}
        </p>
        <div className="dm-actions">
          <button className="plain" disabled={readonly} onClick={() => show('suggest-domains')}>
            <Sparkles size={16} />
            AI로 도메인 구성하기
          </button>
          <button className="outline" disabled={readonly} onClick={() => show('new-domain')}>
            <Plus size={16} />
            도메인 추가
          </button>
          <button className="primary" disabled={readonly} onClick={() => show('new')}>
            <Plus size={16} />
            채널 추가
          </button>
        </div>
      </div>
      {domains.map((domain, i) => {
        const group = boards.filter((b) => b.domainId === domain.id);
        const locked = readonly || domain.archived;
        const ids = domains.map((d) => d.id);
        const name = domain.name;
        return (
          <section key={domain.id} className="dm-group">
            <div className="mg-line">
              <h2>
                <span style={{ color: domain.color }}>
                  <OfficeIcon icon={domain.icon} />
                </span>
                {name}
                <small>{domain.archived ? '보관 중' : group.length}</small>
              </h2>
              <div className="dm-actions">
                {[-1, 1].map((delta) => (
                  <button
                    key={delta}
                    className="icon"
                    title={delta < 0 ? '위로' : '아래로'}
                    aria-label={name + (delta < 0 ? ' 위로' : ' 아래로')}
                    disabled={readonly || (delta < 0 ? i === 0 : i === domains.length - 1)}
                    onClick={() => move(ids, i, delta, true)}
                  >
                    {delta < 0 ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
                  </button>
                ))}
                {!domain.archived && (
                  <>
                    <button
                      className="plain"
                      disabled={readonly}
                      onClick={() => show('new:' + domain.id)}
                    >
                      <Plus size={15} />
                      채널 추가
                    </button>
                    <button
                      className="plain"
                      disabled={readonly}
                      onClick={() => show('domain:' + domain.id)}
                    >
                      <Settings2 size={15} />
                      설정
                    </button>
                  </>
                )}
                <button
                  className="plain"
                  disabled={readonly}
                  onClick={() => show('archive-domain:' + domain.id)}
                >
                  {domain.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
                  {domain.archived ? '복원' : '보관'}
                </button>
                <button
                  className="icon"
                  title="도메인 삭제"
                  aria-label={name + ' 도메인 삭제'}
                  disabled={readonly}
                  onClick={() => show('remove-domain:' + domain.id)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
            <ol className="mg-boards" aria-label={name + ' 채널 표시 순서'}>
              {group.map((board, index) => {
                const { name, archived } = board;
                const lock = cannotDisable(board, available);
                const ArchiveIcon = archived ? ArchiveRestore : Archive;
                const archiveLabel = name + (archived ? ' 복원' : ' 보관');
                return (
                  <li key={board.id}>
                    <div className="mg-order">
                      <button
                        className="icon"
                        title="위로"
                        aria-label={name + ' 위로 이동'}
                        disabled={locked || index === 0}
                        onClick={() =>
                          move(
                            group.map((b) => b.id),
                            index,
                            -1,
                          )
                        }
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        className="icon"
                        title="아래로"
                        aria-label={name + ' 아래로 이동'}
                        disabled={locked || index === group.length - 1}
                        onClick={() =>
                          move(
                            group.map((b) => b.id),
                            index,
                            1,
                          )
                        }
                      >
                        <ArrowDown size={15} />
                      </button>
                    </div>
                    <div className="mg-board-info">
                      <div className="mg-board-name">
                        <OfficeIcon icon={board.icon} size={17} />
                        <strong>{name}</strong>
                        <small>
                          {archived ? '보관 중' : board.active ? '사용 중' : '사용 안 함'}
                        </small>
                      </div>
                      {board.description && <p className="mg-text">{board.description}</p>}
                      <div className="mg-method">
                        <b>{workflows[board.workflow]}</b> {board.collaboration}
                      </div>
                    </div>
                    <div className="mg-board-actions">
                      {domains.some((d) => d.id !== domain.id && !d.archived) && (
                        <button
                          className="plain"
                          aria-label={name + ' 이동'}
                          disabled={locked}
                          onClick={() => show('move:' + board.id)}
                        >
                          <FolderInput size={15} />
                          이동
                        </button>
                      )}
                      {!archived && (
                        <button
                          className="outline"
                          disabled={locked}
                          aria-label={name + ' 수정'}
                          onClick={() => show(board.id)}
                        >
                          <Pencil size={14} />
                          수정
                        </button>
                      )}
                      <button
                        className="plain"
                        aria-label={archiveLabel}
                        disabled={locked || !!lock}
                        title={lock || archiveLabel}
                        onClick={() => confirm({ board, version: project.version })}
                      >
                        <ArchiveIcon size={15} />
                        {archived ? '복원' : '보관'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
      {creating || board ? (
        <BoardEditor {...props} board={board} domainId={parent} close={close} />
      ) : (
        edit && (
          <DomainManager
            {...props}
            edit={edit}
            close={close}
            show={show}
            openPost={openPost}
            finishSetup={finishSetup}
            openAi={openAi}
          />
        )
      )}
      {archive && (
        <ArchiveDialog
          name={archive.board.name}
          board
          restore={archive.board.archived}
          busy={busy}
          close={() => confirm(null)}
          stale={archive.version !== project.version}
          submit={() =>
            save(projectPath(project) + '/boards', {
              ...fields(archive.board),
              version: archive.version,
              active: archive.board.archived,
              archived: !archive.board.archived,
            })
          }
        />
      )}
    </>
  );
}
