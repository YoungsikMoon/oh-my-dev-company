import { useState } from 'react';
import { ProjectKnowledge } from './ProjectKnowledge';
import { GitHubSettings } from './GitHubSettings';
import { Tab, Tabs } from '@mui/material';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  FolderOpen,
  LockKeyhole,
  Pencil,
  Trash2,
} from 'lucide-react';
import {
  presets,
  type FolderInfo,
  type Project,
  type Workflow,
} from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import { OfficeIcon } from './OfficeIcon';
import { Editor, IconPicker, projectPath, type Actions, type Area } from './ManagementForms';
import { channelExamples, channelPresets, toggleChannel, workflowOptions } from './channelPresets';
import ManageBoards from './ManageBoards';
import ManageMembers from './ManageMembers';
import { managementSection } from './Navigation';
import AiSettings from './AiSettings';
import type { AiDrafts } from './aiWorkspace';
import type { StartActions } from './AiStart';

export type SettingsTab = 'settings' | 'ai' | 'knowledge';
export type Panel = {
  kind: 'new' | 'organization' | 'boards' | SettingsTab;
  projectId?: string;
  boardId?: string;
};

interface Props extends Actions {
  aiDrafts: AiDrafts;
  startActions: StartActions;
  selectSettingsTab: (tab: SettingsTab) => void;
  panel: Panel;
  closeBoardEditor?: () => void;
  openEditor?: (edit: string) => void;
  openPost?: (postId: string, runId?: string) => void;
  requestArchive: (project: Project) => void;
  requestDelete: (project: Project) => void;
  projects: Project[];
  close: () => void;
}

const headings = {
  settings: '프로젝트 설정',
  organization: '조직도 · 직원 관리',
  boards: '도메인 및 채널',
};

export default function Management({
  panel,
  aiDrafts,
  startActions,
  projects,
  close,
  closeBoardEditor,
  openEditor,
  openPost,
  selectSettingsTab,
  requestArchive,
  requestDelete,
  ...actions
}: Props) {
  if (panel.kind === 'new') return <ProjectEditor close={close} {...actions} />;
  const project = projects.find((p) => p.id === panel.projectId);
  return (
    <div className="mg">
      <div className="mg-heading">
        <button type="button" className="plain" onClick={close} disabled={actions.busy}>
          <ArrowLeft size={16} />
          업무로 돌아가기
        </button>
        {project && (
          <span>
            <i className="dot" style={{ background: project.color }} />
            {project.name}
          </span>
        )}
      </div>
      {(panel.kind === 'organization' || panel.kind === 'boards' || !project) && (
        <h1>{headings[managementSection(panel.kind)]}</h1>
      )}
      {!project ? (
        <p className="problem" role="alert">
          프로젝트를 찾을 수 없습니다.
        </p>
      ) : panel.kind === 'organization' ? (
        <ManageMembers key={project.id} project={project} {...actions} />
      ) : panel.kind === 'boards' ? (
        <ManageBoards
          key={project.id + '-' + panel.boardId}
          project={project}
          boardId={panel.boardId}
          closeBoardEditor={closeBoardEditor}
          openEditor={openEditor}
          openPost={openPost}
          finishSetup={close}
          openAi={() => selectSettingsTab('ai')}
          {...actions}
        />
      ) : (
        <>
          <div className="mg-title-tabs">
            <h1>{headings.settings}</h1>
            <Tabs
              className="mg-settings-tabs"
              value={panel.kind}
              onChange={(_, tab: SettingsTab) => selectSettingsTab(tab)}
              variant="scrollable"
              aria-label="프로젝트 설정"
            >
              <Tab
                label="기본 정보"
                value="settings"
                id="general-tab"
                aria-controls="general-panel"
              />
              <Tab label="AI 작업 환경" value="ai" id="ai-tab" aria-controls="ai-panel" />
              <Tab
                label="프로젝트 지식"
                value="knowledge"
                id="knowledge-tab"
                aria-controls="knowledge-panel"
              />
            </Tabs>
          </div>
          <div
            role="tabpanel"
            id="general-panel"
            aria-labelledby="general-tab"
            hidden={panel.kind !== 'settings'}
          >
            {panel.kind === 'settings' && (
              <Settings
                project={project}
                requestArchive={requestArchive}
                requestDelete={requestDelete}
                {...actions}
              />
            )}
          </div>
          <div
            role="tabpanel"
            id="knowledge-panel"
            aria-labelledby="knowledge-tab"
            hidden={panel.kind !== 'knowledge'}
          >
            {panel.kind === 'knowledge' && (
              <ProjectKnowledge
                key={project.id}
                project={project}
                blocked={startActions.blocked}
                demo={startActions.demo}
                openPost={openPost}
                openEditor={openEditor}
                openAi={() => selectSettingsTab('ai')}
              />
            )}
          </div>
          <div role="tabpanel" id="ai-panel" aria-labelledby="ai-tab" hidden={panel.kind !== 'ai'}>
            {openEditor && !project.archived && (
              <details className="dm-settings">
                <summary>도메인별 지침과 업무 지식</summary>
                <div className="dm-actions">
                  {project.domains
                    ?.filter((d) => !d.archived)
                    .map((d) => (
                      <button
                        className="outline"
                        key={d.id}
                        onClick={() => openEditor('domain:' + d.id)}
                      >
                        <OfficeIcon icon={d.icon} />
                        {d.name}
                      </button>
                    ))}
                  <button className="link" onClick={() => openEditor('new-domain')}>
                    도메인 추가
                  </button>
                  <button className="link" onClick={() => openEditor('suggest-domains')}>
                    AI로 구성하기
                  </button>
                </div>
              </details>
            )}
            <AiSettings
              drafts={aiDrafts}
              actions={startActions}
              initialPage={
                panel.boardId === 'team' ||
                panel.boardId === 'start' ||
                panel.boardId === 'tools' ||
                panel.boardId === 'advanced'
                  ? panel.boardId
                  : undefined
              }
              active={panel.kind === 'ai'}
              project={project}
              initialRole={project.members.find((m) => m.role === panel.boardId)?.role}
            />
          </div>
        </>
      )}
    </div>
  );
}

function FolderDetails({ info }: { info: FolderInfo }) {
  return (
    <div className="mg-folder">
      <div className="mg-folder-title">
        <LockKeyhole size={15} />
        원본 변경 시 대표 승인 필요
      </div>
      <dl>
        <dt>등록 경로</dt>
        <dd>{info.path}</dd>
        {!!info.markers?.length && (
          <>
            <dt>루트 설정</dt>
            <dd>{info.markers.join(' · ')}</dd>
          </>
        )}
        <dt>Git 저장소</dt>
        <dd>{info.gitRoot || '확인되지 않음'}</dd>
        {info.branch && (
          <>
            <dt>브랜치</dt>
            <dd>{info.branch}</dd>
          </>
        )}
        {info.gitCommon && (
          <>
            <dt>Git 공용 경로</dt>
            <dd>{info.gitCommon}</dd>
          </>
        )}
      </dl>
      {(
        [
          ['지침 파일', info.guides],
          ['스킬', info.skills],
        ] as const
      ).map(([label, items]) =>
        items.length ? (
          <details key={label}>
            <summary>
              {label} {items.length}개
            </summary>
            <ul>
              {items.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
          </details>
        ) : (
          <small key={label}>{label} 없음</small>
        ),
      )}
    </div>
  );
}

function ChannelPresets({
  selected,
  change,
}: {
  selected: readonly Workflow[];
  change: (channels: readonly Workflow[]) => void;
}) {
  const match = channelPresets.find(
    (p) =>
      p.channels.length === selected.length && p.channels.every((key, i) => key === selected[i]),
  );
  return (
    <fieldset className="mg-presets">
      <legend>기본 도메인의 채널</legend>
      <small className="mg-hint">
        선택한 채널을 ‘기본’ 도메인에 만듭니다. 등록 후 도메인 이름을 바꾸거나 채널을 옮길 수
        있습니다.
      </small>
      <div className="mg-bundles">
        {channelPresets.map((p) => (
          <button
            key={p.label}
            type="button"
            aria-pressed={match === p}
            onClick={() => change(p.channels)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <small className="mg-hint">
        {match?.hint ?? '원하는 채널을 직접 고르거나 위에서 다른 구성을 선택하세요.'}
      </small>
      <div className="mg-preset-count">
        생성할 채널
        <span role="status">
          {selected.length ? (
            <>
              {!match && '직접 구성 · '}
              {selected.length}개 선택
            </>
          ) : (
            '1개 이상 선택해 주세요'
          )}
        </span>
      </div>
      {workflowOptions.map((key) => {
        const preset = presets[key];
        return (
          <label key={key}>
            <input
              type="checkbox"
              checked={selected.includes(key)}
              onChange={() => change(toggleChannel(selected, key))}
            />
            <OfficeIcon icon={preset.icon} />
            <span>
              <span className="mg-example">
                {preset.name}
                <small>{channelExamples[key]}</small>
              </span>
              <small>{preset.collaboration}</small>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

function ProjectEditor({
  project,
  close,
  busy,
  save,
}: Actions & { project?: Project; close: () => void }) {
  const [initial] = useState(project);
  const [name, setName] = useState(initial?.name ?? '');
  const [suggestion, suggest] = useState('');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [color, setColor] = useState(initial?.color ?? '#5045d5');
  const [icon, setIcon] = useState(initial?.icon ?? 'folder');
  const [selected, setSelected] = useState<readonly Workflow[]>(channelPresets[0].channels);
  const [path, setPath] = useState('');
  const [folder, setFolder] = useState<FolderInfo | null>(null);
  const [checking, setChecking] = useState<'choose' | 'inspect' | null>(null);
  const [error, setError] = useState('');

  async function inspect(choose: boolean) {
    if (checking || busy) return;
    setError('');
    try {
      let target = path.trim();
      if (choose) {
        setChecking('choose');
        const result = await api<{ path: string | null }>('/folders/choose', {
          key: crypto.randomUUID(),
          body: {},
          timeoutMs: 130000,
        });
        if (!result.path) return;
        target = result.path;
        setPath(target);
      }
      setChecking('inspect');
      setFolder(null);
      const info = await api<FolderInfo>('/folders/inspect', {
        key: crypto.randomUUID(),
        body: { path: target },
      });
      setFolder(info);
      setPath(info.path);
      const suggested = info.path.split(/[\\/]/).filter(Boolean).at(-1);
      if (suggested) {
        const nextName = suggested.slice(0, 60);
        if (!name.trim() || name === suggestion) setName(nextName);
        suggest(nextName);
      }
    } catch (err) {
      setError(explain(err));
    } finally {
      setChecking(null);
    }
  }

  function submit() {
    const fields = { name: name.trim(), description: description.trim(), color, icon };
    if (initial)
      return save(projectPath(initial) + '/settings', {
        ...fields,
        version: initial.version,
        archived: initial.archived,
      });
    return save('/projects', { ...fields, path: folder!.path, presets: selected });
  }

  return (
    <Editor
      title={initial ? '프로젝트 수정' : '새 프로젝트 등록'}
      label={initial ? '저장' : '프로젝트 등록'}
      width={initial ? 'sm' : 'md'}
      close={close}
      closeOnSave={!!initial}
      busy={busy || !!checking}
      submit={submit}
      stale={initial?.version !== project?.version}
      disabled={!name.trim() || (!initial && (!folder || !selected.length))}
    >
      {!initial && (
        <div className="mg-path">
          <label htmlFor="mg-path">프로젝트 폴더</label>
          <div>
            <input
              id="mg-path"
              required
              placeholder="폴더를 선택하거나 경로를 붙여넣으세요"
              value={path}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (path.trim()) void inspect(false);
                }
              }}
              onChange={(e) => {
                setPath(e.target.value);
                setFolder(null);
                setError('');
              }}
            />
            <button type="button" className="outline" onClick={() => void inspect(true)}>
              <FolderOpen size={16} />
              폴더 선택
            </button>
            <button
              type="button"
              className="outline"
              disabled={!path.trim()}
              onClick={() => void inspect(false)}
            >
              경로 확인
            </button>
          </div>
          {checking && (
            <small role="status">
              {checking === 'choose'
                ? '폴더를 선택하거나 취소해 주세요.'
                : '폴더 정보를 확인하고 있습니다.'}
            </small>
          )}
          {error && (
            <div className="problem" role="alert">
              {error}
            </div>
          )}
          {folder ? (
            <FolderDetails info={folder} />
          ) : (
            <small>
              폴더를 선택하면 이름과 경로를 자동으로 확인합니다. 직접 입력했다면 Enter를 누르세요.
            </small>
          )}
        </div>
      )}
      <label>
        프로젝트 이름
        <input
          required
          autoFocus={!!initial}
          maxLength={60}
          placeholder="프로젝트 이름"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {!initial && (
        <div className="mg-registration-summary">
          <strong>기본 도메인</strong>
          <span role="status">
            {selected.length
              ? selected.map((key) => presets[key].name).join(' · ')
              : '사용할 채널을 하나 이상 선택하세요.'}
          </span>
        </div>
      )}
      <details className="mg-registration-options" open={!!initial || undefined}>
        <summary>{initial ? '프로젝트 표시 설정' : '채널 구성과 프로젝트 꾸미기'}</summary>
        <div className={initial ? 'mg-fields' : 'mg-columns'}>
          <div className="mg-fields">
            <div className="mg-name-color">
              <label>
                색상
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
              </label>
            </div>
            <label>
              설명
              <textarea
                rows={3}
                placeholder="프로젝트 목표와 범위"
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <IconPicker value={icon} change={setIcon} />
          </div>
          {!initial && <ChannelPresets selected={selected} change={setSelected} />}
        </div>
      </details>
      {!initial && (
        <div className="project-note">
          등록하면 AI 직원 10명이 배정됩니다. 원본은 그대로 유지되며 AI에 자료를 보내려면 별도로
          허용해야 합니다.
        </div>
      )}
    </Editor>
  );
}

function Settings({
  project,
  busy,
  save,
  requestArchive,
  requestDelete,
}: Area & Pick<Props, 'requestArchive' | 'requestDelete'>) {
  const [editing, setEditing] = useState(false);
  const locked = !project.archived && project.running > 0;
  const ArchiveIcon = project.archived ? ArchiveRestore : Archive;
  return (
    <>
      <div className="mg-settings">
        <section>
          <div className="mg-line">
            <h2>
              <span style={{ color: project.color }}>
                <OfficeIcon icon={project.icon} size={20} />
              </span>
              {project.name}
            </h2>
            <button className="outline" disabled={busy} onClick={() => setEditing(true)}>
              <Pencil size={14} />
              수정
            </button>
          </div>
          <p className="mg-text">{project.description || '등록된 설명이 없습니다.'}</p>
          <dl>
            <dt>프로젝트 상태</dt>
            <dd>{project.archived ? '보관 중' : '사용 중'}</dd>
            <dt>활성 직원</dt>
            <dd>{project.members.filter((m) => m.active).length}명</dd>
            <dt>사용 중인 채널</dt>
            <dd>
              {
                project.boards.filter(
                  (b) =>
                    b.active &&
                    !b.archived &&
                    !project.domains?.some((d) => d.id === b.domainId && d.archived),
                ).length
              }
              개
            </dd>
            <dt>진행 중인 업무</dt>
            <dd>{project.running}건</dd>
          </dl>
        </section>
        <section>
          <h2>
            <FolderOpen size={18} />
            프로젝트 폴더
          </h2>
          {project.folder ? (
            <>
              <FolderDetails info={project.folder} />
              <small className="mg-text">
                폴더 연결 정보가 바뀌면 이 프로젝트의 미전송 지시·댓글·답글 초안이 모두 삭제됩니다.
              </small>
            </>
          ) : (
            <p className="mg-text">로컬 폴더를 연결하지 않은 예시 프로젝트입니다.</p>
          )}
        </section>
      </div>
      {!project.archived && project.folder && <GitHubSettings id={project.id} key={project.id} />}
      <section className="mg-line mg-archive">
        <p className="mg-text">
          {project.archived
            ? '다시 업무를 지시하려면 프로젝트를 복원해 주세요.'
            : locked
              ? '진행 중인 업무가 모두 종료된 후 보관할 수 있습니다.'
              : '보관해도 기존 업무와 보고는 남습니다.'}
        </p>
        <button
          className="outline"
          disabled={busy || locked}
          onClick={() => requestArchive(project)}
        >
          <ArchiveIcon size={15} />
          {project.archived ? '프로젝트 복원' : '프로젝트 보관'}
        </button>
      </section>
      {project.archived && (
        <section className="mg-line mg-archive mg-delete-row">
          <p className="mg-text">
            영구 삭제하면 업무와 보고를 복원할 수 없습니다. 원본 폴더는 유지됩니다.
          </p>
          <button
            className="outline mg-delete"
            disabled={busy || project.running > 0}
            onClick={() => requestDelete(project)}
          >
            <Trash2 size={15} />
            프로젝트 영구 삭제
          </button>
        </section>
      )}
      {editing && (
        <ProjectEditor project={project} close={() => setEditing(false)} save={save} busy={busy} />
      )}
    </>
  );
}
