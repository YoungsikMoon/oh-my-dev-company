import { t as tr } from './i18n.ts';
import { presets, workflows } from './channelPresets.ts';
import { type Board, type Project } from '../../../packages/contracts/index.ts';
import {
  taskPlanLimits as limits,
  type TaskPlanRequest,
  type TaskPlanEvent,
  type TaskPlanResult,
} from '../../../packages/contracts/taskPlan.ts';
import type { ChatAttachments } from './chatAttachments.ts';
import { activeBoards, domainOf } from './domainView.ts';
import { startForm, type TaskForm } from './newTaskForm.ts';

export type Discussion = {
  // Explicitly enabled only on an ordinary user-created composer. The
  // location used for recovery is independent from the AI routing hint.
  recovery?: { boardId?: string };
  // For the in-memory discussion only, never forwarded with message history.
  attachments?: ChatAttachments;
  history?: Record<number, ChatAttachments>;
  messages: TaskPlanRequest['messages'];
  input: string;
  options: string[];
  domainId?: string;
  boardId?: string;
  view?: 'draft' | 'manual';
  hasDraft?: boolean;
  draftTurns?: number[];
  // The first request always stays in context. Earlier turns remain available
  // locally when the user explicitly shortens the next request.
  contextFrom?: number;
};
export type TaskEditor = TaskForm & { discussion?: Discussion };

export function newDiscussion(
  projects: Project[],
  projectId?: string,
  boardId?: string,
  domainId?: string,
): TaskEditor {
  const form = startForm(projects, projectId, boardId, domainId);
  const project = projects.find((p) => p.id === form.projectId);
  const domain = domainId || domainOf(project, boardId)?.id;
  // Do not silently replace a channel that was archived while the window was opening.
  const pin = boardId && !form.boardId ? boardId : undefined;
  return {
    ...form,
    discussion: { messages: [], input: '', options: [], domainId: domain, boardId: pin },
  };
}
export function promptText(form: TaskForm) {
  return [
    form.title.trim(),
    form.instruction.trim(),
    form.criteria.trim() && tr('tasks.criteria') + form.criteria.trim(),
    form.restrictions.trim() && tr('tasks.constraints2') + form.restrictions.trim(),
  ]
    .filter(Boolean)
    .join('\n\n');
}
function activeMessages(d: Discussion, input: string) {
  const messages = d.contextFrom
    ? [d.messages[0], ...d.messages.slice(d.contextFrom)]
    : [...d.messages];
  if (input.trim()) messages.push({ role: 'user', text: input.trim() });
  return messages;
}
function capacity(messages: Discussion['messages']) {
  const count = messages.length;
  const chars = messages.reduce((n, m) => n + m.text.length, 0);
  const full =
    count > limits.messages ||
    chars > limits.total ||
    messages.some((m) => m.text.length > limits[m.role]);
  return {
    count,
    chars,
    full,
    near: full || count >= limits.messages - 3 || chars >= limits.total - limits.user - limits.text,
  };
}
export function planCapacity(d: Discussion) {
  const current = capacity(activeMessages(d, d.input));
  const previous = d.contextFrom ?? 1;
  let shorten: { from: number; label: string } | undefined;
  if (current.near) {
    const draft = d.draftTurns?.at(-1);
    // Prefer the last prompt the user actually reviewed, including later
    // corrections. Never discard an instruction or issue a request automatically.
    if (
      draft &&
      draft > previous &&
      !capacity(activeMessages({ ...d, contextFrom: draft }, d.input)).near
    )
      shorten = { from: draft, label: tr('tasks.firstRequestAndMessagesSinceTheLastDraft') };
    else {
      const from = d.messages.findIndex(
        (m, i) => i > previous && i >= d.messages.length - 4 && m.role === 'user',
      );
      if (from >= 0)
        shorten = {
          from,
          label: tr('tasks.lastMessages', { count: d.messages.length - from }),
        };
    }
  }
  return { ...current, shorten };
}
export function planMessages(d: Discussion, input: string) {
  const messages = activeMessages(d, input);
  if (!messages.length || messages[0].role !== 'user')
    throw Error(tr('tasks.describeTheTaskFirst'));
  if (capacity(messages).full)
    throw Error(tr('tasks.conversationTooLongShortenTheMessageOrShared'));
  return messages;
}
export function acceptPlan(
  form: TaskEditor,
  project: Project,
  messages: Discussion['messages'],
  result: TaskPlanResult,
): TaskEditor {
  const d = form.discussion!;
  const next: Discussion = {
    ...d,
    messages: [
      ...(d.contextFrom ? [...d.messages.slice(0, d.contextFrom), ...messages.slice(1)] : messages),
      { role: 'director', text: result.text },
    ],
    input: '',
    options: result.options,
    hasDraft: false,
  };
  if (d.attachments) {
    const { images, files } = d.attachments;
    if (images?.length || files?.length)
      next.history = { ...d.history, [next.messages.length - 2]: d.attachments };
    delete next.attachments;
  }
  if (result.kind !== 'draft') return { ...form, discussion: next };
  const draft = result.draft!;
  if (
    !activeBoards(project).some(
      (b) =>
        b.id === draft.boardId &&
        (!d.domainId || b.domainId === d.domainId) &&
        (!d.boardId || b.id === d.boardId),
    )
  )
    throw Error(tr('tasks.suggestedChannelUnavailableCheckTheDestination'));
  return { ...form, ...draft, discussion: { ...next, view: 'draft', hasDraft: true } };
}
export function resumeDiscussion(form: TaskEditor): TaskEditor {
  const d = form.discussion!;
  if (d.view !== 'draft')
    return { ...form, discussion: { ...d, input: form.instruction, view: undefined } };
  // Keep the reviewed, possibly edited prompt in the next turn. Replace it on repeated visits.
  const messages = [...d.messages];
  messages[messages.length - 1] = {
    role: 'director',
    text: [
      tr('tasks.draftUnderReview'),
      workflows[form.workflow],
      form.mode === 'development' ? tr('tasks.buildTest') : tr('tasks.analyzePlan'),
      promptText(form),
    ].join('\n'),
  };
  const draftTurns = [...new Set([...(d.draftTurns ?? []), messages.length - 1])];
  return { ...form, discussion: { ...d, messages, draftTurns, options: [], view: undefined } };
}

function validText(v: unknown, max: number, empty = false): v is string {
  return (
    typeof v === 'string' && v.length <= max && (empty || !!v.trim()) && !/[\0\p{Cs}]/u.test(v)
  );
}
function parseResult(value: unknown): TaskPlanResult {
  const r = value as TaskPlanResult;
  if (
    r &&
    ['question', 'answer', 'draft'].includes(r.kind) &&
    validText(r.text, limits.text) &&
    Array.isArray(r.options) &&
    r.options.length <= limits.options &&
    r.options.every((o) => validText(o, limits.option))
  ) {
    const d = r.draft;
    if (r.kind !== 'draft' && !d) return { kind: r.kind, text: r.text, options: r.options };
    if (
      r.kind === 'draft' &&
      d &&
      validText(d.title, limits.title) &&
      validText(d.instruction, limits.instruction) &&
      validText(d.criteria, limits.criteria, true) &&
      validText(d.restrictions, limits.restrictions, true) &&
      validText(d.boardId, 180) &&
      Object.hasOwn(workflows, d.workflow) &&
      (d.mode === 'analysis' || d.mode === 'development')
    ) {
      const { title, instruction, criteria, restrictions, workflow, mode, boardId } = d;
      return {
        kind: r.kind,
        text: r.text,
        options: [],
        draft: { title, instruction, criteria, restrictions, workflow, mode, boardId },
      };
    }
  }
  throw Error(tr('tasks.invalidTaskDraftDiscussAgain'));
}
export async function readPlanStream(
  response: Response,
  progress: (e: TaskPlanEvent) => void,
): Promise<TaskPlanResult> {
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw Error(
      validText(error?.message, 500)
        ? error.message
        : tr('tasks.couldntConnectToTheDirectorTryAgainShortly'),
    );
  }
  const invalid = tr('tasks.incompleteResponsePleaseTryAgain');
  if (
    !response.body ||
    !/^application\/x-ndjson(?:;|$)/i.test(response.headers.get('content-type') ?? '')
  )
    throw Error(invalid);
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '',
    bytes = 0,
    length = 0,
    complete = false;
  let result: TaskPlanResult | undefined;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        complete = true;
        break;
      }
      bytes += chunk.value.byteLength;
      if (bytes > 512 * 1024) throw Error(invalid);
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        if (result) throw Error(invalid);
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          throw Error(invalid);
        }
        if (event?.type === 'error')
          throw Error(validText(event.message, 500) ? event.message : invalid);
        if (event?.type === 'result') {
          result = parseResult(event.value);
          continue;
        }
        if (event?.type === 'status' && validText(event.text, 500))
          progress({ type: 'status', text: event.text });
        else if (
          event?.type === 'delta' &&
          validText(event.text, 6000, true) &&
          (length += event.text.length) <= 6000
        )
          progress({ type: 'delta', text: event.text });
        else throw Error(invalid);
      }
    }
    if (!result || (buffer + decoder.decode()).trim()) throw Error(invalid);
    return result;
  } finally {
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export async function askPlanner(
  projectId: string,
  body: TaskPlanRequest,
  signal: AbortSignal,
  progress: (e: TaskPlanEvent) => void,
  key: string = crypto.randomUUID(),
) {
  const response = await fetch('/api/v1/projects/' + encodeURIComponent(projectId) + '/task-plan', {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(170000)]),
    headers: {
      ...languageHeaders(),
      'X-Office-Client': 'board',
      'Idempotency-Key': key,
      'Content-Type': 'application/json',
      Accept: 'application/x-ndjson',
    },
    body: JSON.stringify(body),
  });
  return readPlanStream(response, progress);
}

// The welcome screen uses a single in-memory scope. No registration,
// task submission, real project identifier or AI permission is needed.
export function practiceProject(): Project {
  const counts = { total: 0, running: 0, unread: 0, unreadReports: 0 };
  const projectId = 'practice';
  const common = { projectId, archived: false, description: '', position: 0 };
  return {
    ...counts,
    id: projectId,
    name: tr('tasks.sampleStore'),
    description: '',
    color: 'var(--accent)',
    icon: 'folder',
    archived: false,
    folder: null,
    members: [],
    version: 1,
    domains: [
      {
        ...common,
        id: 'orders',
        name: tr('tasks.orders'),
        color: 'var(--accent)',
        icon: 'folder',
        share: false,
        instructions: '',
        paths: [],
        tables: [],
        relatedIds: [],
        roles: [],
        skills: [],
        memories: [],
      },
    ],
    boards: [
      {
        ...common,
        ...counts,
        ...presets.general,
        id: 'general',
        domainId: 'orders',
        workflow: 'general',
        active: true,
      },
    ],
  };
}

// Offline walkthrough. Never contact a provider or pretend that a model reviewed the task.
export function demoPlan(req: TaskPlanRequest, boards: Board[]): TaskPlanResult {
  if (req.purpose === 'discuss' && !req.messages.some((m) => m.role === 'director'))
    return {
      kind: 'question',
      text: tr('tasks.whatOutcomeDoYouWant'),
      options: [
        tr('tasks.identifyCausesAndSuggestImprovements'),
        tr('tasks.makeChangesAndReportTheChecks'),
      ],
    };
  if (req.purpose === 'discuss')
    return {
      kind: 'answer',
      text: tr('tasks.answerAddedToTheRequestContinueDiscussingOr'),
      options: [],
    };
  const input = req.messages.filter((m) => m.role === 'user').map((m) => m.text);
  const instruction = input.join('\n\n');
  if (instruction.length > limits.instruction)
    throw Error(tr('tasks.keepDemoInstructionsUnder3000Characters'));
  const board = boards.find((b) => !req.boardId || req.boardId === b.id);
  if (!board) throw Error(tr('tasks.selectAChannel2'));
  return {
    kind: 'draft',
    text: tr('tasks.simulatedTaskDraft'),
    options: [],
    draft: {
      title: input[0].split('\n')[0].slice(0, 80),
      instruction,
      criteria: tr('tasks.addressTheRequestAndReportResults'),
      restrictions: tr('tasks.leaveSourceFilesUnchanged'),
      boardId: board.id,
      mode: 'analysis',
      workflow: board.workflow,
    },
  };
}
import { languageHeaders } from './i18n.ts';
