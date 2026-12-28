import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@mui/material';
import { Check, Copy, X, ArrowLeft } from 'lucide-react';
import { workflows, type PolicyInput, type Project } from '../../../packages/contracts/index.ts';
import { defaultMode, type Execution } from './execution';
import { useAiChoice } from './AiChoice';
import { useTaskFrames } from './TaskFrames';
import { WorkflowSelect, ModeSelect } from './Conversation';
import { startForm, taskTargets, type TaskForm } from './newTaskForm';
import { channelLabel, boardPath } from './domainView';
import { TaskDiscussion } from './TaskDiscussion';
import { promptText, resumeDiscussion, type TaskEditor } from './taskPlanning';
import './newTask.css';

type Props = {
  form: TaskEditor;
  projects: Project[];
  edit: (next: TaskEditor) => void;
  blocked: boolean;
  busy: boolean;
  close: () => void;
} & (
  | { practice: true; execution: 'demo'; submit?: never; connect?: never }
  | {
      practice?: false;
      execution: Execution;
      connect: () => void;
      submit: (body: Omit<TaskForm, 'omitted'> & Pick<PolicyInput, 'live'>) => void;
    }
);

export function NewTask(props: Props) {
  const { form, busy, close } = props;
  const reviewing = !form.discussion || !!form.discussion.view;
  const [uploading, setUploading] = useState(false);
  const locked = busy || uploading;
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
        {props.practice && '연습 · '}
        {reviewing ? '업무 지시 검토' : '새 업무 지시'}
        <button type="button" className="icon" aria-label="닫기" disabled={locked} onClick={close}>
          <X size={19} />
        </button>
      </DialogTitle>
      <DialogContent key={reviewing ? 'review' : 'chat'}>
        {reviewing ? (
          <TaskReview {...props} uploading={setUploading} />
        ) : (
          <TaskDiscussion {...props} />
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
}: Props & { uploading: (state: boolean) => void }) {
  const targets = taskTargets(projects);
  const { project, boards = [] } = targets.find((t) => t.project.id === form.projectId) ?? {};
  const board = boards.find((b) => b.id === form.boardId);
  const { omitted, discussion, ...body } = form;
  const fromAI = discussion?.view === 'draft';
  const [copied, setCopied] = useState('');
  const [transfer, showTransfer] = useState(false);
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
    !!form.title.trim() &&
    !!form.instruction.trim();
  const locked = busy || frames.uploading;
  function target(projectId: string, boardId?: string) {
    const next = startForm(projects, projectId, boardId);
    edit({
      ...form,
      projectId: next.projectId,
      boardId: next.boardId,
      workflow: next.workflow,
      mode: next.mode,
      ...(discussion &&
        !fromAI && { discussion: { ...discussion, boardId: next.boardId, domainId: undefined } }),
    });
  }
  async function confirm() {
    if (!valid || locked) return;
    if (practice) return close();
    uploading(true);
    try {
      await frames.send(choice.live, (live) => submit(live ? { ...body, live } : body));
    } finally {
      uploading(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(promptText(form));
      setCopied('복사 완료');
    } catch {
      setCopied('복사 실패');
    }
  }
  const summary = practice
    ? '연습 · 업무 등록 및 외부 전송 없음'
    : execution === 'demo'
      ? '모의 실행 · 외부 전송 없음'
      : form.mode === 'development'
        ? '개발·검증 · 격리 작업본에서만 수정'
        : '분석·설계 · 읽기 전용';
  return (
    <div className="new-task plan-review" inert={locked}>
      <div className="plan-bar">
        <strong>{boardPath(project, board?.id) || '등록 위치를 선택해 주세요.'}</strong>
        <button type="button" className="plan-small" onClick={copy} aria-live="polite">
          {copied === '복사 완료' ? <Check size={14} /> : <Copy size={14} />}
          {copied || '프롬프트 복사'}
        </button>
      </div>
      <label>
        제목
        <input
          value={form.title}
          autoFocus={!fromAI}
          placeholder="어떤 업무인가요?"
          required
          maxLength={90}
          onChange={(e) => {
            setCopied('');
            edit({ ...form, title: e.target.value });
          }}
        />
      </label>
      <label>
        지시 내용
        <textarea
          rows={fromAI && form.instruction.length > 200 ? 7 : 4}
          value={form.instruction}
          required
          maxLength={3000}
          placeholder="목표와 원하는 결과를 적어 주세요."
          onChange={(e) => {
            setCopied('');
            edit({ ...form, instruction: e.target.value });
          }}
        />
      </label>
      <details className="plan-section">
        <summary>
          완료 기준·제한 사항{form.criteria || form.restrictions ? ' 확인 및 수정' : ' 추가'}
          {!!form.restrictions.trim() && (
            <span className="plan-constraint">제한 사항 · {form.restrictions.trim()}</span>
          )}
        </summary>
        <label>
          완료 기준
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
        <label>
          제한 사항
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
      </details>
      <details className="plan-section" open={!board || undefined}>
        <summary>
          {board ? workflows[form.workflow] + ' · ' + summary : '업무 위치와 실행 방식 선택'}
        </summary>
        <div className="form-pair">
          <label>
            프로젝트
            <select
              required
              disabled={fromAI}
              value={project?.id ?? ''}
              onChange={(e) => target(e.target.value)}
            >
              {!project && (
                <option disabled value="">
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
              disabled={!project}
              required
              value={board?.id ?? ''}
              onChange={(e) => target(form.projectId, e.target.value)}
            >
              {!board && (
                <option disabled value="">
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
                ? '실행 전 확인이 필요합니다'
                : 'OpenAI 전송 · 업무 지시 및 지침' +
                  (choice.sharedFiles ? ' · 파일 ' + choice.sharedFiles + '개' : '') +
                  (choice.externalTools ? ' · 외부 조회 가능' : '')}
            </span>
            {!choice.invalid && <span>{transfer ? '접기' : '자세히'}</span>}
          </button>
          <div hidden={!transfer && !choice.invalid}>{choice.control}</div>
        </div>
      )}
      {board && choice.mediaVersion !== undefined && (
        <details className="plan-section">
          <summary>업무에 이미지·영상 첨부</summary>
          {frames.control}
        </details>
      )}
      {frames.uploading && <p role="status">첨부할 장면을 준비하고 있습니다.</p>}
      <div className="actions">
        {discussion ? (
          <button type="button" className="plan-small" onClick={() => edit(resumeDiscussion(form))}>
            <ArrowLeft size={15} />
            {fromAI ? '더 의논하기' : '의논하기'}
          </button>
        ) : null}
        <button type="button" className="primary" disabled={!valid || locked} onClick={confirm}>
          {practice
            ? '연습 마치기'
            : busy
              ? '등록 중'
              : execution === 'demo'
                ? '모의 실행 시작'
                : '이대로 업무 지시'}
        </button>
      </div>
    </div>
  );
}
