import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@mui/material';
import { ArrowLeft } from 'lucide-react';
import type {
  ExternalPostInput,
  Project,
  ExternalReport,
} from '../../../packages/contracts/index.ts';
import { isExternalReport } from '../../../packages/contracts/externalReport';
import { checkName } from './ReportEvidence';
import { t as tr } from './i18n';
import { channelGroups, domainOf } from './domainView';
import { taskTargets } from './newTaskForm';
import type { TaskEditor } from './taskPlanning';

// Keep the record separate from task planning, AI source selection and execution.
export function ExternalPost({
  projects,
  form,
  blocked,
  busy,
  back,
  record,
}: {
  projects: Project[];
  form: TaskEditor;
  blocked: boolean;
  busy: boolean;
  back: () => void;
  record: (input: ExternalPostInput) => void;
}) {
  const targets = taskTargets(projects);
  const [projectId, setProject] = useState(form.projectId);
  const project = targets.find((t) => t.project.id === projectId)?.project;
  const [boardId, setBoard] = useState(
    form.discussion?.boardId ?? form.discussion?.recovery?.boardId ?? '',
  );
  const [domainId, setDomain] = useState(
    () => form.discussion?.domainId ?? domainOf(project, boardId)?.id ?? '',
  );
  const [title, setTitle] = useState('');
  const [instruction, setInstruction] = useState('');
  const [report, setReport] = useState('');
  const [summary, setSummary] = useState('');
  const [changes, setChanges] = useState('');
  const [risks, setRisks] = useState('');
  const [next, setNext] = useState('');
  const [original, setOriginal] = useState<ExternalReport['original']>();
  const [checks, setChecks] = useState<NonNullable<ExternalReport['checks']>>([]);
  const lines = (raw: string) =>
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  const extra: ExternalReport = {
    ...(summary.trim() && { summary: summary.trim() }),
    ...(changes.trim() && { changes: lines(changes) }),
    ...(risks.trim() && { risks: lines(risks) }),
    ...(next.trim() && { next: next.trim() }),
    ...(original && { original }),
    ...(checks.length && { checks: checks.map((c) => ({ ...c, name: c.name.trim() })) }),
  };
  const details = Object.keys(extra).length ? extra : undefined;
  const invalid = details && !isExternalReport(details);
  const groups = project ? channelGroups(project).filter((g) => g.domain && g.boards.length) : [];
  const group = groups.find((g) => g.domain?.id === domainId);
  const board = group?.boards.find((b) => b.id === boardId);
  // Do not silently truncate pasted reports.
  const tooLong =
    title.trim().length > 120 || instruction.trim().length > 3000 || report.trim().length > 12000;
  const ready = !!(
    project &&
    board &&
    title.trim() &&
    instruction.trim() &&
    report.trim() &&
    !tooLong &&
    !invalid &&
    !blocked &&
    !busy
  );
  const dirty = !!(title || instruction || report || details);
  const [discard, setDiscard] = useState(false);
  function leave() {
    if (busy) return;
    if (dirty) setDiscard(true);
    else back();
  }
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby="external-title"
      className="task-dialog"
      onClose={leave}
    >
      <DialogTitle id="external-title">{tr('tasks.recordExternal')}</DialogTitle>
      <DialogContent>
        <div className="new-task plan-review" inert={busy}>
          <div className="plan-note">{tr('tasks.externalIntro')}</div>
          <div className="plan-select external-targets">
            <label>
              {tr('projects.project')}
              <select
                value={project?.id ?? ''}
                onChange={(e) => {
                  setProject(e.target.value);
                  setDomain('');
                  setBoard('');
                }}
              >
                <option value="" disabled>
                  {tr('tasks.selectAProject')}
                </option>
                {targets.map((t) => (
                  <option key={t.project.id} value={t.project.id}>
                    {t.project.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr('projects.domain')}
              <select
                value={group?.domain?.id ?? ''}
                disabled={!project}
                onChange={(e) => {
                  setDomain(e.target.value);
                  setBoard('');
                }}
              >
                <option value="" disabled>
                  {tr('tasks.selectDomain')}
                </option>
                {groups.map((g) => (
                  <option key={g.domain!.id} value={g.domain!.id}>
                    {g.domain!.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr('tasks.taskChannel')}
              <select
                value={board?.id ?? ''}
                disabled={!group}
                onChange={(e) => setBoard(e.target.value)}
              >
                <option value="" disabled>
                  {tr('tasks.selectAChannel')}
                </option>
                {group?.boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            {tr('tasks.title')}
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-invalid={title.trim().length > 120}
            />
          </label>
          <label>
            {tr('tasks.externalRequest')}
            <textarea
              required
              rows={3}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              aria-invalid={instruction.trim().length > 3000}
            />
          </label>
          <label>
            {tr('tasks.externalReport')}
            <textarea
              required
              rows={6}
              value={report}
              onChange={(e) => setReport(e.target.value)}
              aria-invalid={report.trim().length > 12000}
              placeholder={tr('tasks.externalReportHint')}
            />
          </label>
          <details className="report-original submitted-form">
            <summary>{tr('tasks.reportOptional')}</summary>
            <label>
              {tr('tasks.reportSummary')}
              <input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={600} />
            </label>
            <label>
              {tr('tasks.mainChanges')}
              <textarea
                value={changes}
                rows={2}
                placeholder={tr('tasks.onePerLine')}
                onChange={(e) => setChanges(e.target.value)}
              />
            </label>
            {checks.map((check, i) => (
              <div className="submitted-check" key={i}>
                <label>
                  {tr('tasks.checkName')}
                  <input
                    value={check.name}
                    maxLength={160}
                    required
                    onChange={(e) =>
                      setChecks(
                        checks.map((c, j) => (j === i ? { ...c, name: e.target.value } : c)),
                      )
                    }
                  />
                </label>
                <label>
                  {tr('tasks.checkLabel')}
                  <select
                    value={check.status}
                    onChange={(e) =>
                      setChecks(
                        checks.map((c, j) =>
                          j === i ? { ...c, status: e.target.value as typeof c.status } : c,
                        ),
                      )
                    }
                  >
                    {(['unknown', 'passed', 'failed', 'skipped'] as const).map((s) => (
                      <option key={s} value={s}>
                        {checkName(s)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="link"
                  onClick={() => setChecks(checks.filter((_, j) => i !== j))}
                >
                  {tr('tasks.removeCheck')}
                </button>
              </div>
            ))}
            {checks.length < 32 && (
              <button
                className="outline"
                type="button"
                onClick={() => setChecks([...checks, { name: '', status: 'unknown' }])}
              >
                {tr('tasks.addCheck')}
              </button>
            )}
            <label>
              {tr('tasks.reportRisks')}
              <textarea
                value={risks}
                rows={2}
                placeholder={tr('tasks.onePerLine')}
                onChange={(e) => setRisks(e.target.value)}
              />
            </label>
            <label>
              {tr('tasks.submittedStatus')}
              <select
                value={original ?? ''}
                onChange={(e) => setOriginal((e.target.value as typeof original) || undefined)}
              >
                <option value="">{tr('tasks.sourceUnknown')}</option>
                <option value="unchanged">{tr('tasks.sourceUntouched')}</option>
                <option value="applied">{tr('tasks.sourceApplied')}</option>
              </select>
            </label>
            <label>
              {tr('tasks.reportNext')}
              <input value={next} maxLength={600} onChange={(e) => setNext(e.target.value)} />
            </label>
          </details>
          {invalid && (
            <div role="alert" className="plan-error">
              {tr(checks.some((c) => !c.name.trim()) ? 'tasks.checkMissing' : 'tasks.reportLimits')}
            </div>
          )}
          {tooLong && (
            <div className="plan-error" role="alert">
              {tr('tasks.externalLimits')}
            </div>
          )}
          <div className="actions">
            {discard ? (
              <>
                <span role="alert">{tr('tasks.externalDiscard')}</span>
                <button type="button" className="outline" onClick={back}>
                  {tr('tasks.externalLeave')}
                </button>
                <button type="button" className="primary" onClick={() => setDiscard(false)}>
                  {tr('tasks.externalKeep')}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="plan-small" onClick={leave}>
                  <ArrowLeft size={15} />
                  {tr('tasks.cancel')}
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!ready}
                  onClick={() => {
                    if (ready && project && board)
                      record({
                        projectId: project.id,
                        boardId: board.id,
                        projectVersion: project.version,
                        title: title.trim(),
                        instruction: instruction.trim(),
                        report: report.trim(),
                        ...(details && { details }),
                      });
                  }}
                >
                  {tr('tasks.submitExternal')}
                </button>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
