import { counter, t as tr } from './i18n.ts';
import { useId, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@mui/material';
import { Check, Copy, X, ArrowLeft } from 'lucide-react';
import { workflows } from './channelPresets.ts';
import type { ExternalPostInput, PolicyInput, Project } from '../../../packages/contracts/index.ts';
import { defaultMode, type Execution } from './execution';
import { useAiChoice } from './AiChoice';
import { useTaskFrames } from './TaskFrames';
import { WorkflowSelect, ModeSelect } from './WorkOptions';
import { startForm, taskTargets, type TaskForm } from './newTaskForm';
import { channelLabel, boardPath } from './domainView';
import { TaskDiscussion } from './TaskDiscussion';
import { ExternalPost } from './ExternalPost';
import { promptText, resumeDiscussion, type TaskEditor } from './taskPlanning';
import type { GoalInput } from '../../../packages/contracts/goal.ts';
import { draftGoal } from './goalView';
import { GoalFields, GoalConsent, useGoalConsent } from './GoalFields';
import { useOwnerDraft, DraftNotice } from './DraftRecovery';
import { taskScope } from './ownerDraft';
import './newTask.css';

type Props = {
  form: TaskEditor;
  projects: Project[];
  edit: (next: TaskEditor) => void;
  blocked: boolean;
  busy: boolean;
  record?: (body: ExternalPostInput) => void;
  close: () => void;
} & (
  | { practice: true; execution: 'demo'; submit?: never; connect?: never }
  | {
      practice?: false;
      execution: Execution;
      connect: () => void;
      submit: (
        body: Omit<TaskForm, 'omitted'> & Pick<PolicyInput, 'live'> & { goal?: GoalInput },
        key?: string,
      ) => void;
    }
);

export function NewTask(props: Props) {
  const { form, busy, close } = props;
  const reviewing = !form.discussion || !!form.discussion.view;
  const d = form.discussion;
  const project = props.projects.find((p) => p.id === form.projectId);
  const recovery = useOwnerDraft(
    form.projectId,
    !props.practice && project && !project.archived && d?.recovery && d.view !== 'draft'
      ? taskScope(project.boards, d.domainId, d.recovery.boardId)
      : undefined,
    reviewing ? form.instruction : (d?.input ?? ''),
    (text) =>
      props.edit(
        reviewing
          ? { ...form, instruction: text }
          : { ...form, discussion: { ...d!, input: text } },
      ),
  );
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const locked = busy || uploading || recovery.preparing;
  if (recording && props.record)
    return (
      <ExternalPost
        projects={props.projects}
        form={form}
        record={props.record}
        blocked={props.blocked}
        busy={busy}
        back={() => setRecording(false)}
      />
    );
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby="new-title"
      className="task-dialog"
      onClose={() => {
        if (!locked) close();
      }}
    >
      <DialogTitle id="new-title" aria-live="polite">
        {props.practice && tr('tasks.practice')}
        {reviewing ? tr('tasks.reviewTask') : tr('desk.newTask')}
        <button
          type="button"
          className="icon"
          aria-label={tr('chat.close')}
          disabled={locked}
          onClick={close}
        >
          <X size={19} />
        </button>
      </DialogTitle>
      <DialogContent key={reviewing ? 'review' : 'chat'}>
        {reviewing ? (
          <TaskReview {...props} recovery={recovery} uploading={setUploading} />
        ) : (
          <TaskDiscussion
            {...props}
            recovery={recovery}
            openRecord={
              !props.practice && props.record && !locked ? () => setRecording(true) : undefined
            }
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
function TaskReview({
  form,
  execution,
  projects,
  edit,
  submit,
  practice,
  close,
  blocked,
  busy,
  uploading,
  recovery,
}: Props & { uploading: (state: boolean) => void; recovery: ReturnType<typeof useOwnerDraft> }) {
  const targets = taskTargets(projects);
  const { project, boards = [] } = targets.find((t) => t.project.id === form.projectId) ?? {};
  const board = boards.find((b) => b.id === form.boardId);
  const { omitted, discussion, ...body } = form;
  const fromAI = discussion?.view === 'draft';
  const [copied, setCopied] = useState('');
  const [transfer, showTransfer] = useState(false);
  const [track, setTrack] = useState(false);
  const criteriaPanel = useRef<HTMLDetailsElement>(null);
  const criteriaId = useId();
  const [objective, setObjective] = useState<string>();
  const [budget, setBudget] = useState(2);
  const choice = useAiChoice(
    execution,
    board ? project : undefined,
    form.mode,
    form.title,
    form.instruction,
    { omitted, change: (next) => edit({ ...form, omitted: next }) },
    board?.id,
    [form.criteria, form.restrictions, track ? objective : undefined].join('\n'),
  );
  const values = { objective: objective ?? form.title, criteria: form.criteria, budget };
  const consent = useGoalConsent(
    track && choice.live?.auto ? JSON.stringify([body, values, choice.live]) : undefined,
    choice.autonomy?.repair,
  );
  const goal = track
    ? draftGoal(values.objective, values.criteria, budget, consent.checked)
    : undefined;
  const request = goal?.input ? { ...body, goal: goal.input } : body;
  const frames = useTaskFrames(
    form.projectId,
    form.boardId,
    board ? choice.mediaVersion : undefined,
    JSON.stringify([request, project?.version, choice.live, blocked]),
  );
  const valid =
    !!board &&
    !recovery.locked &&
    !blocked &&
    !choice.invalid &&
    (!track || !!goal?.input) &&
    !frames.invalid &&
    !!form.title.trim() &&
    !!form.instruction.trim();
  const locked = busy || frames.uploading || recovery.preparing;
  function target(projectId: string, boardId?: string) {
    const next = startForm(projects, projectId, boardId);
    edit({
      ...form,
      projectId: next.projectId,
      boardId: next.boardId,
      workflow: next.workflow,
      mode: next.mode,
      ...(discussion &&
        !fromAI && {
          discussion: {
            ...discussion,
            boardId: next.boardId,
            domainId: undefined,
            ...(discussion.recovery && { recovery: { boardId: next.boardId } }),
          },
        }),
    });
  }
  async function confirm() {
    if (!valid || locked) return;
    if (practice) return close();
    uploading(true);
    try {
      const key = crypto.randomUUID();
      if (await recovery.prepare(key))
        await frames.send(choice.live, (live) =>
          submit(live ? { ...request, live } : request, key),
        );
    } finally {
      uploading(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(promptText(form));
      setCopied('ok');
    } catch {
      setCopied('failed');
    }
  }
  const summary = practice
    ? tr('tasks.practiceNoTaskOrExternalTransfer')
    : execution === 'demo'
      ? tr('tasks.simulationNoExternalTransfer')
      : form.mode === 'development'
        ? choice.live?.applyLocal
          ? tr('tasks.applyAfterReview')
          : tr('tasks.buildAndTestIsolatedCopyOnly')
        : tr('tasks.analyzeAndPlanReadOnly');
  return (
    <div className="new-task plan-review" inert={locked}>
      <div className="plan-bar">
        <strong>{boardPath(project, board?.id) || tr('tasks.selectADestination')}</strong>
        <button type="button" className="plan-small" onClick={copy} aria-live="polite">
          {copied === 'ok' ? <Check size={14} /> : <Copy size={14} />}
          {tr(copied === 'ok' ? 'tasks.copied2' : copied ? 'tasks.copyFailed' : 'tasks.copyPrompt')}
        </button>
      </div>
      <label>
        {tr('tasks.title')}
        <input
          value={form.title}
          autoFocus={!fromAI}
          placeholder={tr('tasks.whatsTheTask')}
          required
          maxLength={90}
          onChange={(e) => {
            setCopied('');
            edit({ ...form, title: e.target.value });
          }}
        />
      </label>
      <label>
        {tr('tasks.instructions')}
        <textarea
          rows={fromAI && form.instruction.length > 200 ? 7 : 4}
          value={form.instruction}
          required
          maxLength={3000}
          placeholder={tr('tasks.describeYourGoalAndExpectedOutcome')}
          onBlur={recovery.flush}
          onChange={(e) => {
            setCopied('');
            recovery.edit(e.target.value);
            edit({ ...form, instruction: e.target.value });
          }}
        />
      </label>
      <DraftNotice draft={recovery} disabled={locked} />
      {!practice && (
        <label className="goal-toggle">
          <input
            type="checkbox"
            checked={track}
            aria-controls={criteriaId}
            onChange={(e) => {
              setTrack(e.target.checked);
              if (e.target.checked && criteriaPanel.current) criteriaPanel.current.open = true;
            }}
          />
          {tr('tasks.trackGoalFromTheFirstRun')}
        </label>
      )}
      <details className="plan-section" ref={criteriaPanel} id={criteriaId}>
        <summary>
          {track ? tr('tasks.goalBudget', { count: budget }) : tr('tasks.criteriaAndConstraints')}
          {consent.checked && tr('tasks.automaticRevisionsEnabled')}
          {!!form.restrictions.trim() && (
            <span className="plan-constraint">
              {tr('tasks.constraints')} {form.restrictions.trim()}
            </span>
          )}
        </summary>
        {track ? (
          <>
            <GoalFields
              value={values}
              issue={goal?.issue ?? ''}
              maxCriteria={1000}
              change={(patch) => {
                if (patch.objective !== undefined) setObjective(patch.objective);
                if (patch.budget !== undefined) setBudget(patch.budget);
                if (patch.criteria !== undefined) {
                  setCopied('');
                  edit({ ...form, criteria: patch.criteria });
                }
              }}
            />
            <p className="goal-help">
              {tr('tasks.followUpsAndAutomaticRevisionsShareThisLimit')}{' '}
              {execution === 'demo'
                ? tr('tasks.simulationsSkipRealVerificationAndAutomaticRevisions')
                : tr('tasks.goalsAndCriteriaGoToIndependentQaAnd')}
            </p>
            {choice.live?.auto && choice.autonomy?.repair !== false && (
              <GoalConsent {...consent} repairs={budget} turns={choice.live.turns} />
            )}
          </>
        ) : (
          <label>
            {tr('chat.acceptanceCriteria')}
            <textarea
              rows={3}
              maxLength={1000}
              value={form.criteria}
              onChange={(e) => {
                setCopied('');
                edit({ ...form, criteria: e.target.value });
              }}
            />
          </label>
        )}
        <label>
          {tr('workflow.constraints')}
          <textarea
            rows={2}
            maxLength={1000}
            value={form.restrictions}
            onChange={(e) => {
              setCopied('');
              edit({ ...form, restrictions: e.target.value });
            }}
          />
        </label>
        {!practice && form.mode === 'development' && choice.live?.auto && (
          <label className="goal-toggle">
            <input
              type="checkbox"
              checked={/(?:^|\s)\[qa-first\](?=\s|$)/i.test(form.restrictions)}
              disabled={
                !form.restrictions.includes('[qa-first]') &&
                (form.restrictions.length > 989 || choice.live.turns < 4)
              }
              onChange={(e) => {
                setCopied('');
                edit({
                  ...form,
                  restrictions: e.target.checked
                    ? (form.restrictions + '\n[qa-first]').trim()
                    : form.restrictions.replace(/(^|\s)\[qa-first\](?=\s|$)/gi, '$1').trim(),
                });
              }}
            />
            {tr('tasks.independentFirst')}
          </label>
        )}
      </details>
      {track && !goal?.input && (
        <small className="goal-missing" role="status">
          {tr('tasks.checkTheGoalAndCriteriaInGoals')}
        </small>
      )}
      <details className="plan-section" open={!board || undefined}>
        <summary>
          {board
            ? workflows[form.workflow] + ' · ' + summary
            : tr('tasks.chooseADestinationAndRunMode')}
        </summary>
        <div className="form-pair">
          <label>
            {tr('projects.project')}
            <select
              required
              disabled={fromAI}
              value={project?.id ?? ''}
              onChange={(e) => target(e.target.value)}
            >
              {!project && (
                <option disabled value="">
                  {tr('tasks.selectAProject')}
                </option>
              )}
              {targets.map(({ project: p }) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.folder ? '' : tr('tasks.demo')}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr('tasks.taskChannel')}
            <select
              disabled={!project}
              required
              value={board?.id ?? ''}
              onChange={(e) => target(form.projectId, e.target.value)}
            >
              {!board && (
                <option disabled value="">
                  {tr('tasks.selectAChannel')}
                </option>
              )}
              {boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {project && channelLabel(project, b)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="form-pair">
          <WorkflowSelect
            value={form.workflow}
            change={(workflow) => edit({ ...form, workflow, mode: defaultMode(workflow) })}
          />
          <ModeSelect value={form.mode} onChange={(mode) => edit({ ...form, mode })} />
        </div>
      </details>
      {board && execution !== 'demo' && (
        <div className="plan-section">
          <button
            type="button"
            className="plan-share"
            aria-expanded={transfer || choice.invalid}
            onClick={() => showTransfer(!transfer)}
          >
            <span>
              {choice.invalid
                ? tr('tasks.reviewBeforeStarting')
                : tr('tasks.sentToOpenaiInstructionsAndRules') +
                  (choice.sharedFiles
                    ? tr('projects.files') + choice.sharedFiles + counter('items')
                    : '') +
                  (choice.externalTools ? tr('tasks.externalReadAccess') : '')}
            </span>
            {!choice.invalid && <span>{transfer ? tr('chat.collapse') : tr('tasks.details')}</span>}
          </button>
          {!transfer && !choice.invalid && choice.dailyWarning && (
            <div role="alert" className="ai-warn">
              {choice.dailyWarning}
            </div>
          )}
          {choice.application}
          <div hidden={!transfer && !choice.invalid}>{choice.control}</div>
        </div>
      )}
      {board && choice.mediaVersion !== undefined && (
        <details className="plan-section">
          <summary>{tr('tasks.attachImagesOrVideos')}</summary>
          {frames.control}
        </details>
      )}
      {frames.uploading && <p role="status">{tr('tasks.preparingSelectedFrames')}</p>}
      <div className="actions">
        {discussion ? (
          <button type="button" className="plan-small" onClick={() => edit(resumeDiscussion(form))}>
            <ArrowLeft size={15} />
            {fromAI ? tr('tasks.keepDiscussing') : tr('tasks.discuss')}
          </button>
        ) : null}
        <button type="button" className="primary" disabled={!valid || locked} onClick={confirm}>
          {practice
            ? tr('tasks.finishPractice')
            : busy
              ? tr('tasks.creating')
              : execution === 'demo'
                ? tr('tasks.startSimulation')
                : consent.checked
                  ? tr('tasks.startWithRevisions')
                  : tr('tasks.startTask')}
        </button>
      </div>
    </div>
  );
}
