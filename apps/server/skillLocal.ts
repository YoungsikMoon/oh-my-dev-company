import type { DatabaseSync } from 'node:sqlite';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { sensitive } from './inventory-files.ts';

const invalid = '코드와 실행 한도를 확인하세요. return으로 30,000자 이내의 문자를 돌려주세요.';
const workerKind = 'omdc-material-transform';
function allowed(value: unknown, limit: number): value is string {
  return (
    typeof value === 'string' &&
    value.length <= limit &&
    !/[\0\p{Cs}]/u.test(value) &&
    !sensitive(value)
  );
}

// No module loader, host callbacks, asynchronous jobs or Node values in the guest.
// The worker also bounds native WASM calls which may not poll the VM interrupt.
async function transform(code: string, material: string) {
  const engine = await newQuickJSWASMModuleFromVariant(variant);
  const vm = engine.newContext();
  try {
    vm.runtime.setMemoryLimit(8 * 1024 * 1024);
    vm.runtime.setMaxStackSize(128 * 1024);
    const deadline = Date.now() + 300;
    vm.runtime.setInterruptHandler(() => Date.now() > deadline);
    const data = vm.newString(material);
    try {
      vm.setProp(vm.global, 'material', data);
    } finally {
      data.dispose();
    }
    const output = vm.evalCode('"use strict";\n(()=>{\n' + code + '\n})()', 'transform.js', {
      type: 'global',
    });
    if (output.error) {
      output.error.dispose();
      return;
    }
    try {
      if (vm.typeof(output.value) === 'string') return vm.getString(output.value);
    } finally {
      output.value.dispose();
    }
  } finally {
    vm.dispose();
  }
}

if (!isMainThread && workerData?.kind === workerKind) {
  void transform(workerData.code, workerData.material)
    .then((value) => parentPort!.postMessage(allowed(value, 30000) ? value : null))
    .catch(() => parentPort!.postMessage(null));
}

async function isolated(code: string, material: string) {
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { kind: workerKind, code, material },
    execArgv: ['--experimental-strip-types'],
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 48, maxYoungGenerationSizeMb: 8 },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<unknown>((resolve) => {
      timer = setTimeout(() => resolve(null), 3000);
      worker.once('message', resolve);
      worker.once('error', () => resolve(null));
      worker.once('exit', () => resolve(null));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

export async function skillLocal(db: DatabaseSync, body: unknown): Promise<{ text: string }> {
  const { fields, reject } = await import('./projects.ts');
  const request = fields(body, ['kind', 'code', 'material', 'projectId', 'version']);
  if (request.kind === 'js') {
    const { code, material } = fields(body, ['kind', 'code', 'material']);
    if (!allowed(code, 4000) || !code.trim() || !allowed(material, 30000))
      return reject('코드 4,000자, 자료 30,000자 이내로 입력하고 민감 정보를 제거하세요.');
    const text = await isolated(code, material);
    if (!allowed(text, 30000) || !text.trim()) return reject(invalid);
    return { text };
  }
  if (request.kind !== 'git') reject('실행할 로컬 도구를 확인하세요.');
  const { projectId, version } = fields(body, ['kind', 'projectId', 'version']);
  if (!allowed(projectId, 200) || !projectId.trim() || !Number.isSafeInteger(version))
    return reject('프로젝트와 저장된 설정을 확인하세요.');
  const { aiSettings, projectInfo, globalAiSettings } = await import('./aiSettings.ts');
  const { skillGitSummary } = await import('./developmentGit.ts');
  const info = projectInfo(db, projectId);
  const data = aiSettings(db, projectId, false);
  if (
    !info.path ||
    info.archived ||
    data.version !== version ||
    data.project.enabled !== true ||
    !data.project.sources.length
  )
    return reject(
      '활성 프로젝트에서 AI 실행을 켜고 소스 파일을 직접 지정한 뒤 최신 설정을 확인하세요.',
      409,
    );
  const text = skillGitSummary(info.path, data.project.sources);
  if (
    globalAiSettings(db).version !== version ||
    projectInfo(db, projectId).version !== info.version
  )
    reject('프로젝트 설정이 변경됐습니다. 새로고침 후 다시 확인하세요.', 409);
  return { text };
}
