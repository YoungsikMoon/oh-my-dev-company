import { t as tr } from './i18n.ts';
import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Dialog, DialogContent, Snackbar } from '@mui/material';
import { ArrowLeft, MessagesSquare } from 'lucide-react';
import { api, Failure, useConnection } from './api';
import type { PostDetail, Project, Run } from '../../../packages/contracts/index.ts';
import type { SettingsTab } from './Management';
import { Navigation } from './Navigation';
import { activeBoards } from './domainView';
import { DeskLayout, showsInbox } from './DeskLayout';
import { Inbox, PinnedTasks, useMarks } from './Inbox';
import { TaskRoom } from './TaskRoom';
import type { AiPage } from './aiWorkspace';
import { useLegacyCompletion } from './legacyCompletion';
import { OfficeSearch, WorkspaceActions, WorkspaceFooter } from './WorkspaceTools';
import { UpdateContext, useUpdates } from './Updates';
import { AutonomyWelcome } from './AutonomyWelcome';
import { WorkspaceHeader } from './WorkspaceHeader';
import { WorkspaceConfirmations } from './WorkspaceConfirmations';
import { useAutoPreview, useWorkspace } from './useWorkspace';
import { useWorkspaceCommands } from './useWorkspaceCommands';
import { useWorkspaceDrafts } from './useWorkspaceDrafts';
import './management.css';

const Flow = lazy(() => import('./Flow'));
const GlobalSettings = lazy(() => import('./GlobalSettings'));
const OwnerDashboard = lazy(() => import('./OwnerDashboard'));
const Management = lazy(() => import('./Management'));
const NewTask = lazy(() => import('./NewTask').then((m) => ({ default: m.NewTask })));
const Welcome = lazy(() => import('./AiStart').then((m) => ({ default: m.Welcome })));

// Keep focus and shortcuts inside the pending dialog even on a cold load.
function LoadingDialog({ message, close }: { message: string; close: () => void }) {
  return (
    <Dialog open onClose={close} aria-label={message} transitionDuration={0}>
      <DialogContent role="status">{message}</DialogContent>
    </Dialog>
  );
}

function Problem({ retry, error }: { retry: () => unknown; error: unknown }) {
  const failure = error instanceof Failure ? error : undefined;
  const raw = failure?.message.trim();
  const readable = raw && !/^(?:HTTP[ _]?\d{3}|[A-Z][A-Z0-9_]{4,}$)/.test(raw);
  const details = failure
    ? [
        'HTTP ' + failure.status,
        failure.code,
        !readable && raw,
        failure.diagnostic !== raw && failure.diagnostic,
      ]
        .filter(Boolean)
        .join('\n')
    : '';
  return (
    <div className="problem" role="alert">
      <div>
        {readable
          ? raw
          : failure?.status === 409
            ? tr('tasks.conflictRead')
            : tr('tasks.failedRead')}
        {details && (
          <details className="report-original">
            <summary>{tr('tasks.errorDetail')}</summary>
            <code className="report-raw">{details}</code>
          </details>
        )}
      </div>
      <button className="link" onClick={() => retry()}>
        {tr('desk.retry')}
      </button>
    </div>
  );
}
function QueryRun({ id, back }: { id: string; back: (postId?: string) => void }) {
  const run = useQuery({
    queryKey: ['run', id],
    queryFn: ({ signal }) => api<Run>('/runs/' + encodeURIComponent(id), { signal }),
    refetchOnMount: 'always',
  });
  const postId = run.data?.postId;
  const post = useQuery({
    queryKey: ['post', postId, 'flow'],
    enabled:
      !!postId &&
      !!run.data?.settings?.live &&
      run.data.mode === 'development' &&
      run.data.status === 'succeeded',
    queryFn: ({ signal }) => api<PostDetail>('/posts/' + encodeURIComponent(postId!), { signal }),
  });
  if (run.isError && !run.data)
    return (
      <>
        <button className="plain" onClick={() => back()}>
          <ArrowLeft size={16} />
          {tr('desk.taskList')}
        </button>
        <Problem error={run.error} retry={run.refetch} />
      </>
    );
  if (!run.data) return <p className="wait">{tr('desk.loadingWorkflow')}</p>;
  return (
    <Suspense fallback={<p className="wait">{tr('desk.preparingWorkflow')}</p>}>
      {run.isError && <Problem error={run.error} retry={run.refetch} />}
      <Flow run={run.data} post={post.data} onBack={() => back(run.data.postId)} />
    </Suspense>
  );
}

export default function App({ dark, toggleTheme }: { dark: boolean; toggleTheme: () => void }) {
  // Both the live notice and a slow HTTP response must use the current selection.
  const deletedPost = useRef<(id: string) => void>(() => {});
  const conn = useConnection(deletedPost);
  const online = conn.state === 'connected';
  const updates = useUpdates(conn.updates, online, conn.execution);
  const [notice, notify] = useState('');
  const pins = useMarks('pins', notify);
  useLegacyCompletion(online && conn.execution === 'codex', notify);
  const workspace = useWorkspace(conn.ready, pins);
  const drafts = useWorkspaceDrafts(workspace, notify);
  const commands = useWorkspaceCommands(workspace, drafts, conn, pins, deletedPost, notify);
  useLayoutEffect(() => {
    deletedPost.current = commands.onTaskDeleted;
  });
  useAutoPreview(workspace, drafts.writing, commands.adding);
  const {
    view,
    go,
    run,
    back,
    desk,
    finding,
    find,
    project,
    board,
    domain,
    open,
    limit,
    search,
    editSearch,
    preview,
    previewTask,
    projects,
    choices,
    current,
    area,
    list,
    detail,
    post,
    postProject,
    section,
    heading,
    available,
    welcome,
  } = workspace;
  const { writing, form, compose, draft, target, choose, updateDraft } = drafts;
  const {
    pending,
    busy,
    blocked,
    send,
    save,
    adding,
    setAdding,
    archiving,
    requestArchive,
    deleting,
    requestDelete,
    deletingTask,
    askDeleteTask,
    stop,
    setStop,
  } = commands;
  const { menu } = desk;
  const [globalOpen, setGlobalOpen] = useState<'connection' | 'about' | 'autonomy'>();
  function addProject() {
    menu(false);
    setAdding(true);
  }
  const nav = (
    <div className="rail-content">
      <WorkspaceActions
        firstProject={choices.length ? undefined : addProject}
        compose={compose}
        search={() => {
          menu(false);
          find(true);
        }}
        blocked={blocked}
        available={available}
      />
      <div className="rail-scroll">
        <Navigation
          projects={choices}
          notify={notify}
          requestArchive={(p) => {
            menu(false);
            requestArchive(p);
          }}
          requestDelete={(p) => {
            menu(false);
            requestDelete(p);
          }}
          counts={workspace.counts}
          pinnedTasks={<PinnedTasks pins={pins} projects={choices} go={go} />}
          save={save}
          blocked={blocked}
          view={view}
          go={go}
          add={addProject}
          close={() => menu(false)}
        />
      </div>
      <WorkspaceFooter
        projects={choices}
        projectId={project || post?.projectId}
        go={go}
        global={() => {
          menu(false);
          setGlobalOpen('connection');
        }}
        notify={notify}
      />
    </div>
  );
  const manage = {
    aiDrafts: workspace.aiDrafts,
    startActions: {
      demo: conn.execution === 'demo',
      selectPage: (edit: AiPage) => go({ project, panel: 'ai', edit }, true),
      blocked,
      add: () => setAdding(true),
      compose: (p: Project, withoutFiles?: boolean) => {
        if (!blocked) drafts.composeExample(p, withoutFiles);
      },
      report: (post: string) => go({ project, post, tab: 'report' }),
    },
    projects: choices,
    openEditor: (edit: string) => go({ project, panel: 'boards', edit }),
    openPost: (post: string, roundRun?: string) => go({ project, post, tab: 'report', roundRun }),
    save,
    busy,
    requestArchive,
    requestDelete,
    selectSettingsTab: (panel: SettingsTab) => go({ project, panel, edit: view.edit }),
  };
  const office = (
    <div className="office">
      <WorkspaceHeader
        workspace={workspace}
        commands={commands}
        conn={conn}
        dark={dark}
        toggleTheme={toggleTheme}
        about={() => setGlobalOpen('about')}
      />
      {online && conn.execution === 'codex' && !run && (
        <AutonomyWelcome open={() => setGlobalOpen('autonomy')} />
      )}
      {run && conn.ready && (
        <main className="graph-wrap">
          <QueryRun id={run} back={back} />
        </main>
      )}
      {!run && conn.ready && (
        <DeskLayout
          desk={desk}
          nav={nav}
          hidden={false}
          selected={!!open}
          manage={!!view.owner || !!view.panel || welcome}
          list={
            !view.owner &&
            !view.panel && (
              <Inbox
                view={view}
                go={go}
                choices={choices}
                heading={showsInbox(desk, !!open) ? heading : undefined}
                search={search}
                setSearch={editSearch}
                available={!blocked && available}
                compose={compose}
                list={list.data}
                loading={list.isPending}
                error={list.error && <Problem error={list.error} retry={list.refetch} />}
                select={(id, tab) =>
                  go({
                    ...view,
                    post: id,
                    tab,
                    roundRun: undefined,
                    node: undefined,
                    comment: undefined,
                  })
                }
                limit={limit}
                pins={pins}
              />
            )
          }
        >
          {projects.error && <Problem error={projects.error} retry={projects.refetch} />}
          {view.owner ? (
            <Suspense
              fallback={
                <p className="wait" role="status">
                  {tr('desk.loadingDashboard')}
                </p>
              }
            >
              <OwnerDashboard projects={choices} view={view} go={go} />
            </Suspense>
          ) : welcome ? (
            <Suspense
              fallback={
                <p className="wait" role="status">
                  {tr('desk.preparingWelcomeScreen')}
                </p>
              }
            >
              <Welcome
                add={() => setAdding(true)}
                blocked={blocked}
                demo={conn.execution === 'demo'}
              />
            </Suspense>
          ) : view.panel ? (
            !projects.isPending && (
              <Suspense
                fallback={
                  <p className="wait" role="status">
                    {tr('desk.openingManagement')}
                  </p>
                }
              >
                <Management
                  key={project + ':' + section}
                  panel={{ kind: view.panel, projectId: project, boardId: view.edit }}
                  closeBoardEditor={
                    view.edit
                      ? () =>
                          go(
                            {
                              ...view,
                              edit: undefined,
                              panel:
                                view.edit?.startsWith('memory:') && view.post
                                  ? undefined
                                  : view.panel,
                            },
                            true,
                          )
                      : undefined
                  }
                  {...manage}
                  close={() => {
                    const setup = view.panel === 'boards' && view.edit === 'setup';
                    const general =
                      setup && current?.boards.length === 1
                        ? activeBoards(current).find((b) => b.workflow === 'general')
                        : undefined;
                    go({ project, board: general?.id }, setup);
                  }}
                />
              </Suspense>
            )
          ) : open ? (
            detail.isError ? (
              <div className="desk-empty">
                <Problem error={detail.error} retry={detail.refetch} />
                <button className="link" onClick={() => go({ project, domain, board })}>
                  {tr('desk.backToTasks')}
                </button>
              </div>
            ) : post ? (
              <TaskRoom
                key={open}
                post={post}
                openSeparate={(answer) => {
                  if (!blocked) drafts.openSeparate(answer);
                }}
                activatePreview={preview === open ? () => previewTask() : undefined}
                obscured={
                  !!(
                    desk.mobile ||
                    finding ||
                    adding ||
                    archiving ||
                    deleting ||
                    deletingTask ||
                    (writing && form) ||
                    stop ||
                    globalOpen
                  )
                }
                project={postProject}
                execution={conn.execution}
                draft={draft}
                target={target}
                online={online}
                blocked={blocked}
                busy={busy || !!pending}
                setStop={setStop}
                requestDelete={(post) => askDeleteTask({ post })}
                onChoose={choose}
                updateDraft={updateDraft}
                send={send}
                desk={desk}
                view={view}
                go={go}
                pinned={pins.ids.includes(open)}
                togglePin={() => pins.toggle(open)}
              />
            ) : (
              <p className="wait" role="status">
                {tr('desk.loadingConversation')}
              </p>
            )
          ) : (
            <div className="desk-empty">
              <MessagesSquare size={30} />
              <h2>
                {list.isPending
                  ? tr('desk.checkingTasks')
                  : list.data?.total
                    ? tr('desk.selectATaskToReview')
                    : tr('desk.noOpenTasks')}
              </h2>
              {available ? (
                <button className="link" onClick={compose} disabled={blocked}>
                  {tr('desk.newTask')}
                </button>
              ) : area &&
                !area.archived &&
                !current?.archived &&
                !current?.boards.some((b) => b.domainId === area.id && b.active && !b.archived) ? (
                <button
                  className="link"
                  onClick={() => manage.openEditor('new:' + area.id)}
                  disabled={blocked}
                >
                  {tr('desk.addChannel')}
                </button>
              ) : (
                !choices.length && (
                  <button className="link" onClick={() => setAdding(true)} disabled={blocked}>
                    {tr('desk.addProject')}
                  </button>
                )
              )}
            </div>
          )}
        </DeskLayout>
      )}
      {finding && <OfficeSearch projects={choices} go={go} close={() => find(false)} />}
      {adding && (
        <Suspense
          fallback={
            <LoadingDialog
              message={tr('desk.preparingProjectSetup')}
              close={() => setAdding(false)}
            />
          }
        >
          <Management panel={{ kind: 'new' }} {...manage} close={() => setAdding(false)} />
        </Suspense>
      )}
      <WorkspaceConfirmations workspace={workspace} commands={commands} online={online} />
      {writing && form && (
        <Suspense
          fallback={
            <LoadingDialog message={tr('desk.preparingNewTask')} close={drafts.closeTask} />
          }
        >
          <NewTask
            key={writing}
            connect={() => setGlobalOpen('connection')}
            form={form}
            execution={conn.execution}
            projects={choices}
            edit={drafts.editForm}
            submit={(body, key) => send('/posts', body, key)}
            record={(body) => send('/external-posts', { ...body })}
            blocked={blocked}
            busy={busy}
            close={drafts.closeTask}
          />
        </Suspense>
      )}
      {globalOpen && (
        <Suspense
          fallback={
            <LoadingDialog
              message={tr('desk.loadingSettings')}
              close={() => setGlobalOpen(undefined)}
            />
          }
        >
          <GlobalSettings
            initialPage={globalOpen}
            demo={conn.execution === 'demo'}
            close={() => setGlobalOpen(undefined)}
          />
        </Suspense>
      )}
      <Snackbar
        open={!!notice}
        autoHideDuration={3200}
        key={notice}
        onClose={() => notify('')}
        message={notice}
      />
    </div>
  );
  return <UpdateContext.Provider value={updates}>{office}</UpdateContext.Provider>;
}
