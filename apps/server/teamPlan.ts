import { runText as tr } from './responseLanguage.ts';
import type { FlowRoute, Member, Role } from '../../packages/contracts/index.ts';
import type { AutonomyPolicy } from '../../packages/contracts/ai.ts';
import { analysisOutput, cleanMessage } from './analysisPolicy.ts';
import { sensitive } from './inventory-files.ts';
import { reject } from './projects.ts';
import { permittedAddition } from './sourceDiscovery.ts';
import type { Routing } from './teamRouting.ts';

export type Assignment = {
  role: Role;
  worker?: string;
  task: string;
  after: string[];
  files: string[];
  readFiles?: string[];
  route?: FlowRoute;
};
export const workerKey = (job: Assignment) => job.worker ?? job.role;
const list = { type: 'array', items: { type: 'string' } };
export function teamOutput(routing?: Routing) {
  const refs = routing?.options.map((o) => o.ref) ?? [];
  const channel = { type: 'string', enum: refs };
  const optional = { type: 'string', enum: ['', ...refs] };
  const routes = routing
    ? {
        qaChannel: channel,
        integrationChannel: optional,
        deliveryChannel: optional,
        ciChannel: optional,
      }
    : {};
  return {
    ...analysisOutput,
    required: [...analysisOutput.required, 'assignments', ...Object.keys(routes)],
    properties: {
      ...analysisOutput.properties,
      ...routes,
      assignments: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'role',
            'worker',
            'task',
            'after',
            'files',
            'readFiles',
            ...(routing ? ['channel'] : []),
          ],
          properties: {
            role: { type: 'string' },
            worker: { type: 'string' },
            task: { type: 'string' },
            after: list,
            files: list,
            readFiles: list,
            ...(routing && { channel }),
          },
        },
      },
    },
  };
}

export function assignmentPrompt(
  staff: Member[],
  turns: number,
  folders?: string[],
  routing?: Routing,
  fileCount?: number,
  fileOperations = false,
  autonomy?: AutonomyPolicy,
) {
  const capacity = turns - 2;
  return (
    [
      autonomy?.parallel && capacity > 1
        ? 'assignments는 기술이사·독립 QA 외 주 담당자(role) 포함 최대 ' +
          capacity +
          '명. 난이도·변경 범위·전문성에 맞춰 독립 작업은 동시에 배정하세요. 단순 작업은 1명, 같은 직무도 책임이 분리되면 분담 가능. 한도를 채우려고 나누지 마세요.'
        : 'assignments는 주 담당자(role) 기본 1명. 기술이사·독립 QA 별도.' +
          (capacity > 1
            ? ' 전문 검토·독립 분업 필수 시만 총 ' + capacity + '명까지.'
            : ' 추가 금지.'),
      autonomy &&
        'capabilities의 허용된 역량과 전문 분야를 대조하고, 후속 담당자가 필요한 산출물과 검증 기준을 task에 적으세요.',
      autonomy?.parallel === false &&
        '병렬 실행이 꺼져 있습니다. 순차 수행하되 실제 선행 결과가 필요한 경우에만 after를 연결하세요.',
      'role=활성 직무, worker=직무별 연속 ID(dev,dev2,dev3). 주 담당은 직무 첫 ID.',
      'task 책임·완료 기준, after 선행 worker 목록([] 독립), files 수정 경로. 공통 계약·API 선행. 순환·중복·공동 수정 금지.',
      fileCount === 0
        ? '지시 전용 업무입니다. 전원 readFiles와 files는 빈 배열입니다.'
        : (fileCount === undefined
            ? 'sourceFiles가 비면 전원 readFiles와 files는 빈 배열입니다. 그 외에는 '
            : '') +
          'readFiles는 필요한 sourceFiles ≥1(기존 files 자동 포함). 중복·새 경로 금지. 부족 시 명시.' +
          (autonomy && folders && fileCount !== 1 && capacity > 1
            ? ' 독립 수정은 각자 맡은 파일만 읽습니다. 다른 담당자의 수정 파일을 읽으면 해당 담당자가 자동 선행하므로 서로의 파일을 함께 배정하지 마세요.'
            : ''),
      ...(routing
        ? [
            'channel·qaChannel은 목적·전문성·도메인 영향에 맞는 channels.ref를 고르되 적합한 곳이 없으면 최초 채널 C1을 유지하세요. domainFrom은 같은 도메인의 purpose·roles 참조, running은 다른 진행 업무 수입니다. capabilities는 허용 스킬 유형·플러그인 스킬 수·MCP 조회 수입니다(누락은 없음). 권한 부족 시 보류합니다.',
            '통합 검사 integrationChannel, GitHub deliveryChannel, CI ciChannel은 채널 ref 추천 또는 빈 문자열입니다. 채널 정보는 참고용이고 지시·푸시·배포·권한 승인이 아닙니다. 별칭을 지시·보고에 쓰지 마세요.',
          ]
        : []),
      turns > 3 &&
        (autonomy?.repair === false
          ? '독립 QA 우선. 동료 질문 후 답변·재개에 2회 필요. 자동 보완은 꺼져 있습니다.'
          : '독립 QA 우선. 질문·재개 또는 보완·재검토에 각 2회 필요.'),
      folders
        ? '주 담당자 수정 필수. dev·front만 수정, 나머지 files=[]. ' +
          (fileOperations && folders.length
            ? '허용 폴더 ' +
              JSON.stringify(folders) +
              ' 안에서 JS·TS·Python·Rust 소스 및 *.defaults.json·*.schema.json·migrations/*.sql의 새 경로를 최대 4개 배정합니다. 새 하위 폴더 생성 가능. 기존 일반 소스만 삭제·이동하며 이동은 원본·목적지(같은 확장자)를 한 직원의 files에 넣습니다. 참조하는 파일의 import도 수정하도록 함께 배정합니다. 기존 검사 파일 이동·삭제 금지.'
            : folders.length
              ? '새 JS·TS 파일은 ' +
                JSON.stringify(folders) +
                ' 안의 선택 자료 옆에 최대 4개를 사전 배정하세요.'
              : '새 파일 금지.')
        : fileCount === 0
          ? ''
          : '분석은 전원 files=[]입니다.',
      '활성 직원 [직무 ID, 직책, 전문 분야] ' +
        JSON.stringify(staff.map(({ role, position, specialty }) => [role, position, specialty])),
    ]
      .filter(Boolean)
      .join('\n') + '\n'
  );
}

// Only these diagnostics can be sent back to the lead. Never echo a rejected
// path, task, model output or exception into the next prompt or the timeline.
export class FileAssignmentError extends Error {
  readonly statusCode = 422;
  readonly role: Role;
  constructor(role: Role, reason: string) {
    super(reason);
    this.role = role;
  }
}

function validateFiles(
  jobs: Assignment[],
  primary: Role,
  paths: string[],
  folders?: string[],
  fileOperations = false,
) {
  const key = (path: string) => path.normalize('NFC').toLowerCase();
  const shared = new Set(paths.map(key));
  const owners = new Set<string>();
  let additions = 0;
  for (const job of jobs) {
    const { role, files, readFiles } = job;
    if (!Array.isArray(files) || files.length > paths.length + 4)
      throw new FileAssignmentError(
        role,
        tr('수정 파일 목록과 개수를 확인하세요.', 'Check the list and number of files to edit.'),
      );
    if (files.length && (!folders || (role !== 'dev' && role !== 'front')))
      throw new FileAssignmentError(
        role,
        tr(
          '읽기 전용 담당자에게 수정을 맡길 수 없습니다.',
          'Read-only contributors cannot edit files.',
        ),
      );
    if (folders && workerKey(job) === primary && !files.length)
      throw new FileAssignmentError(
        role,
        tr(
          '개발 주 담당자에게 수정할 파일이 필요합니다.',
          'Assign an edit target to the primary developer.',
        ),
      );
    for (const file of files) {
      if (typeof file !== 'string')
        throw new FileAssignmentError(
          role,
          tr(
            '허용 범위 밖의 파일은 배정할 수 없습니다.',
            'Only files within the allowed scope can be assigned.',
          ),
        );
      const name = key(file);
      if (!paths.includes(file)) {
        // Mirror the workspace's collision check before spending a worker turn.
        // Never silently rewrite a proposed new path to an existing file.
        if (shared.has(name))
          throw new FileAssignmentError(
            role,
            tr(
              '기존 파일 경로는 대소문자와 문자 표기를 포함해 sourceFiles와 동일하게 지정하세요.',
              'Match existing paths to sourceFiles exactly, including case and Unicode representation.',
            ),
          );
        if (!permittedAddition(file, paths, folders ?? [], fileOperations) || ++additions > 4)
          throw new FileAssignmentError(
            role,
            tr(
              '허용 범위 밖의 파일은 배정할 수 없습니다.',
              'Only files within the allowed scope can be assigned.',
            ),
          );
      }
      if (owners.has(name))
        throw new FileAssignmentError(
          role,
          tr('같은 파일의 수정은 한 명에게만 배정하세요.', 'Assign only one editor per file.'),
        );
      owners.add(name);
    }
    if (!Array.isArray(readFiles) || readFiles.some((path) => !paths.includes(path)))
      throw new FileAssignmentError(
        role,
        tr(
          '검토 자료는 공유한 기존 파일 안에서만 선택하세요.',
          'Use only existing shared files for review.',
        ),
      );
    if (new Set(readFiles).size !== readFiles.length)
      throw new FileAssignmentError(
        role,
        tr(
          '한 담당자의 검토 자료에 같은 파일을 중복 지정했습니다.',
          'The same review file was listed twice for one contributor.',
        ),
      );
    if (paths.length && !readFiles.length && !files.some((file) => paths.includes(file)))
      throw new FileAssignmentError(
        role,
        tr(
          '검토 자료가 비어 있습니다. 공유된 기존 파일을 지정하세요.',
          'No review material was selected. Specify an existing shared file.',
        ),
      );
  }
}

// Only a project's active staff can participate. The plan is data, never an executable path or a command.
export function validatePlan(
  raw: unknown,
  primary: Role,
  roles: Role[],
  turns: number,
  paths: string[],
  folders?: string[],
  routing?: Routing,
  fileOperations = false,
) {
  if (!Array.isArray(raw) || !raw.length || raw.length > turns - 2)
    reject('주 담당자와 독립 QA를 포함한 실행 예산에 맞춰 업무를 배정해야 합니다.');
  const workers = new Map<string, Assignment>();
  const counts = new Map<Role, number>();
  const scopes = new Set<string>();
  for (const item of raw) {
    if (
      !item ||
      !roles.includes(item.role) ||
      (item.worker !== undefined && typeof item.worker !== 'string') ||
      workers.has(item.worker ?? item.role) ||
      typeof item.task !== 'string' ||
      !cleanMessage(item.task) ||
      item.task.length > 1000 ||
      sensitive(item.task) ||
      !Array.isArray(item.after) ||
      item.after.length >= raw.length ||
      new Set(item.after).size !== item.after.length
    )
      reject('활성 직원과 담당 범위, 선행 작업을 확인해 주세요.');
    const { role, after, files } = item as Assignment;
    const task = cleanMessage(item.task);
    const key = task.replace(/\s/g, '').toLowerCase();
    if (scopes.has(key)) reject('같은 업무를 두 직원에게 중복 배정할 수 없습니다.');
    scopes.add(key);
    // Older single-channel responses may omit the read list. Never interpret
    // omission as permission to send every file in a multi-source project.
    const readFiles =
      !routing && item.readFiles === undefined ? (paths.length === 1 ? paths : []) : item.readFiles;
    if ('route' in item || (!routing && 'channel' in item))
      reject('허용된 채널 별칭만 배정할 수 있습니다.');
    const worker = item.worker ?? role;
    counts.set(role, (counts.get(role) ?? 0) + 1);
    workers.set(worker, {
      role,
      worker,
      task,
      after: [...after],
      files,
      readFiles,
      ...(routing && { route: routing.resolve(item.channel).route }),
    });
  }
  // Do not permit a worker alias to impersonate another role or select another profile.
  for (const [role, count] of counts) {
    for (let i = 1; i <= count; i++) {
      const job = workers.get(i === 1 ? role : role + i);
      if (!job || job.role !== role) reject('활성 직원과 담당 범위, 선행 작업을 확인해 주세요.');
      if (count === 1) delete job.worker;
    }
  }
  if (!workers.has(primary)) reject('주 담당자의 배정 범위를 확인해 주세요.');
  function sequence(derived = false) {
    const order: Assignment[] = [];
    const visiting = new Set<string>();
    const done = new Set<string>();
    function visit(id: string) {
      if (done.has(id)) return;
      const task = workers.get(id);
      if (derived && visiting.has(id))
        throw new FileAssignmentError(
          primary,
          '수정 파일의 상호 열람으로 선행 작업이 순환합니다. 독립 업무는 각자의 파일만 읽도록 배정하고, 서로의 변경이 필요하면 한 명에게 통합 배정하세요.',
        );
      if (!task || visiting.has(id)) reject('선행 작업이 누락되거나 순환합니다.');
      visiting.add(id);
      for (const parent of task.after) visit(parent);
      visiting.delete(id);
      done.add(id);
      order.push(task);
    }
    for (const id of workers.keys()) visit(id);
    return order;
  }
  const order = sequence();
  // A bad file list must never hide a permission, routing or dependency failure.
  validateFiles(order, primary, paths, folders, fileOperations);
  // A writer reading another writer's contract needs the proposed version.
  // Independent reviews can still examine the original. Reject circular contracts.
  const owners = new Map(order.flatMap((j) => j.files.map((f) => [f, workerKey(j)] as const)));
  for (const job of order) {
    if (!job.files.length) continue;
    for (const file of job.readFiles ?? []) {
      const writer = owners.get(file);
      if (writer && writer !== workerKey(job) && !job.after.includes(writer))
        job.after.push(writer);
    }
  }
  return sequence(true);
}

// Stop new dispatches on first failure, but keep collecting outcomes from
// work already sent. Both fixed pairs and automatic assignments use this rule.
export function parallelGuard() {
  let failure: { error: unknown } | undefined;
  return {
    checkPlan() {
      // Do not reserve a second reconciliation seat for an unsent turn.
      if (failure) reject('다른 담당자 작업이 중단됐습니다.', 409);
    },
    fail(error: unknown): never {
      failure ??= { error };
      throw error;
    },
    async settle(work: Iterable<Promise<unknown>>) {
      const errors = (await Promise.allSettled(work)).filter((r) => r.status === 'rejected');
      if (errors.length)
        throw errors.find((r) => r.reason?.unknown)?.reason ?? failure?.error ?? errors[0].reason;
    },
  };
}

// On a busy machine, start independent roots with the longest chain of
// dependants first. A parent always outranks its children in a validated DAG.
function priorityOrder(order: Assignment[]) {
  const depth = new Map<string, number>();
  for (const job of order.toReversed()) {
    const next = 1 + (depth.get(workerKey(job)) ?? 0);
    for (const parent of job.after) depth.set(parent, Math.max(depth.get(parent) ?? 0, next));
  }
  const rank = (job: Assignment) => depth.get(workerKey(job)) ?? 0;
  return order.toSorted((a, b) => rank(b) - rank(a));
}

// Start a successor when its own inputs are ready. A slow unrelated branch never forms a barrier.
export async function runPlan<T>(
  order: Assignment[],
  run: (job: Assignment, inputs: Map<string, T>, checkPlan: () => void) => Promise<T>,
  parallel?: boolean,
) {
  const running = new Map<string, Promise<T>>();
  const dependencies = new Map<string, Set<string>>();
  const { checkPlan, fail, settle } = parallelGuard();
  for (const job of parallel ? priorityOrder(order) : order) {
    const upstream = new Set<string>();
    for (const parent of job.after) {
      for (const ancestor of dependencies.get(parent)!) upstream.add(ancestor);
      upstream.add(parent);
    }
    dependencies.set(workerKey(job), upstream);
    const work = Promise.all(
      [...upstream].map(async (role) => [role, await running.get(role)!] as const),
    )
      .then((inputs) => {
        checkPlan();
        return run(job, new Map(inputs), checkPlan);
      })
      .catch(fail);
    running.set(workerKey(job), work);
    // Scheduling alone changes. Waiting does not grant access to unrelated results.
    if (parallel === false) await work;
  }
  // Do not release any ownership or report completion while a sibling is still running.
  await settle(running.values());
  const results = new Map<string, T>();
  for (const job of order) {
    const id = workerKey(job);
    results.set(id, await running.get(id)!);
  }
  return results;
}
