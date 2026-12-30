import { t, locale } from './i18n.ts';
import { useId, useRef, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, RefreshCw } from 'lucide-react';
import type { Project } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import './agentSettings.css';

const endpoint = '/agent-settings';
const key = ['agent-settings'];
const grants = {
  get read() {
    return t('tools.readOnly');
  },
  get chat() {
    return t('tools.readAndChat');
  },
  get work() {
    return t('tools.chatAndManageTasks');
  },
};
type Grant = keyof typeof grants;
type Integration = 'skill' | 'mcp';
type Option = 'installed' | 'missing' | 'outdated' | 'changed' | 'unavailable';
type Change = 'save' | 'disconnect' | 'rotate' | `${'install' | 'remove'}-${Integration}`;
type Scope = { grants: Record<string, Grant>; diffProjects: string[] };
interface Settings extends Scope {
  version: number;
  enabled: boolean;
  cliReady: boolean;
  credentialReady: boolean;
  cliPath: string;
  appVersion: string;
  skillState: Option;
  skillPath: string;
  mcpState: Option;
  mcpCommand: string;
  mcpConfig: string;
  diagnostic?: string;
  logs: { at: string; client: string; op: string; status: string; bytes: number }[];
  usage: { calls: number; bytes: number; errors: number };
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const [note, setNote] = useState('');
  return (
    <div className="agent-copy">
      <code>{value}</code>
      <button
        type="button"
        className="plain"
        aria-label={t('tools.copyLabel', { label })}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setNote(t('tools.copied'));
          } catch {
            setNote(t('tools.selectTheTextAndCopyItManually'));
          }
        }}
      >
        <Copy size={14} aria-hidden="true" /> {t('tools.copy')}
      </button>
      {note && <small role="status">{note}</small>}
    </div>
  );
}

function ProjectScope({
  projects,
  scope,
  setScope,
}: {
  projects: Project[];
  scope: Scope;
  setScope: (next: Scope) => void;
}) {
  const names = new Set(projects.map((p) => p.name));
  function update(id: string, role: Grant | '') {
    const next = { ...scope.grants };
    if (role) next[id] = role;
    else delete next[id];
    setScope({
      grants: next,
      diffProjects: scope.diffProjects.filter((p) => p !== id || role === 'work'),
    });
  }
  const roles = Object.values(scope.grants);
  return (
    <>
      <p>{t('tools.otherProgramsRunningUnderThisWindowsAccount')}</p>
      <div className="agent-scopes">
        {projects.map(({ id, name }) => {
          const project = names.size === projects.length ? name : name + ' · ' + id;
          const role = scope.grants[id];
          return (
            <div key={id} className="agent-project">
              <label className="mg-toggle">
                <input
                  type="checkbox"
                  checked={!!role}
                  onChange={(e) => update(id, e.target.checked ? 'read' : '')}
                />
                {project}
              </label>
              {role && (
                <select
                  aria-label={t('tools.permissionsFor', { project })}
                  value={role}
                  onChange={(e) => update(id, e.target.value as Grant)}
                >
                  {Object.entries(grants).map(([v, title]) => (
                    <option key={v} value={v}>
                      {title}
                    </option>
                  ))}
                </select>
              )}
              {role === 'work' && (
                <label className="mg-toggle agent-diff">
                  <input
                    type="checkbox"
                    aria-label={t('tools.shareCodeChangesFor', { project })}
                    checked={scope.diffProjects.includes(id)}
                    onChange={(e) =>
                      setScope({
                        ...scope,
                        diffProjects: e.target.checked
                          ? [...scope.diffProjects, id]
                          : scope.diffProjects.filter((p) => p !== id),
                      })
                    }
                  />
                  {t('tools.includeCodeChangesFromIsolatedWorkspaces')}
                </label>
              )}
            </div>
          );
        })}
      </div>
      <div className="agent-guide">
        <p>
          <strong>{t('tools.readOnly')}</strong>{' '}
          {t('tools.readTasksConversationsGoalsChecksAndReports')}
        </p>
        <p>
          <strong>{t('tools.readAndChat')}</strong> {t('tools.addCommentsChatWithTheAiDirector')}
        </p>
        <p>
          <strong>{t('tools.chatAndManageTasks')}</strong>{' '}
          {t('tools.alsoAssignOrCancelTasksAndSupplement')}
        </p>
      </div>
      {roles.some((role) => role !== 'read') && (
        <p className="ai-warn">{t('tools.chattingWithTheDirectorOrRunningAi')}</p>
      )}
      <p className="mg-text">{t('tools.onlyTheOwnerCanAllowAutomaticRevisions')}</p>
    </>
  );
}

function describe(change: Change, data: Settings) {
  if (change === 'save')
    return {
      title: data.enabled
        ? t('tools.manageProjectPermissions')
        : t('tools.connectProjectsToExternalAi'),
      button: data.enabled ? t('tools.savePermissions') : t('tools.allowAccess'),
    };
  if (change === 'disconnect')
    return {
      title: t('tools.disconnectExternalAi'),
      button: t('tools.disconnect'),
      text: t('tools.thisRevokesExternalAccessToEveryProject'),
    };
  if (change === 'rotate')
    return {
      title: t('tools.rotateAccessKey'),
      button: t('tools.rotateKey'),
      text: t('tools.theOldKeyExpiresImmediatelyProjectPermissions'),
    };
  const skill = change.endsWith('-skill');
  const remove = change.startsWith('remove');
  const state = skill ? data.skillState : data.mcpState;
  const button = remove
    ? t('tools.remove')
    : state === 'outdated'
      ? t('tools.update')
      : skill
        ? t('tools.install')
        : t('tools.register');
  return {
    title: (skill ? t('tools.codexSkill') : t('tools.codexMcpServer')) + button,
    button,
    text: skill
      ? remove
        ? t('tools.removeTheOmdcSkillFromThePath')
        : t('tools.installTheOmdcUsageGuideAndCommand')
      : remove
        ? t('tools.removeTheOmdcMcpServerRegisteredBy')
        : t('tools.registerOmdcSLocalMcpServerIn'),
    target: skill ? data.skillPath : data.mcpConfig,
  };
}

function GrantDialog({
  data,
  projects,
  change,
  busy,
  save,
  close,
}: {
  data: Settings;
  projects: Project[];
  change: Change;
  busy: boolean;
  save: (scope: Scope) => Promise<void>;
  close: () => void;
}) {
  const titleId = useId();
  const [error, setError] = useState('');
  const [scope, setScope] = useState<Scope>(() => ({
    grants: data.enabled
      ? Object.fromEntries(
          projects.filter((p) => data.grants[p.id]).map((p) => [p.id, data.grants[p.id]]),
        )
      : {},
    diffProjects: data.enabled
      ? projects
          .filter((p) => data.grants[p.id] === 'work' && data.diffProjects.includes(p.id))
          .map((p) => p.id)
      : [],
  }));
  const { title, button, text, target } = describe(change, data);
  const count = Object.keys(scope.grants).length;
  const destructive = change === 'disconnect' || change.startsWith('remove-');
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby={titleId}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <DialogTitle id={titleId}>{title}</DialogTitle>
      <DialogContent className="agent-dialog">
        <fieldset className="mg-form mg-fields" disabled={busy}>
          {change === 'save' ? (
            <ProjectScope projects={projects} scope={scope} setScope={setScope} />
          ) : (
            <>
              <p>{text}</p>
              {target && <code>{target}</code>}
              {change === 'install-mcp' && (
                <>
                  <p>{t('tools.equivalentCommandToRegisterThisServer')}</p>
                  <code>{data.mcpCommand}</code>
                </>
              )}
              {change.includes('-') && (
                <p className="mg-text">{t('tools.otherSkillsAndServerSettingsArePreserved')}</p>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </fieldset>
      </DialogContent>
      <DialogActions className="mg-footer">
        {change === 'save' && (
          <span className="agent-count">
            {count
              ? t('tools.projectCount', { count })
              : data.enabled
                ? t('tools.disconnectToBlockAccessToAllProjects')
                : t('tools.selectAProject')}
          </span>
        )}
        <button type="button" className="outline" disabled={busy} onClick={close}>
          {t('tools.cancel')}
        </button>
        <button
          type="button"
          className={destructive ? 'primary mg-delete' : 'primary'}
          disabled={busy || (change === 'save' && !count)}
          onClick={async () => {
            setError('');
            try {
              await save(scope);
            } catch (err) {
              setError(explain(err));
            }
          }}
        >
          {busy ? t('tools.working') : button}
        </button>
      </DialogActions>
    </Dialog>
  );
}

const toolStates = {
  get installed() {
    return t('tools.configured');
  },
  get missing() {
    return t('tools.notConfigured');
  },
  get changed() {
    return t('tools.reviewRequired');
  },
  get unavailable() {
    return t('tools.unavailable');
  },
  get outdated() {
    return t('tools.updateAvailable');
  },
};
function CodexTool({
  data,
  tool,
  open,
}: {
  data: Settings;
  tool: Integration;
  open: (change: Change) => void;
}) {
  const skill = tool === 'skill';
  const state = skill ? data.skillState : data.mcpState;
  const name = skill ? t('tools.omdcSkill') : t('tools.mcpServer');
  const action: Change = state === 'installed' ? `remove-${tool}` : `install-${tool}`;
  const label = describe(action, data).button;
  return (
    <div className="agent-row">
      <div>
        <strong>{name}</strong>
        <span className={'agent-state ' + state}>{toolStates[state]}</span>
        <p>
          {skill ? t('tools.teachCodexHowToUseOmdcAnd') : t('tools.addOmdcTaskActionsToTheCodex')}
        </p>
        {state === 'changed' && (
          <p className="ai-reason">{t('tools.anEntryWithThisNameHasDifferent')}</p>
        )}
        {state === 'unavailable' && (
          <p className="ai-reason">{t('tools.checkTheCodexInstallationAndAccessTo')}</p>
        )}
      </div>
      {state === 'outdated' && (
        <button
          type="button"
          className="plain"
          aria-label={t('tools.agentSettingsRemove', { name })}
          onClick={() => open(`remove-${tool}`)}
        >
          {t('tools.remove')}
        </button>
      )}
      {state !== 'changed' && state !== 'unavailable' && (
        <button
          type="button"
          className="outline"
          aria-label={name + ' ' + label}
          disabled={!data.cliReady && state !== 'installed'}
          onClick={() => open(action)}
        >
          {label}
        </button>
      )}
    </div>
  );
}

function Usage({ data }: { data: Settings }) {
  const { calls, bytes, errors } = data.usage;
  return (
    <details className="agent-usage">
      <summary>
        {t('tools.requestStats', {
          calls: calls.toLocaleString(locale()),
          bytes: bytes.toLocaleString(locale()),
          errors: errors.toLocaleString(locale()),
        })}
      </summary>
      <p>{t('tools.basedOnTheLatest500CallsResponse')}</p>
      {data.logs.length ? (
        <table>
          <caption>{t('tools.recentCalls', { count: data.logs.length })}</caption>
          <thead>
            <tr>
              <th>{t('tools.time')}</th>
              <th>{t('tools.tool')}</th>
              <th>{t('tools.request')}</th>
              <th>{t('tools.result')}</th>
              <th>{t('tools.responseB')}</th>
            </tr>
          </thead>
          <tbody>
            {data.logs.map(({ at, client, op, status, bytes }, i) => (
              <tr key={i}>
                <td>
                  <time dateTime={at}>
                    {new Date(at).toLocaleString(locale(), {
                      month: 'numeric',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </time>
                </td>
                <td>{client.toUpperCase()}</td>
                <td>{op}</td>
                <td>
                  {status === 'ok'
                    ? t('tools.success')
                    : status === 'error'
                      ? t('tools.error')
                      : status}
                </td>
                <td>{bytes.toLocaleString(locale())}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>{t('tools.noRequestsFromExternalAiYet')}</p>
      )}
    </details>
  );
}

export default function AgentSettings({ demo }: { demo: boolean }) {
  const client = useQueryClient();
  const [dialog, setDialog] = useState<{ change: Change; data: Settings; projects: Project[] }>();
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const settings = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<Settings>(endpoint, { signal }),
    staleTime: 0,
    gcTime: 0,
    enabled: !demo,
  });
  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: ({ signal }) => api<Project[]>('/projects', { signal }),
    enabled: !demo && !!settings.data,
  });
  const data = settings.data;
  const busy = pending || settings.isFetching;
  const unsupported = settings.error && 'status' in settings.error && settings.error.status === 404;
  function reload() {
    setNotice('');
    setError('');
    void settings.refetch();
    void projects.refetch();
  }
  if (demo || unsupported)
    return (
      <section>
        <h2>{t('tools.externalAi')}</h2>
        <p className="mg-text">
          {demo
            ? t('tools.externalAiIsUnavailableInDemoMode')
            : t('tools.externalAiIsUnavailableOnThisServer')}
          {t('tools.openTheOmdcDesktopAppInNormal')}
        </p>
      </section>
    );
  if (!data || settings.error)
    return settings.error ? (
      <div role="alert" className="problem">
        {explain(settings.error)}
        <button type="button" className="link" onClick={reload}>
          {t('tools.retry')}
        </button>
      </div>
    ) : (
      <p role="status">{t('tools.checkingConnection')}</p>
    );
  const active = projects.data?.filter((p) => !p.archived) ?? [];
  const allowed = active.filter((p) => data.grants[p.id]);
  const open = (change: Change) => setDialog({ change, data, projects: active });
  async function run(change: Change | 'diagnose', current: Settings, scope?: Scope) {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setError('');
    setNotice('');
    try {
      const body = {
        version: current.version,
        action: change === 'disconnect' ? 'save' : change,
        ...(change === 'save'
          ? { enabled: true, ...scope }
          : change === 'disconnect'
            ? { enabled: false, grants: {}, diffProjects: [] }
            : {}),
      };
      await client.cancelQueries({ queryKey: key });
      const result = await api<Settings>(endpoint, {
        body,
        key: crypto.randomUUID(),
        timeoutMs: 30000,
      });
      client.setQueryData(key, result);
      setNotice(
        change === 'diagnose'
          ? result.diagnostic || t('tools.checkTheConnectionAgain')
          : change === 'save'
            ? t('tools.projectPermissionsSaved')
            : change === 'rotate'
              ? t('tools.accessKeyRotated')
              : change === 'disconnect'
                ? t('tools.externalAiDisconnected')
                : t('tools.codexSettingsUpdatedRestartCodex'),
      );
      setDialog(undefined);
    } finally {
      sending.current = false;
      setPending(false);
    }
  }
  return (
    <div className="agent-settings" aria-busy={busy}>
      <section>
        <div className="agent-row">
          <div>
            <h2>{t('tools.externalAi')}</h2>
            <p>{t('tools.letCodexAndOtherAppsOnThis')}</p>
          </div>
          <button type="button" className="plain" disabled={busy} onClick={reload}>
            <RefreshCw size={14} aria-hidden="true" />
            {t('tools.refresh')}
          </button>
        </div>
        <div className="agent-row agent-access">
          <div>
            <strong>
              {data.enabled ? t('tools.externalAccessOn') : t('tools.externalAccessOff')}
            </strong>
            {projects.error ? (
              <p role="alert">{t('tools.couldnTLoadProjectsRefreshToTry')}</p>
            ) : !projects.data ? (
              <p>{t('tools.checkingProjects')}</p>
            ) : !active.length ? (
              <p>{t('tools.addAProjectToTheDashboardFirst')}</p>
            ) : !data.enabled ? (
              <p>{t('tools.selectedProjectsStartWithReadOnlyAccess')}</p>
            ) : !allowed.length ? (
              <p>{t('tools.noProjectsCurrentlyAllowAccess')}</p>
            ) : (
              <ul>
                {allowed.map((p) => (
                  <li key={p.id}>
                    <span>{p.name}</span> {grants[data.grants[p.id]]}
                    {data.diffProjects.includes(p.id) ? t('tools.codeSharingOn') : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            className={data.enabled ? 'outline' : 'primary'}
            disabled={
              busy || !!projects.error || !active.length || (!data.enabled && !data.cliReady)
            }
            onClick={() => open('save')}
          >
            {data.enabled ? t('tools.managePermissions') : t('tools.connectProjects')}
          </button>
        </div>
        {notice && (
          <p role="status" className="ai-note">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="problem">
            {error}
          </p>
        )}
      </section>
      <fieldset disabled={busy}>
        <section>
          <h2>{t('tools.connectionToolsOnThisPc')}</h2>
          <div className="agent-row">
            <div>
              <strong>OMDC CLI</strong>
              <span className={'agent-state ' + (data.cliReady ? 'installed' : 'changed')}>
                {data.cliReady ? t('tools.installed') : t('tools.checkFiles')}
              </span>
              <p>
                {data.cliReady
                  ? t('tools.usedWhenExternalAiRequestsTasksDirectly')
                  : t('tools.extractTheEntireZipMatchingThisApp')}
              </p>
              {data.enabled && !data.credentialReady && (
                <p className="ai-reason">{t('tools.noAccessKeyGenerateANewOne')}</p>
              )}
            </div>
            <button
              type="button"
              className="outline"
              disabled={!data.cliReady || !data.enabled}
              onClick={() => void run('diagnose', data).catch((e) => setError(explain(e)))}
            >
              {t('tools.checkConnection')}
            </button>
          </div>
          <CodexTool data={data} tool="skill" open={open} />
          <CodexTool data={data} tool="mcp" open={open} />
        </section>
        <section>
          <Usage data={data} />
          <details>
            <summary>{t('tools.advancedExecutableAndAccessKey')}</summary>
            <p>{t('tools.omdcVCliExecutable', { version: data.appVersion })}</p>
            <CopyValue value={data.cliPath} label={t('tools.cliPath')} />
            {data.skillPath && (
              <>
                <p>{t('tools.codexSkillInstallationPath')}</p>
                <CopyValue value={data.skillPath} label={t('tools.installationPath')} />
              </>
            )}
            {data.mcpCommand && (
              <>
                <p>{t('tools.mcpServerRegistrationCommand')}</p>
                <CopyValue value={data.mcpCommand} label={t('tools.registrationCommand')} />
              </>
            )}
            {data.enabled && (
              <button type="button" className="outline" onClick={() => open('rotate')}>
                {t('tools.rotateAccessKey')}
              </button>
            )}
          </details>
          {data.enabled && (
            <button
              type="button"
              className="plain agent-disconnect"
              onClick={() => open('disconnect')}
            >
              {t('tools.disconnectExternalAi')}
            </button>
          )}
        </section>
      </fieldset>
      {dialog && (
        <GrantDialog
          {...dialog}
          busy={pending}
          close={() => setDialog(undefined)}
          save={(scope) => run(dialog.change, dialog.data, scope)}
        />
      )}
    </div>
  );
}
