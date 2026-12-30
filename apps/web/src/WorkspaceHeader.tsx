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
    ? '실시간 연결'
    : conn.state === 'starting'
      ? '연결 중'
      : '연결 끊김';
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
                ? '대표실 메뉴 열기'
                : desk.layout.railHidden
                  ? '왼쪽 메뉴 펼치기'
                  : '왼쪽 메뉴 접기'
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
            heading={run ? '업무 흐름' : view.panel || !current ? heading : undefined}
            go={go}
          />
        )}
        {conn.execution === 'demo' && <span className="demo">테스트 전용</span>}
        <div className={'live ' + conn.state} role="status" title={connectionLabel}>
          <i />
          {connectionLabel}
        </div>
        <button
          className="desk-icon"
          title={dark ? '라이트 모드' : '다크 모드'}
          aria-label={dark ? '라이트 모드' : '다크 모드'}
          onClick={toggleTheme}
        >
          {dark ? <Sun size={17} /> : <Moon size={17} />}
        </button>
      </header>
      {conn.state === 'disconnected' && (
        <div className="problem" role="alert">
          서버와 다시 연결하고 있습니다.{' '}
          <button className="link" onClick={conn.retry}>
            지금 연결
          </button>
        </div>
      )}
      {online && list.data && !list.data.statusCounts && (
        <div className="tracking" role="status">
          이전 버전의 서버에 연결되어 있습니다. 새 상태와 담당자 필터를 사용하려면 진행 중인 업무가
          끝난 뒤 최신 버전으로 다시 열어 주세요.
        </div>
      )}
      {applying && (
        <div className="tracking" role="status">
          승인한 커밋 {applying}을 원본에 반영하고 있습니다. 잠시 기다려 주세요.
        </div>
      )}
      {pending && !applying && (
        <div className="problem" role="alert">
          {online && !pendingSupported ? (
            '이전 요청의 결과를 받지 못했습니다. 요청했던 실행 환경에서 다시 확인하세요.'
          ) : pending.path.endsWith('/apply') ? (
            '커밋 ' +
            String(pending.body.commit).slice(0, 12) +
            '의 원본 반영 결과를 받지 못했습니다. 승인한 요청을 같은 키로 다시 전송합니다.'
          ) : pending.path.endsWith('/completion') ? (
            '업무 완료 상태를 확인하지 못했습니다. 같은 요청으로 결과를 확인해 주세요.'
          ) : pending.path.startsWith('/posts/') && pending.path.endsWith('/delete') ? (
            '업무 #' +
            pending.body.confirmNumber +
            ' 삭제 결과를 받지 못했습니다. 같은 요청으로 확인해 주세요.'
          ) : pending.path === '/posts' ? (
            <span className="pending-task">
              업무 등록 결과를 받지 못했습니다. <bdi>{pendingTaskLabel(choices, pending.body)}</bdi>
            </span>
          ) : (
            '처리 결과를 받지 못했습니다. 같은 요청으로 확인해 주세요.'
          )}
          <button
            className="link"
            disabled={busy || !online || !pendingSupported}
            onClick={() => void submit(pending)}
          >
            {pending.path.endsWith('/apply')
              ? '동일 승인 요청 재전송'
              : pending.path === '/posts'
                ? '같은 요청 다시 보내기'
                : '결과 확인'}
          </button>
        </div>
      )}
      {!conn.ready && conn.state === 'starting' && (
        <p className="wait">대표실에 연결하고 있습니다.</p>
      )}
    </>
  );
}
