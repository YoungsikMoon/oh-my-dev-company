import { t as tr } from './i18n.ts';
import { useMediaQuery } from '@mui/material';
import { Menu as MenuIcon, PanelLeft, Box, Sun, Moon } from 'lucide-react';
import { productName } from '../../../packages/contracts/product.ts';
import { LocationPath } from './LocationPath';
import { pendingTaskLabel } from './taskDrafts';
import { VersionButton } from './Updates';
import type { useConnection } from './api';
import type { Workspace } from './useWorkspace';
import type { WorkspaceCommands } from './useWorkspaceCommands';

type Props = {
  workspace: Workspace;
  conn: ReturnType<typeof useConnection>;
  commands: WorkspaceCommands;
  dark: boolean;
  toggleTheme: () => void;
  about: () => void;
};
export function WorkspaceHeader({ workspace, commands, conn, dark, toggleTheme, about }: Props) {
  const {
    desk,
    post,
    view,
    run,
    go,
    preview,
    postProject,
    current,
    board,
    domain,
    heading,
    list,
    choices,
  } = workspace;
  const { applying, pending, pendingSupported, busy, submit } = commands;
  const { menu } = desk;
  const online = conn.state === 'connected';
  const narrowHeader = useMediaQuery('(max-width:610px)');
  const connectionLabel = online
    ? tr('desk.connected')
    : conn.state === 'starting'
      ? tr('desk.connecting')
      : tr('desk.disconnected');
  return (
    <>
      <header className="site" hidden={desk.full && !!post && !view.panel && !run}>
        {!run && (
          <button
            className="desk-icon"
            onClick={() =>
              desk.compact ? menu(true) : desk.change({ railHidden: !desk.layout.railHidden })
            }
            aria-label={
              desk.compact
                ? tr('desk.openDashboardMenu')
                : desk.layout.railHidden
                  ? tr('desk.expandSidebar')
                  : tr('desk.collapseSidebar')
            }
            aria-expanded={desk.compact ? desk.mobile : !desk.layout.railHidden}
          >
            {desk.compact ? <MenuIcon size={19} /> : <PanelLeft size={17} />}
          </button>
        )}
        <button className="brand" title={productName} onClick={() => go({})}>
          <span>
            <Box size={19} strokeWidth={2.1} />
          </span>
          {narrowHeader ? 'OMDC' : productName}
        </button>
        <VersionButton open={about} />
        {!run && !view.panel && post && preview !== post.id ? (
          <LocationPath project={postProject} boardId={post.boardId} task={post} go={go} />
        ) : (
          <LocationPath
            project={run ? undefined : current}
            boardId={board}
            domainId={domain}
            heading={run ? tr('workflow.workflow') : view.panel || !current ? heading : undefined}
            go={go}
          />
        )}
        {conn.execution === 'demo' && <span className="demo">{tr('desk.testOnly')}</span>}
        <div className={'live ' + conn.state} role="status" title={connectionLabel}>
          <i />
          {connectionLabel}
        </div>
        <button
          className="desk-icon"
          title={dark ? tr('desk.lightMode') : tr('desk.darkMode')}
          aria-label={dark ? tr('desk.lightMode') : tr('desk.darkMode')}
          onClick={toggleTheme}
        >
          {dark ? <Sun size={17} /> : <Moon size={17} />}
        </button>
      </header>
      {conn.state === 'disconnected' && (
        <div className="problem" role="alert">
          {tr('desk.reconnectingToTheServer')}{' '}
          <button className="link" onClick={conn.retry}>
            {tr('desk.reconnectNow')}
          </button>
        </div>
      )}
      {online && list.data && !list.data.statusCounts && (
        <div className="tracking" role="status">
          {tr('desk.connectedToAnOlderServerFinishActiveTasks')}
        </div>
      )}
      {applying && (
        <div className="tracking" role="status">
          {tr('desk.applyingApprovedCommit')} {applying}
          {tr('desk.toTheSourcePleaseWait')}
        </div>
      )}
      {pending && !applying && (
        <div className="problem" role="alert">
          {online && !pendingSupported ? (
            tr('desk.noResultReceivedCheckAgainInTheOriginal')
          ) : pending.path.endsWith('/apply') ? (
            tr('desk.commit') +
            String(pending.body.commit).slice(0, 12) +
            tr('desk.applyStatusUnknownResendTheSameApprovedRequest')
          ) : pending.path.endsWith('/completion') ? (
            tr('desk.completionUnconfirmedCheckUsingTheSameRequest')
          ) : pending.path.startsWith('/posts/') && pending.path.endsWith('/delete') ? (
            tr('desk.task2') +
            pending.body.confirmNumber +
            tr('desk.deletionUnconfirmedCheckWithTheSameRequest')
          ) : pending.path === '/posts' || pending.path === '/external-posts' ? (
            <span className="pending-task">
              {tr('desk.taskCreationUnconfirmed')}{' '}
              <bdi>{pendingTaskLabel(choices, pending.body)}</bdi>
            </span>
          ) : (
            tr('desk.noResultReceivedCheckWithTheSameRequest')
          )}
          <button
            className="link"
            disabled={busy || !online || !pendingSupported}
            onClick={() => void submit(pending)}
          >
            {pending.path.endsWith('/apply')
              ? tr('desk.resendIdenticalApproval')
              : pending.path === '/posts' || pending.path === '/external-posts'
                ? tr('desk.resendSameRequest')
                : tr('desk.checkResult')}
          </button>
        </div>
      )}
      {!conn.ready && conn.state === 'starting' && (
        <p className="wait">{tr('desk.connectingToDashboard')}</p>
      )}
    </>
  );
}
