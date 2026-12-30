import { counter, t as tr } from './i18n.ts';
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
import { type Board, type Workflow } from '../../../packages/contracts/index.ts';
import { OfficeIcon } from './OfficeIcon';
import { presets, workflows, workflowOptions } from './channelPresets';
import { ArchiveDialog, Editor, IconPicker, projectPath, type Area } from './ManagementForms';

function fields(board: Board) {
  const { id, name, description, workflow, icon, collaboration, active, archived } = board;
  return { boardId: id, name, description, workflow, icon, collaboration, active, archived };
}

function cannotDisable(board: Board, boards: Board[]) {
  if (board.archived || !board.active) return '';
  if (board.running) return tr('projects.waitUntilActiveTasksFinishBeforeDisablingOr');
  if (!boards.some((b) => b.id !== board.id && b.active && !b.archived))
    return tr('projects.atLeastOneChannelMustStayActive');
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
      title={
        (board ? tr('projects.editChannel') : tr('desk.addChannel')) +
        (domainId && parent ? ' · ' + parent.name : '')
      }
      label={board ? tr('projects.save') : tr('desk.addChannel')}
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
          {tr('projects.parentDomain')}
          <select
            autoFocus={!parent}
            required
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
          >
            <option value="" disabled>
              {tr('projects.selectADomain')}
            </option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          {!domains.length && <small role="alert">{tr('projects.addOrRestoreADomainFirst')}</small>}
        </label>
      )}
      {suggestions.length > 0 && (
        <fieldset className="mg-suggestions">
          <legend>{tr('projects.suggestedChannels')}</legend>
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
          {tr('projects.channelName')}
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
            <small role="alert">{tr('projects.nameTakenInThisDomainCheckArchivedChannels')}</small>
          )}
        </label>
        <label>
          {tr('projects.defaultTaskType')}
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
        {tr('projects.description')}
        <textarea
          rows={2}
          maxLength={500}
          value={form.description}
          placeholder={tr('projects.describeWhatBelongsInThisChannel')}
          onChange={(e) => change({ ...form, description: e.target.value })}
        />
      </label>
      <div>
        <label>
          {tr('projects.defaultWorkflow')}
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
          {tr('projects.resetToTaskTypeDefault')}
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
          {tr('projects.enableChannel')}
        </label>
        <small>{lock || tr('projects.disablingThisChannelPreventsNewTasks')}</small>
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
            ? tr('projects.restoreTheProjectInSettingsBeforeEditingChannels')
            : tr('projects.domains') +
              domains.length +
              tr('projects.channels') +
              boards.length +
              counter('items')}
        </p>
        <div className="dm-actions">
          <button className="plain" disabled={readonly} onClick={() => show('suggest-domains')}>
            <Sparkles size={16} />
            {tr('projects.planDomainsWithAi')}
          </button>
          <button className="outline" disabled={readonly} onClick={() => show('new-domain')}>
            <Plus size={16} />
            {tr('projects.addDomain')}
          </button>
          <button className="primary" disabled={readonly} onClick={() => show('new')}>
            <Plus size={16} />
            {tr('desk.addChannel')}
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
                <small>{domain.archived ? tr('projects.archived2') : group.length}</small>
              </h2>
              <div className="dm-actions">
                {[-1, 1].map((delta) => (
                  <button
                    key={delta}
                    className="icon"
                    title={delta < 0 ? tr('delivery.up') : tr('projects.down')}
                    aria-label={name + (delta < 0 ? tr('projects.up') : tr('projects.down2'))}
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
                      {tr('desk.addChannel')}
                    </button>
                    <button
                      className="plain"
                      disabled={readonly}
                      onClick={() => show('domain:' + domain.id)}
                    >
                      <Settings2 size={15} />
                      {tr('projects.settings')}
                    </button>
                  </>
                )}
                <button
                  className="plain"
                  disabled={readonly}
                  onClick={() => show('archive-domain:' + domain.id)}
                >
                  {domain.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
                  {domain.archived ? tr('projects.restore') : tr('projects.archive')}
                </button>
                <button
                  className="icon"
                  title={tr('projects.deleteDomain')}
                  aria-label={name + tr('projects.deleteDomain2')}
                  disabled={readonly}
                  onClick={() => show('remove-domain:' + domain.id)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
            <ol className="mg-boards" aria-label={name + tr('projects.channelOrder')}>
              {group.map((board, index) => {
                const { name, archived } = board;
                const lock = cannotDisable(board, available);
                const ArchiveIcon = archived ? ArchiveRestore : Archive;
                const archiveLabel =
                  name + (archived ? tr('projects.restore2') : tr('projects.archive2'));
                return (
                  <li key={board.id}>
                    <div className="mg-order">
                      <button
                        className="icon"
                        title={tr('delivery.up')}
                        aria-label={name + tr('projects.moveUp2')}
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
                        title={tr('projects.down')}
                        aria-label={name + tr('projects.moveDown2')}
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
                          {archived
                            ? tr('projects.archived2')
                            : board.active
                              ? tr('projects.enabled')
                              : tr('projects.disabled')}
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
                          aria-label={name + tr('projects.move')}
                          disabled={locked}
                          onClick={() => show('move:' + board.id)}
                        >
                          <FolderInput size={15} />
                          {tr('delivery.move')}
                        </button>
                      )}
                      {!archived && (
                        <button
                          className="outline"
                          disabled={locked}
                          aria-label={name + tr('projects.edit')}
                          onClick={() => show(board.id)}
                        >
                          <Pencil size={14} />
                          {tr('delivery.edit')}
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
                        {archived ? tr('projects.restore') : tr('projects.archive')}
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
