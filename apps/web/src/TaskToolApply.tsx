import { useId, useRef, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle, useMediaQuery } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import {
  catalogSource,
  inboxId,
  type AiSettingsData,
  type CatalogItem,
} from '../../../packages/contracts/ai.ts';
import {
  automationCandidate,
  diagnoseSkill,
  skillLabels,
} from '../../../packages/contracts/skillAvailability.ts';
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

const uses = { optional: '자동 선택 후보', required: '항상 사용', off: '사용 안 함' };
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
    skill ? '스킬 허용' : ids.map((id) => (id === item.id ? '서버 허용' : '도구 허용')).join(' · ');
  const external = item.endpoint && !stop;
  const values = Object.entries(selection.values).filter(([, value]) => value.trim());
  return (
    <>
      <dl className="tool-scope">
        {!!plan.globalIds.length && (
          <>
            <dt>모든 프로젝트</dt>
            <dd>{describe(plan.globalIds)}</dd>
          </>
        )}
        {!!plan.projectIds.length && (
          <>
            <dt>이 프로젝트</dt>
            <dd>{describe(plan.projectIds)}</dd>
          </>
        )}
        {plan.valuesChanged && (
          <>
            <dt>공통 조회값</dt>
            <dd>이 프로젝트에서 변경</dd>
          </>
        )}
        <dt>
          {plan.employee.name} · {plan.employee.position}
        </dt>
        <dd>
          {skill
            ? selection.use === 'optional' && !plan.inherited
              ? '직원 지정 후보'
              : uses[selection.use]
            : stop
              ? '도구 사용 중지'
              : plan.memberIds.length
                ? describe(plan.memberIds)
                : '허용됨'}
        </dd>
      </dl>
      {stop && (
        <p className="ai-note">
          이 직원의 {skill ? '스킬 사용' : '도구 조회'}만 중지합니다. 다른 직원과 상위 허용 범위는
          유지합니다.
        </p>
      )}
      {external && (
        <div className="ai-note">
          <strong>
            {item.endpoint} · {tool}
          </strong>
          <p>
            직원이 업무를 맡을 때마다 아래 값으로 서버에 조회하고 결과를 Codex로 보냅니다. 지금은
            조회하지 않습니다.
          </p>
          {values.length ? (
            values.map(([name, value]) => (
              <p key={name}>
                {name} = <code>{value}</code>
              </p>
            ))
          ) : (
            <p>전송할 조회값 없음</p>
          )}
        </div>
      )}
      {!!plan.affected.length && (
        <p className="ai-warn">
          {skill && automatic && '이 프로젝트의 스킬 자동 선택이 켜져 있습니다. '}
          {skill
            ? '다음 직원도 이 스킬을 사용할 수 있습니다.'
            : '같은 도구를 지정한 다음 직원의 조회에도 영향을 줍니다.'}{' '}
          {plan.affected.map((person) => person.name).join(', ')}
        </p>
      )}
      {plan.global && (
        <p className="ai-warn">
          모든 프로젝트에서 이 {skill ? '스킬' : '연결'}을 허용할 수 있게 됩니다. 이미 지정한 다른
          프로젝트에서는 사용이 재개될 수 있습니다.
          {plan.localSave &&
            ' 전역 권한을 먼저 저장하므로 다음 단계가 실패해도 전역 허용은 유지됩니다.'}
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
    drafts.get(data)?.has(key) ? '저장하지 않은 입력을 불러왔습니다.' : '',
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
    ? '항목이 변경되었거나 삭제되었습니다. 닫고 목록에서 다시 선택하세요.'
    : revokeOnly
      ? ''
      : toolProblem(project.id, latest, tool);
  const stale = conflict || data.version > base.version || rosterVersion !== project.version;
  const needsApproval = !!plan?.global || !!plan?.affected.length;
  const stopped = draft.use === 'off';
  const permission = (label: string, allowed: string[] = []) => (
    <p>
      {label} · 서버 {allowed.includes(item.id) ? '허용' : '미허용'} · 도구{' '}
      {allowed.includes(toolId) ? '허용' : '미허용'}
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
    if (!draft.role) return setIssue('적용할 직원을 선택하세요.');
    try {
      const proposal = planToolUse(project, base, item, tool, { ...draft, role: draft.role });
      if (!proposal.global && !proposal.localSave)
        return setIssue('이미 이 설정이 적용되어 있습니다. 바꿀 항목을 선택하거나 창을 닫으세요.');
      step(proposal);
    } catch (error) {
      setIssue(error instanceof Error ? error.message : '선택한 항목을 확인하세요.');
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
    setBusy('최신 권한 확인 중…');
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
          ? '다른 창에서 공통 조회값을 변경했습니다. 아래 초안을 저장하면 새 값을 덮어씁니다.'
          : '최신 설정을 불러왔습니다. 적용할 직원과 허용 범위를 다시 확인하세요.',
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
    setBusy(plan.global && !action.globalSaved ? '전역 권한 저장 중…' : '프로젝트 설정 저장 중…');
    try {
      const updated = await action.run(({ version, system }) => {
        remember({ ...base, version, system });
        if (plan.localSave) setBusy('전역 허용 완료 · 프로젝트 설정 저장 중…');
      });
      if (updated) remember(updated);
      drafts.get(base)?.delete(key);
      onSaved();
    } catch (error) {
      const status = error instanceof Error && 'status' in error ? error.status : undefined;
      const stage = !plan.global || action.globalSaved ? '프로젝트와 직원 설정' : '전역 권한';
      setConflict(status === 409);
      setIssue(
        (action.globalSaved ? '전역 허용은 저장됐습니다. ' : '') +
          stage +
          (status && status !== 409
            ? '을 저장하지 못했습니다. '
            : '의 저장 여부를 확인하지 못했습니다. ') +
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
        {skill ? '스킬' : '도구'} 적용
        <button
          type="button"
          className="icon"
          aria-label="닫기"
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
              {plan ? '허용 범위와 영향 확인' : '적용할 직원 선택'}
            </h3>
            <div className="tool-target">
              <small>{project.name} · 이 프로젝트</small>
              <strong>
                {item.name}
                {tool && ' · ' + tool}
              </strong>
              {item.endpoint ? (
                <small>
                  {item.endpoint}
                  {item.verified && !problem && ' · 연결 확인됨'}
                </small>
              ) : (
                <details>
                  <summary>출처 확인</summary>
                  {catalogSource(item)}
                </details>
              )}
              {(schema?.description || (skill && item.description)) && (
                <p>{schema?.description || item.description}</p>
              )}
              {diagnosis && diagnosis.status !== 'ready' && !problem && (
                <p className="ai-warn">
                  <strong>{skillLabels[diagnosis.status]}</strong> · {diagnosis.reason}{' '}
                  {diagnosis.action}
                  {blocked
                    ? ' 기존 직원 지정을 해제할 수 있습니다.'
                    : automatic
                      ? ' 확장 자동 선택으로도 업무에 따라 활용할 수 있습니다.'
                      : ' 프로젝트 자동 선택에서 제외됩니다. 직원에게 직접 지정한 경우에만 후보가 됩니다.'}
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
                  담당 직원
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
                      직원을 선택하세요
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
                        {!m.active && ' (비활성)'}
                        {inbox && m.role === 'lead' && ' (인계함 미지원)'}
                      </option>
                    ))}
                  </select>
                </label>
                {!skill && !problem && (
                  <div className="mg-text">
                    {permission('모든 프로젝트', base.system.allow)}
                    {permission('이 프로젝트', base.project.allow)}
                    {draft.role && permission('담당 직원', base.members[draft.role]?.allow)}
                  </div>
                )}
                <label>
                  사용 방법
                  <select
                    value={draft.use}
                    onChange={(e) => setDraft({ ...draft, use: e.target.value as Draft['use'] })}
                  >
                    {!blocked && (
                      <option value="optional">
                        {skill
                          ? automatic
                            ? '업무에 따라 선택 (추천)'
                            : '직원 지정 후보'
                          : '업무에 배정될 때 사용'}
                      </option>
                    )}
                    {skill && !blocked && <option value="required">항상 사용</option>}
                    <option value="off">사용 안 함</option>
                  </select>
                </label>
                {skill ? (
                  <p className="mg-text">
                    {blocked
                      ? '기존 직원 지정을 해제합니다.'
                      : stopped
                        ? '이 직원의 자동 선택과 필수 지정에서 제외합니다.'
                        : draft.use === 'required'
                          ? '배정될 때마다 본문을 전달합니다. 사용할 수 없으면 업무 시작이 차단됩니다.'
                          : '허용된 후보 중 업무와 직무에 맞는 스킬을 최대 2개 선택합니다. 프로젝트의 자동 선택 설정은 바꾸지 않습니다.'}
                    {!stopped &&
                      ' 선택된 본문은 Codex에 전달되며 지침 준수 여부는 결과에서 확인하세요.'}
                  </p>
                ) : (
                  !stopped &&
                  (inbox ? (
                    <p className="mg-text">
                      이 작업의 인계문만 읽습니다. 외부 서버에는 연결하지 않습니다.
                    </p>
                  ) : (
                    schema && (
                      <>
                        <p className="mg-text">
                          {schema.fields.length
                            ? '이 프로젝트에서 같은 도구를 쓰는 직원은 조회값을 공유합니다.'
                            : '직원이 배정될 때마다 별도 입력값 없이 서버를 조회하고 결과를 Codex에 보냅니다.'}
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
                      ? '다른 프로젝트에 미칠 영향을 확인하고 전역 허용에 동의합니다.'
                      : '다른 직원에게도 적용되는 변경을 확인했습니다.'}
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
            (project.archived && '보관된 프로젝트는 변경할 수 없습니다.') ||
            issue ||
            '다른 창에서 설정이 변경되었습니다.'}
          {(stale || (issue && request.current)) && !busy && !problem && !project.archived && (
            <button type="button" className="link" onClick={() => void refresh()}>
              최신 설정 확인
            </button>
          )}
        </div>
      )}
      <DialogActions className="mg-footer">
        <button type="button" className="outline" disabled={!!busy} onClick={dismiss}>
          취소
        </button>
        {plan && (
          <button type="button" className="plain" disabled={!!busy} onClick={() => step()}>
            이전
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
              ? '다시 시도'
              : stopped
                ? '사용 중지 저장'
                : '허용 후 저장'
            : '적용 범위 확인'}
        </button>
      </DialogActions>
    </Dialog>
  );
}
