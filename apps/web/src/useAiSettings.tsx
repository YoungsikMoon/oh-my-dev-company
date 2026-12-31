import { t } from './i18n.ts';
import { productName } from '../../../packages/contracts/product.ts';
import { useRef, useState } from 'react';
import { Save, FileText } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AiGlobalSettings,
  AiSettingsData,
  ToolChange,
} from '../../../packages/contracts/ai.ts';
import { newManualGrants } from './skillOffer';
import { api, explain, type Pending } from './api';
type AccountAction = 'login' | 'logout';
type Action = 'discover' | 'connect' | 'save' | AccountAction;
const running = {
  get discover() {
    return t('tools.scanningToolsAndCheckingSkillAvailability');
  },
  get connect() {
    return t('tools.checkingCodexConnection');
  },
  get login() {
    return t('tools.useAiSettingsFinishSigningInToChatgptInYour');
  },
  get logout() {
    return t('tools.signingOutOfOmdc');
  },
  get save() {
    return t('tools.saving');
  },
};

function discoveryNotice(result: AiGlobalSettings, global: boolean) {
  if (!global) return t('tools.scannedProjectInstructionsAndToolsAndChecked');
  const allowed = new Set(result.system.allow);
  const changes = result.inventory?.changes ?? [];
  const retained = changes.filter(
    (entry) => entry.status === 'retained' && entry.afterId && allowed.has(entry.afterId),
  ).length;
  const pending = changes.filter(
    (entry) => entry.status !== 'retained' && allowed.has(entry.before.id),
  ).length;
  return [
    t('tools.pcScanAndSkillChecksComplete'),
    retained && t('tools.skillsStillAllowed', { count: retained }),
    pending && t('tools.needReview', { count: pending }),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function useAiSettings<T extends AiGlobalSettings>(
  path: string,
  projectId: string | null,
  active: boolean,
  locked: boolean,
  saveBody: (value: T) => Record<string, unknown>,
  drafts?: Map<string, T>,
) {
  const global = projectId === null;
  const queryKey = ['ai', projectId];
  const client = useQueryClient();
  const query = useQuery({
    queryKey,
    enabled: active,
    queryFn: ({ signal }) => api<T>(path, { signal }),
    staleTime: 0,
  });
  const [draft, update] = useState<T | null>(() =>
    projectId ? (drafts?.get(projectId) ?? null) : null,
  );
  function setDraft(next: T | null) {
    if (projectId && drafts) {
      if (next) drafts.set(projectId, next);
      else drafts.delete(projectId);
    }
    update(next);
  }
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const previous = useRef<Pending | null>(null);
  const submitting = useRef(false);
  const data = draft ?? query.data;
  const loading = query.error ? (
    <div className="problem" role="alert">
      {explain(query.error)}
      <button type="button" className="link" onClick={() => void query.refetch()}>
        {t('tools.retry')}
      </button>
    </div>
  ) : (
    <p role="status" className="wait">
      {t('tools.loadingSavedAiSettings')}
    </p>
  );
  const busy = !!pending || query.isFetching;
  const stale = !!data && data.version !== query.data?.version;
  const dirty = !!draft;
  function edit(next: T) {
    setDraft(next);
    setError('');
    setNotice('');
  }
  async function run(action: Action, tool?: ToolChange, signal?: AbortSignal) {
    const identity = action === 'login' || action === 'logout';
    if (identity && (!global || !signal || signal.aborted)) return false;
    if (tool && (!global || dirty || action !== 'save')) return false;
    if (submitting.current || busy || !data || stale || locked || (dirty && action !== 'save'))
      return false;
    const target =
      tool && 'verify' in tool ? path + '/mcp' : action === 'save' ? path : path + '/' + action;
    const body: Record<string, unknown> = tool
      ? { version: data.version, ...tool }
      : action === 'save'
        ? saveBody(data)
        : { version: data.version };
    if (!tool && action === 'save' && query.data) {
      const selection = (value: AiGlobalSettings) =>
        global ? value.system.allow : (value as AiSettingsData).project.allow;
      const manual = newManualGrants(data, selection(query.data), selection(data));
      if (manual.length) body.manual = manual;
    }
    const prior = previous.current;
    const key =
      prior?.path === target && JSON.stringify(prior.body) === JSON.stringify(body)
        ? prior.key
        : crypto.randomUUID();
    previous.current = { key, path: target, body };
    submitting.current = true;
    setPending(action);
    setError('');
    setNotice('');
    try {
      const result = await api<T>(target, {
        body,
        key,
        signal,
        timeoutMs: action === 'login' ? 345000 : 45000,
      });
      previous.current = null;
      await client.cancelQueries({ queryKey });
      client.setQueryData<T>(queryKey, (latest) =>
        latest && latest.version > result.version ? latest : result,
      );
      if (global)
        void client.invalidateQueries({
          predicate: ({ queryKey: [kind, id] }) => kind === 'ai' && id != null,
        });
      // A user may have left the project and started a newer draft during the request.
      if (!projectId || !drafts || drafts.get(projectId) === draft) setDraft(null);
      setNotice(
        tool
          ? 'verify' in tool
            ? result.inventory?.items.find((item) => item.id === tool.verify)?.tools?.length
              ? t('tools.serverVerifiedSelectTheServerAndTools')
              : t('tools.connectedButNoSupportedReadOnlyTools')
            : 'remove' in tool
              ? t('tools.removedFromTheAppOriginalFilesAre')
              : tool.add.kind === 'skill'
                ? t('tools.skillAddedCheckAvailabilityAndRequiredTools')
                : tool.add.kind === 'mcp'
                  ? t('tools.serverRegisteredForHttpVerifyTheAddress')
                  : t('tools.pluginAddedReviewIndividualFeaturesUnderSkills')
          : action === 'save'
            ? global
              ? t('tools.globalSettingsSaved')
              : t('tools.projectAiSettingsSaved')
            : action === 'discover'
              ? discoveryNotice(result, global)
              : action === 'logout'
                ? t('tools.signedOutOfThisApp')
                : result.connection?.ready
                  ? t('tools.codexConnectionVerified')
                  : t('tools.reviewTheConnectionCheckResults'),
      );
      return true;
    } catch (err) {
      if (identity) {
        void client.invalidateQueries({ queryKey: ['ai'] });
        previous.current = null;
      }
      setError(signal?.aborted ? t('tools.signInRequestCanceled') : explain(err));
      return false;
    } finally {
      submitting.current = false;
      setPending(null);
    }
  }
  async function reload() {
    if (dirty && !window.confirm(t('tools.discardUnsavedChangesAndLoadTheLatest'))) return;
    const result = await query.refetch();
    if (result.error) return setError(explain(result.error));
    previous.current = null;
    setDraft(null);
    setError('');
    setNotice(t('tools.savedSettingsReloaded'));
  }
  function footer(beforeSave?: () => string, hint?: string) {
    if (!data) return null;
    return (
      <div className="ai-footer">
        {(stale || error || query.error) && (
          <div className="problem" role="alert">
            {stale
              ? t('tools.settingsChangedWhileEditingCopyWhatYou')
              : error || explain(query.error)}
            <button className="link" type="button" disabled={busy} onClick={() => void reload()}>
              {t('tools.loadLatestSettings')}
            </button>
          </div>
        )}
        <div className="mg-line">
          <span role="status">
            {pending
              ? running[pending]
              : notice ||
                (dirty
                  ? t('tools.youHaveUnsavedChanges')
                  : global
                    ? (hint ?? t('tools.appliesToAllProjects'))
                    : t('tools.appliesToThisProjectAndItsTeam'))}
          </span>
          {dirty || busy ? (
            <div className="ai-row">
              {dirty && (
                <button
                  className="plain"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setDraft(null);
                    setError('');
                    setNotice(t('tools.changesDiscarded'));
                  }}
                >
                  {t('tools.revert')}
                </button>
              )}
              <button
                type="button"
                className="primary"
                disabled={busy || stale || locked || !dirty}
                onClick={() => {
                  const fault = beforeSave?.();
                  if (fault) setError(fault);
                  else void run('save');
                }}
              >
                <Save size={15} />{' '}
                {global ? t('tools.saveGlobalSettings') : t('tools.saveProjectAiSettings')}
              </button>
            </div>
          ) : (
            notice && (
              <button type="button" className="link" onClick={() => setNotice('')}>
                {t('tools.close')}
              </button>
            )
          )}
        </div>
      </div>
    );
  }
  return {
    data,
    loading,
    busy,
    pending,
    dirty,
    stale,
    edit,
    run,
    account: (action: AccountAction, signal: AbortSignal) => run(action, undefined, signal),
    reload,
    footer,
    feedback: !!(notice || error || query.error),
    error,
    clearError: () => setError(''),
  };
}

export function WorkRules({
  global = false,
  value,
  change,
}: {
  global?: boolean;
  value: string;
  change: (value: string) => void;
}) {
  const noteId = global ? 'global-rules-note' : 'project-rules-note';
  return (
    <section>
      <h2>
        <FileText size={17} />{' '}
        {global ? t('tools.sharedInstructions') : t('tools.projectInstructions')}
      </h2>
      <p id={noteId} className="mg-text">
        {global ? t('tools.sharedWithTheAiTeamForEvery') : t('tools.sentToThisProjectSAiTeam')}
        {t('tools.savedOnlyInAgentsMdStaysUnchanged', { product: productName })}
      </p>
      <label>
        {global ? t('tools.sharedRulesAndReportFormat') : t('tools.projectSpecificRules')}
        <textarea
          aria-describedby={noteId}
          placeholder={
            global
              ? t('tools.eGStartWithTheConclusionAnd')
              : t('tools.eGFollowExistingCodeConventionsAnd')
          }
          rows={global ? 10 : 3}
          maxLength={2000}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
        <small>{t('tools.label2000Characters', { count: value.length })}</small>
      </label>
    </section>
  );
}
