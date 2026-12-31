import { t as tr } from './i18n.ts';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogTitle, useMediaQuery } from '@mui/material';
import {
  Cable,
  FileText,
  Info,
  Library,
  Languages,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  Unplug,
  Workflow,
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
import { AutonomySettings } from './AutonomySettings';
import { AiCatalog } from './AiCatalog';
import { globalCatalogInfo } from './globalCatalogModel';
import { LegacyCatalogChanges } from './CatalogChanges';
import { AiChecks, ToolDiscovery } from './AiChecks';
import { AiModelSettings } from './AiModelSettings';
import { useAiSettings, WorkRules } from './useAiSettings';
import './aiSettings.css';
import './aiWorkspace.css';
import './globalSettings.css';
import { LanguageSettings } from './LanguageSettings';
import { language as settingsLanguage } from './i18n.ts';

const About = lazy(() => import('./About'));
const AgentSettings = lazy(() => import('./AgentSettings'));

const sections = [
  {
    id: 'language',
    get title() {
      return settingsLanguage() === 'ko' ? '언어 · Language' : 'Language · 한국어';
    },
    Icon: Languages,
  },
  {
    id: 'connection',
    get title() {
      return tr('desk.aiConnection');
    },
    Icon: Cable,
  },
  {
    id: 'autonomy',
    get title() {
      return tr('ade.title');
    },
    Icon: Workflow,
  },
  {
    id: 'rules',
    get title() {
      return tr('desk.sharedRules');
    },
    Icon: FileText,
  },
  {
    id: 'skill',
    get title() {
      return tr('desk.skills');
    },
    Icon: Library,
  },
  {
    id: 'mcp',
    get title() {
      return tr('desk.mcpServers');
    },
    Icon: Plug,
  },
  {
    id: 'plugin',
    get title() {
      return tr('desk.plugins');
    },
    Icon: Puzzle,
  },
  {
    id: 'external',
    get title() {
      return tr('desk.externalAi');
    },
    Icon: Unplug,
  },
  {
    id: 'about',
    get title() {
      return tr('desk.about');
    },
    Icon: Info,
  },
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
  const visibleSections = demo ? sections.filter(({ id }) => id !== 'autonomy') : sections;
  const standalone = page === 'about' || page === 'external' || page === 'language';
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
    if (!dirty || window.confirm(tr('desk.discardUnsavedSettingsAndClose'))) close();
  }
  function update(patch: Partial<AiPolicy>) {
    if (data) edit({ ...data, system: { ...data.system, ...patch } });
  }
  const selected = new Set(data?.system.allow);
  const info = useMemo(
    () => globalCatalogInfo(data?.inventory?.items ?? [], data?.system.allow ?? []),
    [data?.inventory?.items, data?.system.allow, settingsLanguage()],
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
        (page === 'connection' || page === 'rules' || page === 'autonomy' || standalone
          ? ''
          : ' global-catalog')
      }
    >
      <DialogTitle className="global-heading" id="office-global-title">
        {tr('desk.settings')}
        {!standalone && (
          <button type="button" className="plain" onClick={() => void reload()} disabled={busy}>
            <RefreshCw size={14} />
            {tr('desk.reload')}
          </button>
        )}
        <button
          type="button"
          className="icon"
          aria-label={tr('desk.closeSettings')}
          onClick={dismiss}
          disabled={!!pending}
        >
          <X size={19} />
        </button>
      </DialogTitle>
      <div className="global-body mg ai-settings">
        <nav className="global-menu" aria-label={tr('desk.settingsSections')}>
          {visibleSections.map(({ id, title, Icon }) => (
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
                <small className="global-review">{tr('delivery.reviewNeeded')}</small>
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
            {page === 'language' ? (
              <LanguageSettings />
            ) : page === 'about' ? (
              <Suspense fallback={<p role="status">{tr('desk.loadingAppDetails')}</p>}>
                <About />
              </Suspense>
            ) : page === 'external' ? (
              <Suspense fallback={<p role="status">{tr('desk.loadingExternalAiSettings')}</p>}>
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
                      <summary>{tr('desk.modelsAndReasoningAdvanced')}</summary>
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
                ) : page === 'autonomy' ? (
                  <AutonomySettings
                    value={data.system.autonomy}
                    change={(autonomy) => update({ autonomy })}
                  />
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
                          {sections.find((s) => s.id === page)?.title} {tr('delivery.add')}
                        </button>
                      </ToolDiscovery>
                    ) : (
                      <p className="mg-text">
                        {tr('desk.pcDiscoveryAndExternalConnectionsAreUnavailableIn')}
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
          {(!standalone || dirty || busy) &&
            footer(undefined, page === 'autonomy' ? tr('ade.saveHint') : undefined)}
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
          title={
            confirm.action === 'verify' ? tr('desk.checkMcpConnection') : tr('desk.removeItem')
          }
          label={
            confirm.action === 'verify'
              ? tr('desk.connectAndInspectTools')
              : tr('desk.removeFromApp')
          }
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
              <p>{tr('desk.connectToThisAddressToListToolsNo')}</p>
              <p>{tr('desk.theServerReportsReadOnlyStatusVerifyThe')}</p>
            </>
          ) : (
            <p>
              {tr('desk.removeThisItem')}
              {confirm.item.kind === 'plugin' ? tr('desk.andItsSkillsAndServers') : ''}
              {tr('desk.fromAllProjectsIncludingAppCopiesAndSettings')}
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
