import { Dialog, DialogContent, DialogTitle } from '@mui/material';
import { presets, type PolicyInput, type Project } from '../../../packages/contracts/index.ts';
import { defaultMode, type Execution } from './execution';
import { useAiChoice } from './AiChoice';
import { useTaskFrames } from './TaskFrames';
import { WorkflowSelect, ModeSelect } from './Conversation';
import { startForm, taskTargets, type TaskForm } from './newTaskForm';
import { channelLabel } from './domainView';
import './newTask.css';

export function NewTask({
  form,
  execution,
  projects,
  edit,
  submit,
  blocked,
  busy,
  close,
}: {
  form: TaskForm;
  execution: Execution;
  projects: Project[];
  edit: (next: TaskForm) => void;
  submit: (body: Omit<TaskForm, 'omitted'> & Pick<PolicyInput, 'live'>) => void;
  blocked: boolean;
  busy: boolean;
  close: () => void;
}) {
  const targets = taskTargets(projects);
  const { project, boards = [] } = targets.find((t) => t.project.id === form.projectId) ?? {};
  const board = boards.find((b) => b.id === form.boardId);
  const { omitted, ...body } = form;
  const choice = useAiChoice(
    execution,
    board ? project : undefined,
    form.mode,
    form.title,
    form.instruction,
    { omitted, change: (next) => edit({ ...form, omitted: next }) },
    board?.id,
  );
  const frames = useTaskFrames(
    form.projectId,
    form.boardId,
    board ? choice.mediaVersion : undefined,
    JSON.stringify([body, project?.version, choice.live, blocked]),
  );
  const valid =
    !!board &&
    !blocked &&
    !choice.invalid &&
    !frames.invalid &&
    form.title.trim() &&
    form.instruction.trim();
  const locked = busy || frames.uploading;
  function target(projectId: string, boardId?: string) {
    const next = startForm(projects, projectId, boardId);
    edit({
      ...form,
      projectId: next.projectId,
      boardId: next.boardId,
      workflow: next.workflow,
      mode: next.mode,
    });
  }
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby="new-title"
      onClose={() => !locked && close()}
    >
      <DialogTitle id="new-title">새 업무 지시</DialogTitle>
      <DialogContent>
        {frames.uploading && <p role="status">이 업무에 첨부할 장면을 임시 저장하고 있습니다.</p>}
        <form
          className="new-task"
          inert={locked}
          onSubmit={(e) => {
            e.preventDefault();
            if (valid)
              void frames.send(choice.live, (live) => submit(live ? { ...body, live } : body));
          }}
        >
          <div className="form-pair">
            <label>
              프로젝트
              <select
                required
                autoFocus={!project}
                value={project?.id ?? ''}
                onChange={(e) => target(e.target.value)}
              >
                {!project && (
                  <option value="" disabled>
                    프로젝트 선택
                  </option>
                )}
                {targets.map(({ project: p }) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.folder ? '' : ' (예시)'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              업무 채널
              <select
                required
                autoFocus={!!project && !board}
                disabled={!project}
                value={board?.id ?? ''}
                onChange={(e) => target(form.projectId, e.target.value)}
              >
                {!board && (
                  <option value="" disabled>
                    채널 선택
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
          <label>
            제목
            <input
              autoFocus={!!board}
              value={form.title}
              placeholder="어떤 업무인가요?"
              required
              maxLength={90}
              onChange={(e) => edit({ ...form, title: e.target.value })}
            />
          </label>
          <label>
            지시 내용
            <textarea
              rows={4}
              value={form.instruction}
              placeholder="목표와 원하는 결과를 적어 주세요."
              required
              maxLength={3000}
              onChange={(e) => edit({ ...form, instruction: e.target.value })}
            />
          </label>
          <div className="form-pair">
            <WorkflowSelect
              value={form.workflow}
              change={(workflow) => {
                edit({ ...form, workflow, mode: defaultMode(workflow) });
              }}
            />
            <ModeSelect
              value={form.mode}
              onChange={(mode) => {
                edit({ ...form, mode });
              }}
            />
          </div>
          <small className="policy-note">
            협업 방식 ·{' '}
            {form.workflow === board?.workflow
              ? board.collaboration
              : presets[form.workflow].collaboration}
          </small>
          <details>
            <summary>완료 기준 · 추가 제한사항 (선택)</summary>
            <label>
              완료 기준
              <textarea
                rows={2}
                maxLength={1000}
                value={form.criteria}
                onChange={(e) => edit({ ...form, criteria: e.target.value })}
              />
            </label>
            <label>
              추가 제한사항
              <textarea
                rows={2}
                maxLength={1000}
                value={form.restrictions}
                onChange={(e) => edit({ ...form, restrictions: e.target.value })}
              />
            </label>
          </details>
          {board && choice.control}
          {board && frames.control}
          <div className="actions">
            <div className="new-task-target" id="new-task-target" role="status" aria-atomic="true">
              {project && board ? (
                <>
                  등록 위치
                  <strong>
                    <i className="dot" style={{ background: project.color }} aria-hidden="true" />
                    {project.name} / {channelLabel(project, board)}
                  </strong>
                </>
              ) : !targets.length ? (
                '업무를 등록할 수 있는 프로젝트가 없습니다.'
              ) : !project ? (
                '업무를 등록할 프로젝트를 선택해 주세요.'
              ) : (
                '업무를 등록할 채널을 선택해 주세요.'
              )}
            </div>
            <button className="outline" type="button" onClick={close}>
              닫기
            </button>
            <button
              className="primary"
              type="submit"
              aria-describedby="new-task-target"
              disabled={!valid}
            >
              {choice.action}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
