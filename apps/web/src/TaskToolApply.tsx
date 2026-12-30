import {
  catalogSource,
  diagnoseSkill,
  skillLabels,
  catalogDescription,
  catalogName,
} from './skillCopy.ts';
import { t } from './i18n.ts';
import { useId, useRef, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle, useMediaQuery } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { inboxId, type AiSettingsData, type CatalogItem } from '../../../packages/contracts/ai.ts';
import { automationCandidate } from '../../../packages/contracts/skillAvailability.ts';
import type { Project, Role } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import { projectPath } from './ManagementForms';
import { ToolInputs } from './ToolInputs';
import {
  currentUse,
  planToolUse,
  toolProblem,
  toolSave,
  type ToolPlan,
  type ToolSelection,
} from './toolApply';
import './toolApply.css';

interface Props {
  project: Project;
  data: AiSettingsData;
  item: CatalogItem;
  tool?: string;
  role?: Role;
  close: () => void;
  onSaved: () => void;
}

const uses = {
  get optional() {
    return t('tools.automaticCandidate');
  },
  get required() {
    return t('tools.catalogEntryAlwaysUse');
  },
  get off() {
    return t('tools.catalogEntryDonTUse');
  },
};
type Draft = Omit<ToolSelection, 'role'> & { role: Role | '' };
// Keep cancelled edits only for this project's in-memory settings snapshot. Never retain consent.
const drafts = new WeakMap<AiSettingsData, Map<string, Draft>>();

function Review({
  plan,
  item,
  tool,
  selection,
  automatic,
}: {
  plan: ToolPlan;
  item: CatalogItem;
  tool?: string;
  selection: Draft;
  automatic: boolean;
}) {
  const skill = item.kind === 'skill';
  const stop = selection.use === 'off';
  const describe = (ids: string[]) =>
    skill
      ? t('tools.allowSkill')
      : ids
          .map((id) => (id === item.id ? t('tools.allowServer') : t('tools.allowTool')))
          .join(' · ');
  const external = item.endpoint && !stop;
  const values = Object.entries(selection.values).filter(([, value]) => value.trim());
  return (
    <>
      <dl className="tool-scope">
        {!!plan.globalIds.length && (
          <>
            <dt>{t('tools.allProjects')}</dt>
            <dd>{describe(plan.globalIds)}</dd>
          </>
        )}
        {!!plan.projectIds.length && (
          <>
            <dt>{t('tools.thisProject')}</dt>
            <dd>{describe(plan.projectIds)}</dd>
          </>
        )}
        {plan.valuesChanged && (
          <>
            <dt>{t('tools.sharedQueryValues')}</dt>
            <dd>{t('tools.changeInProject')}</dd>
          </>
        )}
        <dt>
          {plan.employee.name} · {plan.employee.position}
        </dt>
        <dd>
          {skill
            ? selection.use === 'optional' && !plan.inherited
              ? t('tools.assignedCandidate')
              : uses[selection.use]
            : stop
              ? t('tools.disableTool')
              : plan.memberIds.length
                ? describe(plan.memberIds)
                : t('tools.taskToolApplyAllowed')}
        </dd>
      </dl>
      {stop && (
        <p className="ai-note">
          {skill ? t('tools.disableMemberSkill') : t('tools.disableMemberTool')}
        </p>
      )}
      {external && (
        <div className="ai-note">
          <strong>
            {item.endpoint} · {tool}
          </strong>
          <p>{t('tools.eachAssignmentSendsTheValuesBelowTo')}</p>
          {values.length ? (
            values.map(([name, value]) => (
              <p key={name}>
                {name} = <code>{value}</code>
              </p>
            ))
          ) : (
            <p>{t('tools.noQueryValuesToSend')}</p>
          )}
        </div>
      )}
      {!!plan.affected.length && (
        <p className="ai-warn">
          {skill && automatic && t('tools.automaticSkillSelectionIsOnForThis')}
          {skill
            ? t('tools.theseTeamMembersMayAlsoUseThis')
            : t('tools.thisAlsoAffectsQueriesByTheseTeam')}{' '}
          {plan.affected.map((person) => person.name).join(', ')}
        </p>
      )}
      {plan.global && (
        <p className="ai-warn">
          {skill ? t('tools.allowAllProjectsSkill') : t('tools.allowAllProjectsConnection')}
          {plan.localSave && t('tools.globalPermissionIsSavedFirstAndRemains')}
        </p>
      )}
    </>
  );
}

export function TaskToolApply({ project, data, item, tool, role, close, onSaved }: Props) {
  const title = useId();
  const mobile = useMediaQuery('(max-width:520px)');
  const client = useQueryClient();
  const path = projectPath(project) + '/ai';
  const key = JSON.stringify([project.id, item.id, tool, role]);
  const skill = item.kind === 'skill';
  const diagnosis = skill ? diagnoseSkill(item) : undefined;
  const blocked = diagnosis?.status === 'blocked';
  const inbox = item.id === inboxId;
  const schema = item.verified?.tools.find((entry) => entry.name === tool);
  const toolId = item.id + '#' + tool;
  const [base, setBase] = useState(data);
  const automatic =
    !!base.project.autoSkills && (diagnosis?.status === 'ready' || automationCandidate(base, item));
  const [rosterVersion, setRosterVersion] = useState(project.version);
  const [draft, setDraft] = useState<Draft>(
    () =>
      drafts.get(data)?.get(key) ?? {
        role: role ?? '',
        use: blocked
          ? 'off'
          : role && currentUse(data, role, item, tool) === 'required'
            ? 'required'
            : 'optional',
        values: data.project.mcpValues?.[toolId] ?? {},
      },
  );
  const [plan, setPlan] = useState<ToolPlan>();
  const [consent, setConsent] = useState(false);
  const [issue, setIssue] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState(() =>
    drafts.get(data)?.has(key) ? t('tools.unsavedInputRestored') : '',
  );
  const lock = useRef(false);
  const request = useRef<ReturnType<typeof toolSave> | null>(null);
  const inputTitle = useRef<HTMLHeadingElement>(null);
  const latest = base.inventory?.items.find((entry) => entry.id === item.id);
  const changed =
    !latest ||
    latest.kind !== item.kind ||
    latest.name !== item.name ||
    latest.skillNeed !== item.skillNeed ||
    latest.enabled !== item.enabled ||
    latest.projectId !== item.projectId ||
    (skill && diagnoseSkill(latest).status !== diagnosis?.status) ||
    latest.digest !== item.digest ||
    latest.endpoint !== item.endpoint ||
    latest.verified?.tools.find((entry) => entry.name === tool)?.digest !== schema?.digest;
  const mayRevoke = (role: Role) =>
    base.members[role]?.allow.includes(item.id) || base.members[role]?.required.includes(item.id);
  const revokeOnly =
    blocked &&
    (!item.projectId || item.projectId === project.id) &&
    project.members.some((m) => mayRevoke(m.role));
  const problem = changed
    ? t('tools.itemChangedOrDeletedCloseThisDialog')
    : revokeOnly
      ? ''
      : toolProblem(project.id, latest, tool);
  const stale = conflict || data.version > base.version || rosterVersion !== project.version;
  const needsApproval = !!plan?.global || !!plan?.affected.length;
  const stopped = draft.use === 'off';
  const permission = (label: string, allowed: string[] = []) => (
    <p>
      {t('tools.server', { label })}{' '}
      {allowed.includes(item.id) ? t('tools.allow') : t('tools.notAllowed')}{' '}
      {t('tools.taskToolApplyTool')}
      {allowed.includes(toolId) ? t('tools.allow') : t('tools.notAllowed')}
    </p>
  );

  function dismiss() {
    if (lock.current) return;
    const snapshot = data.version === base.version ? data : base;
    const saved = drafts.get(snapshot) ?? new Map<string, Draft>();
    saved.set(key, draft);
    drafts.set(snapshot, saved);
    close();
  }

  function step(next?: ToolPlan) {
    setPlan(next);
    setIssue('');
    setConsent(false);
    request.current = null;
    requestAnimationFrame(() => inputTitle.current?.focus());
  }

  function review() {
    if (!draft.role) return setIssue(t('tools.selectATeamMember'));
    try {
      const proposal = planToolUse(project, base, item, tool, { ...draft, role: draft.role });
      if (!proposal.global && !proposal.localSave)
        return setIssue(t('tools.theseSettingsAlreadyApplyChooseWhatTo'));
      step(proposal);
    } catch (error) {
      setIssue(error instanceof Error ? error.message : t('tools.checkTheSelectedItem'));
    }
  }

  function remember(value: AiSettingsData) {
    setBase(value);
    const queryKey = ['ai', project.id];
    void client.cancelQueries({ queryKey });
    client.setQueryData<AiSettingsData>(queryKey, (latest) =>
      latest && latest.version > value.version ? latest : value,
    );
    void client.invalidateQueries({
      predicate: ({ queryKey: [kind, id] }) => kind === 'ai' && id !== project.id,
    });
  }

  async function refresh() {
    if (lock.current) return;
    lock.current = true;
    setBusy(t('tools.checkingCurrentPermissions'));
    try {
      const latest = await api<AiSettingsData>(path);
      const oldValues = base.project.mcpValues?.[toolId] ?? {};
      const newValues = latest.project.mcpValues?.[toolId] ?? {};
      const edited = JSON.stringify(draft.values) !== JSON.stringify(oldValues);
      if (!edited) setDraft({ ...draft, values: newValues });
      remember(latest);
      setRosterVersion(project.version);
      setConflict(false);
      step();
      setNotice(
        edited && JSON.stringify(oldValues) !== JSON.stringify(newValues)
          ? t('tools.sharedQueryValuesChangedInAnotherWindow')
          : t('tools.loadedTheLatestSettingsRecheckTheSelected'),
      );
    } catch (error) {
      setIssue(explain(error));
    } finally {
      lock.current = false;
      setBusy('');
    }
  }

  async function save() {
    if (lock.current || !plan || (needsApproval && !consent) || project.archived) return;
    lock.current = true;
    setIssue('');
    const action = (request.current ??= toolSave(plan, path, api));
    setBusy(
      plan.global && !action.globalSaved
        ? t('tools.savingGlobalPermissions')
        : t('tools.savingProjectSettings'),
    );
    try {
      const updated = await action.run(({ version, system }) => {
        remember({ ...base, version, system });
        if (plan.localSave) setBusy(t('tools.globalPermissionSavedSavingProjectSettings'));
      });
      if (updated) remember(updated);
      drafts.get(base)?.delete(key);
      onSaved();
    } catch (error) {
      const status = error instanceof Error && 'status' in error ? error.status : undefined;
      const stage =
        !plan.global || action.globalSaved
          ? t('tools.projectAndTeamSettings')
          : t('tools.globalPermissions');
      setConflict(status === 409);
      setIssue(
        (action.globalSaved ? t('tools.globalPermissionSaved') : '') +
          stage +
          (status && status !== 409
            ? t('tools.saveFailedSuffix')
            : t('tools.saveUncertainSuffix')) +
          (error instanceof Error && status === 409 ? error.message : explain(error)),
      );
    } finally {
      lock.current = false;
      setBusy('');
    }
  }

  return (
    <Dialog
      open
      fullWidth
      fullScreen={mobile}
      maxWidth="sm"
      className="tool-apply"
      onClose={dismiss}
      aria-labelledby={title}
    >
      <DialogTitle className="mg-line" id={title}>
        {skill ? t('tools.skill') : t('tools.tool')} {t('tools.apply')}
        <button
          type="button"
          className="icon"
          aria-label={t('tools.close')}
          disabled={!!busy}
          onClick={dismiss}
        >
          <X size={18} />
        </button>
      </DialogTitle>
      <DialogContent>
        <form
          id={title + '-form'}
          className="mg-form ai-settings"
          autoComplete="off"
          aria-busy={!!busy}
          onChange={() => {
            if (!plan) setIssue('');
          }}
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || stale || problem || project.archived) return;
            if (plan) void save();
            else review();
          }}
        >
          <fieldset disabled={!!busy || !!problem || project.archived}>
            <h3 tabIndex={-1} ref={inputTitle}>
              {plan ? t('tools.reviewScopeAndImpact') : t('tools.chooseTeamMember')}
            </h3>
            <div className="tool-target">
              <small>{t('tools.taskToolApplyThisProject', { project: project.name })}</small>
              <strong>
                {catalogName(item)}
                {tool && ' · ' + tool}
              </strong>
              {item.endpoint ? (
                <small>
                  {item.endpoint}
                  {item.verified && !problem && t('tools.connectionVerified')}
                </small>
              ) : (
                <details>
                  <summary>{t('tools.checkSource')}</summary>
                  {catalogSource(item)}
                </details>
              )}
              {(schema?.description || (skill && catalogDescription(item))) && (
                <p>{schema?.description || catalogDescription(item)}</p>
              )}
              {diagnosis && diagnosis.status !== 'ready' && !problem && (
                <p className="ai-warn">
                  <strong>{skillLabels[diagnosis.status]}</strong> · {diagnosis.reason}{' '}
                  {diagnosis.action}
                  {blocked
                    ? t('tools.existingAssignmentsCanBeRemoved')
                    : automatic
                      ? t('tools.extendedAutomaticSelectionMayAlsoUseThis')
                      : t('tools.excludedFromProjectAutomaticSelectionOnlyDirect')}
                </p>
              )}
            </div>
            {notice && (
              <p className="ai-note" role="status">
                {notice}
              </p>
            )}
            {!plan ? (
              <>
                <label>
                  {t('tools.assignee')}
                  <select
                    required
                    value={draft.role}
                    onChange={(e) => {
                      const selected = e.target.value as Role;
                      setDraft({
                        ...draft,
                        role: selected,
                        use: blocked
                          ? 'off'
                          : currentUse(base, selected, item, tool) === 'required'
                            ? 'required'
                            : 'optional',
                      });
                    }}
                  >
                    <option value="" disabled>
                      {t('tools.taskToolApplySelectATeamMember')}
                    </option>
                    {project.members.map((m) => (
                      <option
                        key={m.id}
                        value={m.role}
                        disabled={
                          (inbox && m.role === 'lead') || (revokeOnly && !mayRevoke(m.role))
                        }
                      >
                        {m.name} · {m.position}
                        {!m.active && t('tools.aiSettingsInactive')}
                        {inbox && m.role === 'lead' && t('tools.noHandoffInbox')}
                      </option>
                    ))}
                  </select>
                </label>
                {!skill && !problem && (
                  <div className="mg-text">
                    {permission(t('tools.allProjects'), base.system.allow)}
                    {permission(t('tools.thisProject'), base.project.allow)}
                    {draft.role && permission(t('tools.assignee'), base.members[draft.role]?.allow)}
                  </div>
                )}
                <label>
                  {t('tools.usage')}
                  <select
                    value={draft.use}
                    onChange={(e) => setDraft({ ...draft, use: e.target.value as Draft['use'] })}
                  >
                    {!blocked && (
                      <option value="optional">
                        {skill
                          ? automatic
                            ? t('tools.useAsNeededRecommended')
                            : t('tools.assignedCandidate')
                          : t('tools.useOnAssignment')}
                      </option>
                    )}
                    {skill && !blocked && (
                      <option value="required">{t('tools.catalogEntryAlwaysUse')}</option>
                    )}
                    <option value="off">{t('tools.catalogEntryDonTUse')}</option>
                  </select>
                </label>
                {skill ? (
                  <p className="mg-text">
                    {blocked
                      ? t('tools.removeTheExistingAssignment')
                      : stopped
                        ? t('tools.excludeFromAutomaticSelectionAndRequiredSkills')
                        : draft.use === 'required'
                          ? t('tools.shareTheInstructionsOnEveryAssignmentIf')
                          : t('tools.selectUpToTwoAllowedSkillsBased')}
                    {!stopped && t('tools.selectedInstructionsGoToCodexReviewThe')}
                  </p>
                ) : (
                  !stopped &&
                  (inbox ? (
                    <p className="mg-text">{t('tools.readOnlyTheHandoffForThisTask')}</p>
                  ) : (
                    schema && (
                      <>
                        <p className="mg-text">
                          {schema.fields.length
                            ? t('tools.teamMembersUsingThisToolInThe')
                            : t('tools.onEachAssignmentTheToolQueriesThe')}
                        </p>
                        {!!schema.fields.length && (
                          <ToolInputs
                            tool={schema}
                            values={draft.values}
                            update={(values) => setDraft({ ...draft, values })}
                          />
                        )}
                      </>
                    )
                  ))
                )}
              </>
            ) : (
              <>
                <Review
                  plan={plan}
                  item={item}
                  tool={tool}
                  selection={draft}
                  automatic={automatic}
                />
                {needsApproval && (
                  <label className="ai-check">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    {plan.global
                      ? t('tools.iUnderstandTheImpactOnOtherProjects')
                      : t('tools.iReviewedChangesAffectingOtherTeamMembers')}
                  </label>
                )}
              </>
            )}
          </fieldset>
        </form>
      </DialogContent>
      {(busy || issue || stale || problem || project.archived) && (
        <div className={busy ? 'tool-progress' : 'problem'} role={busy ? 'status' : 'alert'}>
          {busy ||
            problem ||
            (project.archived && t('tools.archivedProjectsCannotBeChanged')) ||
            issue ||
            t('tools.settingsChangedInAnotherWindow')}
          {(stale || (issue && request.current)) && !busy && !problem && !project.archived && (
            <button type="button" className="link" onClick={() => void refresh()}>
              {t('tools.checkLatestSettings')}
            </button>
          )}
        </div>
      )}
      <DialogActions className="mg-footer">
        <button type="button" className="outline" disabled={!!busy} onClick={dismiss}>
          {t('tools.cancel')}
        </button>
        {plan && (
          <button type="button" className="plain" disabled={!!busy} onClick={() => step()}>
            {t('tools.previous')}
          </button>
        )}
        <button
          type="submit"
          form={title + '-form'}
          className="primary"
          disabled={!!busy || !!problem || stale || project.archived || (needsApproval && !consent)}
        >
          {plan
            ? issue
              ? t('tools.retry')
              : stopped
                ? t('tools.saveAndDisable')
                : t('tools.allowAndSave')
            : t('tools.reviewScope')}
        </button>
      </DialogActions>
    </Dialog>
  );
}
