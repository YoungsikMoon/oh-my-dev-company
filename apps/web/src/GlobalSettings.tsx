import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogTitle, useMediaQuery } from '@mui/material';
import {
  Cable,
  FileText,
  Info,
  Library,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  Unplug,
  X,
} from 'lucide-react';
import { productVersion } from '../../../packages/contracts/product.ts';
import { ToolAddDialog } from './ToolAddDialog';
import { Editor } from './ManagementForms';
import type {
  AiGlobalSettings,
  AiPolicy,
  CatalogItem,
  ToolImport,
} from '../../../packages/contracts/ai.ts';
import { AiCatalog } from './AiCatalog';
import { globalCatalogInfo } from './globalCatalogModel';
import { LegacyCatalogChanges } from './CatalogChanges';
import { AiChecks, ToolDiscovery } from './AiChecks';
import { AiModelSettings } from './AiModelSettings';
import { useAiSettings, WorkRules } from './useAiSettings';
import './aiSettings.css';
import './aiWorkspace.css';
import './globalSettings.css';

const About = lazy(() => import('./About'));
const AgentSettings = lazy(() => import('./AgentSettings'));

const sections = [
  { id: 'connection', title: 'AI 연동', Icon: Cable },
  { id: 'rules', title: '공통 업무 규칙', Icon: FileText },
  { id: 'skill', title: '스킬', Icon: Library },
  { id: 'mcp', title: 'MCP 서버', Icon: Plug },
  { id: 'plugin', title: '플러그인', Icon: Puzzle },
  { id: 'external', title: '외부 AI 연동', Icon: Unplug },
  { id: 'about', title: '앱 정보', Icon: Info },
] as const;

export type GlobalPage = (typeof sections)[number]['id'];
export default function GlobalSettings({
  close,
  demo = false,
  initialPage = 'connection',
}: {
  close: () => void;
  demo?: boolean;
  initialPage?: GlobalPage;
}) {
  const [page, setPage] = useState<GlobalPage>(initialPage);
  const standalone = page === 'about' || page === 'external';
  const [revealId, setRevealId] = useState<string>();
  const [adding, setAdding] = useState<ToolImport['kind']>();
  const [confirm, setConfirm] = useState<{ item: CatalogItem; action: 'verify' | 'remove' }>();
  const [catalogKey, setCatalogKey] = useState(0);
  const fullScreen = useMediaQuery('(max-width:740px)');
  const selectedTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (fullScreen) selectedTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [page, fullScreen]);
  const {
    data,
    loading,
    edit,
    dirty,
    busy,
    pending,
    account,
    stale,
    run,
    reload,
    footer,
    error,
    clearError,
  } = useAiSettings<AiGlobalSettings>('/ai', null, true, false, ({ version, system }) => ({
    version,
    system,
  }));
  function dismiss() {
    if (pending) return;
    if (!dirty || window.confirm('저장하지 않은 전역 설정을 버리고 닫을까요?')) close();
  }
  function update(patch: Partial<AiPolicy>) {
    if (data) edit({ ...data, system: { ...data.system, ...patch } });
  }
  const selected = new Set(data?.system.allow);
  const info = useMemo(
    () => globalCatalogInfo(data?.inventory?.items ?? [], data?.system.allow ?? []),
    [data?.inventory?.items, data?.system.allow],
  );
  const count =
    data?.inventory?.items.filter(
      (item) =>
        item.kind === page &&
        !item.projectId &&
        (item.kind === 'skill' ? selected.has(item.id) : info.get(item.id)?.active),
    ).length ?? 0;
  const attention = data?.inventory?.changes?.filter(
    ({ before, status }) => status !== 'retained' && selected.has(before.id),
  );
  return (
    <Dialog
      open
      onClose={dismiss}
      aria-labelledby="office-global-title"
      maxWidth={false}
      fullScreen={fullScreen}
      className={
        'global-settings' +
        (page === 'connection' || page === 'rules' || standalone ? '' : ' global-catalog')
      }
    >
      <DialogTitle className="global-heading" id="office-global-title">
        전역 설정
        {!standalone && (
          <button type="button" className="plain" onClick={() => void reload()} disabled={busy}>
            <RefreshCw size={14} />
            다시 불러오기
          </button>
        )}
        <button
          type="button"
          className="icon"
          aria-label="전역 설정 닫기"
          onClick={dismiss}
          disabled={!!pending}
        >
          <X size={19} />
        </button>
      </DialogTitle>
      <div className="global-body mg ai-settings">
        <nav className="global-menu" aria-label="전역 설정 항목">
          {sections.map(({ id, title, Icon }) => (
            <button
              key={id}
              ref={id === page ? selectedTab : undefined}
              type="button"
              className={id === 'about' ? 'global-about' : undefined}
              aria-current={id === page ? 'page' : undefined}
              disabled={pending === 'login' || pending === 'logout'}
              onClick={() => {
                setRevealId(undefined);
                setPage(id);
              }}
            >
              <Icon size={17} aria-hidden="true" />
              {id === 'about' ? (
                <div>
                  {title}
                  <small>v{productVersion}</small>
                </div>
              ) : (
                title
              )}
              {attention?.some(({ before }) => before.kind === id) && (
                <small className="global-review">확인 필요</small>
              )}
              {(id === 'skill' || id === 'mcp' || id === 'plugin') && data?.inventory && (
                <span>{data.inventory.items.filter((item) => item.kind === id).length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="global-main">
          <div
            key={page}
            className="global-scroll"
            role="region"
            aria-label={sections.find((s) => s.id === page)?.title}
            aria-busy={!standalone && busy}
          >
            {page === 'about' ? (
              <Suspense fallback={<p role="status">앱 정보를 불러오고 있습니다.</p>}>
                <About />
              </Suspense>
            ) : page === 'external' ? (
              <Suspense fallback={<p role="status">외부 AI 연동 설정을 불러오고 있습니다.</p>}>
                <AgentSettings demo={demo} />
              </Suspense>
            ) : !data ? (
              loading
            ) : (
              <fieldset disabled={busy || stale}>
                {page === 'connection' ? (
                  <>
                    <AiChecks
                      data={data}
                      demo={demo}
                      dirty={dirty}
                      busy={busy}
                      run={run}
                      account={account}
                    />
                    <LegacyCatalogChanges data={data} change={(allow) => update({ allow })} />
                    <details className="aw-model">
                      <summary>모델과 추론 강도 · 고급 설정</summary>
                      <AiModelSettings
                        models={data.connection?.models ?? []}
                        inherited={[]}
                        value={data.system}
                        change={update}
                        restriction={{
                          ids: data.system.models,
                          change: (models) => update({ models }),
                        }}
                      />
                    </details>
                  </>
                ) : page === 'rules' ? (
                  <WorkRules
                    global
                    value={data.system.instructions}
                    change={(instructions) => update({ instructions })}
                  />
                ) : (
                  <>
                    {!demo ? (
                      <ToolDiscovery
                        inventory={data.inventory}
                        kind={page}
                        count={count}
                        dirty={dirty}
                        scan={() => void run('discover')}
                      >
                        <button
                          type="button"
                          className="primary"
                          disabled={dirty}
                          onClick={() => {
                            clearError();
                            setAdding(page);
                          }}
                        >
                          <Plus size={16} />
                          {sections.find((s) => s.id === page)?.title} 추가
                        </button>
                      </ToolDiscovery>
                    ) : (
                      <p className="mg-text">
                        예시 모드에서는 PC 검색과 외부 연결을 지원하지 않습니다.
                      </p>
                    )}
                    <AiCatalog
                      key={catalogKey}
                      locked={dirty || demo}
                      manage={(action, item) => {
                        clearError();
                        setConfirm({ action, item });
                      }}
                      scope="system"
                      data={data}
                      info={info}
                      revealId={revealId}
                      openItem={(item) => {
                        setRevealId(item.id);
                        setPage(item.kind);
                      }}
                      kind={page}
                      change={({ allow }) => update({ allow })}
                    />
                  </>
                )}
              </fieldset>
            )}
          </div>
          {(!standalone || dirty || busy) && footer()}
        </div>
      </div>
      {adding && (
        <ToolAddDialog
          kind={adding}
          busy={busy}
          error={error}
          onClose={() => {
            setAdding(undefined);
            clearError();
          }}
          onAdd={async (add) => {
            if (!(await run('save', { add }))) return false;
            setAdding(undefined);
            setCatalogKey((n) => n + 1);
            return true;
          }}
        />
      )}
      {confirm && (
        <Editor
          title={confirm.action === 'verify' ? 'MCP 서버 연결 확인' : '추가한 항목 삭제'}
          label={confirm.action === 'verify' ? '연결하고 도구 확인' : '앱에서 삭제'}
          busy={busy}
          destructive={confirm.action === 'remove'}
          close={() => {
            setConfirm(undefined);
            clearError();
          }}
          submit={() =>
            run(
              'save',
              confirm.action === 'remove'
                ? { remove: confirm.item.id }
                : { verify: confirm.item.id, endpoint: confirm.item.endpoint! },
            )
          }
        >
          <strong>{confirm.item.name}</strong>
          {confirm.action === 'verify' ? (
            <>
              <code style={{ overflowWrap: 'anywhere' }}>{confirm.item.endpoint}</code>
              <p>
                이 주소에 접속해 도구 목록을 받습니다. 지금은 도구를 실행하거나 업무 자료를 보내지
                않습니다. 변경된 도구의 허용과 조회값은 초기화됩니다.
              </p>
              <p>읽기 전용 표시는 서버가 제공합니다. 신뢰하는 서버인지 주소를 확인하세요.</p>
            </>
          ) : (
            <p>
              모든 프로젝트에서 이 항목{confirm.item.kind === 'plugin' ? '과 포함된 스킬·서버' : ''}
              의 앱 사본과 사용 설정을 삭제합니다. PC의 원본 파일은 유지됩니다.
            </p>
          )}
          {error && (
            <div role="alert" className="problem">
              {error}
            </div>
          )}
        </Editor>
      )}
    </Dialog>
  );
}
