import { inventoryWarning } from './skillCopy.ts';
import { t, locale } from './i18n.ts';
import { Cable, FolderSearch } from 'lucide-react';
import type {
  AiGlobalSettings,
  AiSettingsData,
  Inventory,
} from '../../../packages/contracts/ai.ts';
import { CodexSetup, type AccountAction } from './CodexConnection';

export { CodexSetup };

function when(at?: string) {
  return at ? new Date(at).toLocaleString(locale()) : t('tools.notChecked');
}

function Warnings({ inventory }: { inventory: Inventory | null }) {
  return (
    <>
      {!!inventory?.warnings.length && (
        <details className="ai-warn">
          <summary>{t('tools.scanWarnings', { count: inventory.warnings.length })}</summary>
          <ul>
            {inventory.warnings.map((warning, index) => (
              <li key={index}>{inventoryWarning(warning)}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function ProjectTools({
  data: { inventory, recent },
  dirty,
  hasFolder,
  scan,
}: {
  data: AiSettingsData;
  dirty: boolean;
  hasFolder: boolean;
  scan: () => void;
}) {
  const local = inventory?.providers || !inventory?.checkedAt ? null : inventory;
  const count = local?.items.filter((item) => item.projectId).length;
  return (
    <section>
      <div className="mg-line ai-row">
        <h2>
          <FolderSearch size={17} />
          {t('tools.projectFolder')}
        </h2>
        <button className="outline" type="button" disabled={dirty || !hasFolder} onClick={scan}>
          {t('tools.scanProjectInstructionsAndTools')}
        </button>
      </div>
      <p className="mg-text">
        {hasFolder
          ? t('tools.findInstructionsAndToolsSpecificToThis')
          : t('tools.addAFolderToScanForProject')}
        {local && (
          <>
            <br />
            {t('tools.projectItemsLastScan', { total: count, date: when(local.checkedAt) })}
          </>
        )}
        {dirty && hasFolder && (
          <>
            <br />
            {t('tools.saveOrDiscardChangesBeforeScanning')}
          </>
        )}
      </p>
      <Warnings inventory={local} />
      {!!recent.length && (
        <details>
          <summary>{t('tools.recentActivity')}</summary>
          <ul>
            {recent.map((entry, index) => (
              <li key={index}>
                {entry.name} · {entry.state} · {when(entry.at)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const guidance = {
  skill: {
    get name() {
      return t('tools.skill');
    },
    get text() {
      return t('tools.skillsAreInstructionsForSpecificTasksAllow');
    },
  },
  mcp: {
    get name() {
      return t('tools.mcpServer');
    },
    get text() {
      return t('tools.mcpServersLetYouReadExternalData');
    },
  },
  plugin: {
    get name() {
      return t('tools.plugin');
    },
    get text() {
      return t('tools.pluginsBundleSkillsAndServerSettingsExpand');
    },
  },
};

export function ToolDiscovery({
  children,
  inventory,
  kind,
  count,
  dirty,
  scan,
}: {
  children: React.ReactNode;
  inventory: Inventory | null;
  kind: keyof typeof guidance;
  count: number;
  dirty: boolean;
  scan: () => void;
}) {
  const { name, text } = guidance[kind];
  return (
    <section className="catalog-discovery">
      <div className="ai-row">
        <h2>
          {name}{' '}
          <span>
            {kind === 'plugin'
              ? t('tools.withAllowedFeatures', { count })
              : t('tools.allowed', { count })}
          </span>
        </h2>
        <button type="button" className="outline" disabled={dirty} onClick={scan}>
          <FolderSearch size={16} />
          {inventory?.checkedAt ? t('tools.rescanThisPc') : t('tools.scanThisPc')}
        </button>
        {children}
      </div>
      <div className="catalog-info">
        <Warnings inventory={inventory} />
        <details>
          <summary>{t('tools.managing', { name })}</summary>
          <p>{text}</p>
          <p>{t('tools.rescanningPreservesPermissionsForItemsWithThe')}</p>
          {inventory?.checkedAt && (
            <small>{t('tools.lastScanAt', { date: when(inventory.checkedAt) })}</small>
          )}
        </details>
      </div>
      {dirty && (
        <small className="mg-text">{t('tools.saveOrDiscardChangesBeforeContinuing')}</small>
      )}
    </section>
  );
}

function installed(found?: boolean) {
  return found === undefined
    ? t('tools.notScanned')
    : found
      ? t('tools.executableFound')
      : t('tools.notFoundOnPath');
}

export function AiChecks({
  data: { inventory, connection, version },
  demo,
  account,
  dirty,
  busy,
  run,
}: {
  data: AiGlobalSettings;
  demo: boolean;
  account: AccountAction;
  dirty: boolean;
  busy: boolean;
  run: (action: 'discover' | 'connect') => Promise<boolean>;
}) {
  return (
    <section>
      <h2>
        <Cable size={18} aria-hidden="true" /> {t('tools.codexConnection')}
      </h2>
      <CodexSetup
        version={version}
        demo={demo}
        connection={connection}
        busy={busy}
        dirty={dirty}
        connect={() => run('connect')}
        account={account}
      />
      <details>
        <summary>{t('tools.dataSharedExternally')}</summary>
        <ul>
          <li>
            <strong>{t('tools.signInAndConnectionChecks')}</strong>
            {t('tools.signInData')}
          </li>
          <li>
            <strong>{t('tools.analysisAndDevelopment')}</strong>
            {t('tools.analysisData')}
          </li>
          <li>
            <strong>{t('tools.directorChatsAndFollowUpDrafts')}</strong>
            {t('tools.directorData')}
          </li>
          <li>
            <strong>{t('tools.domainContextSharing')}</strong>
            {t('tools.domainData')}
          </li>
          <li>
            <strong>{t('tools.skillsAndPlugins')}</strong>
            {t('tools.skillsData')}
          </li>
          <li>
            <strong>{t('tools.mcpServer')}</strong>
            {t('tools.mcpData')}
          </li>
          <li>
            <strong>{t('tools.webResearch')}</strong>
            {t('tools.researchData')}
          </li>
        </ul>
      </details>
      {!demo && (
        <details>
          <summary>{t('tools.otherAiInstallationsClaudeAndGemini')}</summary>
          <div className="mg-fields ai-providers">
            <div className="mg-line ai-row">
              <button
                type="button"
                className="outline"
                disabled={dirty || busy}
                onClick={() => void run('discover')}
              >
                {inventory?.checkedAt
                  ? t('tools.rescanInstalledTools')
                  : t('tools.scanInstalledTools')}
              </button>
            </div>
            <dl>
              <dt>Claude Code</dt>
              <dd>{installed(inventory?.providers?.claude)}</dd>
              <dt>Gemini CLI</dt>
              <dd>{installed(inventory?.providers?.gemini)}</dd>
              <dt>{t('tools.runTasks')}</dt>
              <dd>{t('tools.notYetSupported')}</dd>
              <dt>{t('tools.lastScan')}</dt>
              <dd>{when(inventory?.providers && inventory.checkedAt)}</dd>
            </dl>
            <p className="mg-text">{t('tools.codexRunsTasksScanningAlsoRefreshesThe')}</p>
          </div>
        </details>
      )}
      {!demo && dirty && (
        <p className="ai-note">{t('tools.saveOrDiscardChangesBeforeSwitchingAccounts')}</p>
      )}
    </section>
  );
}
