import type { Member, Role } from '../../packages/contracts/index.ts';
import { analysisOutput, cleanMessage } from './analysisPolicy.ts';
import { sensitive } from './inventory-files.ts';
import { reject } from './projects.ts';
import { permittedAddition } from './sourceDiscovery.ts';

export type Assignment = {
  role: Role;
  task: string;
  after: Role[];
  files: string[];
};
const list = { type: 'array', items: { type: 'string' } };
export const teamOutput = {
  ...analysisOutput,
  required: [...analysisOutput.required, 'assignments'],
  properties: {
    ...analysisOutput.properties,
    assignments: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['role', 'task', 'after', 'files'],
        properties: {
          role: { type: 'string' },
          task: { type: 'string' },
          after: list,
          files: list,
        },
      },
    },
  },
};

export function assignmentPrompt(staff: Member[], turns: number, folders?: string[]) {
  return (
    [
      '기술이사로서 필요한 직무만 골라 assignments에 주 담당자(role) 포함 1~' +
        Math.min(staff.length, turns - 2) +
        '명을 한 번씩 적으세요. 단순 업무는 한 명이면 됩니다. 실행 상한을 채우지 마세요. 기술이사와 독립 QA는 별도입니다.',
      '각 항목에 직무 ID role, 구체적 책임과 완료 기준 task, 선행 결과가 반드시 필요한 직무 ID 목록 after, 수정할 파일 경로 목록 files를 넣으세요. 독립 작업은 after를 비워 동시에 진행합니다. 순환 의존·중복 배정·같은 파일 공동 수정 금지. summary에 분담 근거를 적으세요.',
      '질문과 답변 후 재개 또는 보완과 재검토에는 각각 여유 2회가 필요합니다. 여유가 없으면 기본 배정과 독립 QA만 수행합니다.',
      folders
        ? '개발 주 담당자는 반드시 파일을 맡습니다. dev, front만 서로 다른 파일의 수정을 맡을 수 있습니다. 선택 자료에 있는 정확한 경로를 나누고 나머지 직무는 읽기 전용(files 빈 배열)입니다. ' +
          (folders.length
            ? '새 JS·TS 파일은 허용 폴더 ' +
              JSON.stringify(folders) +
              ' 안의 선택 자료 옆에 최대 4개까지 경로를 사전에 배정할 수 있습니다.'
            : '새 파일 금지.')
        : '분석은 모든 files를 빈 배열로 두세요.',
      '활성 직원 ' +
        JSON.stringify(
          staff.map(({ role, position, specialty }) => ({ role, position, specialty })),
        ),
    ].join('\n') + '\n'
  );
}

// Only a project's active staff can participate. The plan is data, never an executable path or a command.
export function validatePlan(
  raw: unknown,
  primary: Role,
  roles: Role[],
  turns: number,
  paths: string[],
  folders?: string[],
) {
  if (!Array.isArray(raw) || !raw.length || raw.length > turns - 2 || raw.length > roles.length)
    reject('주 담당자와 독립 QA를 포함한 실행 예산에 맞춰 업무를 배정해야 합니다.');
  const byRole = new Map<Role, Assignment>();
  const scopes = new Set<string>();
  const owners = new Set<string>();
  let additions = 0;
  for (const item of raw) {
    if (
      !item ||
      !roles.includes(item.role) ||
      byRole.has(item.role) ||
      typeof item.task !== 'string' ||
      !cleanMessage(item.task) ||
      item.task.length > 1000 ||
      sensitive(item.task) ||
      !Array.isArray(item.after) ||
      item.after.length >= raw.length ||
      new Set(item.after).size !== item.after.length ||
      !Array.isArray(item.files) ||
      item.files.length > paths.length + 4
    )
      reject('활성 직원과 담당 범위, 선행 작업을 확인해 주세요.');
    const { role, after, files } = item as Assignment;
    const task = cleanMessage(item.task);
    const key = task.replace(/\s/g, '').toLowerCase();
    if (scopes.has(key)) reject('같은 업무를 두 직원에게 중복 배정할 수 없습니다.');
    scopes.add(key);
    if (files.length && (!folders || (role !== 'dev' && role !== 'front')))
      reject('읽기 전용 담당자에게 수정을 맡길 수 없습니다.');
    for (const file of files) {
      if (
        typeof file !== 'string' ||
        (!paths.includes(file) &&
          (!permittedAddition(file, paths, folders ?? []) || ++additions > 4))
      )
        reject('허용 범위 밖의 파일은 배정할 수 없습니다.');
      const name = file.normalize('NFC').toLowerCase();
      if (owners.has(name)) reject('같은 파일을 여러 직원에게 배정할 수 없습니다.');
      owners.add(name);
    }
    byRole.set(role, { role, task, after, files });
  }
  const main = byRole.get(primary);
  if (!main || (folders && !main.files.length)) reject('주 담당자의 배정 범위를 확인해 주세요.');
  const order: Assignment[] = [];
  const visiting = new Set<Role>();
  const done = new Set<Role>();
  function visit(role: Role) {
    if (done.has(role)) return;
    const task = byRole.get(role);
    if (!task || visiting.has(role)) reject('선행 작업이 누락되거나 순환합니다.');
    visiting.add(role);
    for (const parent of task.after) visit(parent);
    visiting.delete(role);
    done.add(role);
    order.push(task);
  }
  for (const role of byRole.keys()) visit(role);
  return order;
}

// Start a successor when its own inputs are ready. A slow unrelated branch never forms a barrier.
export async function runPlan<T>(
  order: Assignment[],
  run: (job: Assignment, inputs: Map<Role, T>, checkPlan: () => void) => Promise<T>,
) {
  const running = new Map<Role, Promise<T>>();
  const dependencies = new Map<Role, Set<Role>>();
  let failure: { error: unknown } | undefined;
  const checkPlan = () => {
    if (failure) throw failure.error;
  };
  for (const job of order) {
    const upstream = new Set<Role>();
    for (const parent of job.after) {
      for (const ancestor of dependencies.get(parent)!) upstream.add(ancestor);
      upstream.add(parent);
    }
    dependencies.set(job.role, upstream);
    const work = Promise.all(
      [...upstream].map(async (role) => [role, await running.get(role)!] as const),
    )
      .then((inputs) => {
        checkPlan();
        return run(job, new Map(inputs), checkPlan);
      })
      .catch((error) => {
        failure ??= { error };
        throw error;
      });
    running.set(job.role, work);
  }
  // Do not release any ownership or report completion while a sibling is still running.
  const settled = await Promise.allSettled(running.values());
  const errors = settled.filter((r) => r.status === 'rejected');
  if (errors.length) throw (errors.find((r) => r.reason?.unknown) ?? errors[0]).reason;
  const results = new Map<Role, T>();
  for (const [role, work] of running) results.set(role, await work);
  return results;
}
