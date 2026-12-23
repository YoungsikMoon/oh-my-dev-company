import { strict as assert } from 'node:assert';
import { resolveObjectURL } from 'node:buffer';
import { test } from 'node:test';
import type { AiSettingsData, CatalogItem } from '../packages/contracts/ai.ts';
import { initialInput, runBody, runGate } from '../apps/web/src/skillRunForm.ts';
import {
  appendText,
  frameLabel,
  prepareMedia,
  runLimits,
  sampleTimes,
} from '../apps/web/src/skillRunFiles.ts';

const id = 'skill';
const item: CatalogItem = {
  kind: 'skill',
  id,
  name: 'sample',
  source: 'fixture',
  description: '',
  digest: 'saved',
};
const lookup = 'server#read';
const jpeg = 'data:image/jpeg;base64,/9j/abcd';
const form = { ...initialInput(item), instruction: '요약해 주세요.' };
function fixture(): AiSettingsData {
  const policy = { model: '', models: [], instructions: '보내지 않을 설정', effort: '' };
  const allow = [id, 'server', lookup];
  return {
    version: 3,
    system: { ...policy, allow: [...allow] },
    project: {
      ...policy,
      allow: [...allow],
      sources: [],
      enabled: true,
      useGuides: false,
      mcpValues: { [lookup]: { q: '조회값' } },
    },
    members: { dev: { model: '', effort: '', allow: [...allow], required: [] } },
    inventory: {
      items: [
        item,
        {
          kind: 'mcp',
          id: 'server',
          name: 'server',
          managed: true,
          endpoint: 'https://example.invalid',
          verified: {
            at: '',
            tools: [{ name: 'read', description: '', fields: [], digest: 'verified' }],
          },
          description: '',
          source: 'fixture',
        },
      ],
      guides: [],
      checkedAt: '',
      warnings: [],
    },
    recent: [],
    connection: {
      ready: true,
      login: 'chatgpt',
      message: '',
      models: [],
      version: '',
      checkedAt: '',
    },
  };
}

test('직접 실행은 저장된 허용과 연결을 확인하고 직원 설정을 바꾸지 않는다', () => {
  const data = fixture();
  const ctx = { item, data };
  const before = structuredClone(data);
  assert.deepEqual(runBody(ctx, { ...form, frames: [{ url: jpeg, time: 2 }] }), {
    version: 3,
    id,
    instruction: form.instruction,
    material: '',
    images: [jpeg],
    web: false,
    team: false,
  });
  assert.deepEqual(data, before);
  assert.ok(runGate({ ...ctx, item: { ...item, enabled: false } }));
  data.system.allow = [];
  assert.throws(() => runBody(ctx, form), /허용/);
  const local = { item: { ...item, projectId: 'local' }, projectId: 'local', data };
  assert.equal(runGate(local), '');
  assert.ok(runGate({ ...local, projectId: 'other' }));
  data.project.allow = [];
  assert.ok(runGate(local));
  data.system.allow = [id];
  assert.ok(runGate({ ...ctx, projectId: 'local' }));
  assert.equal(runGate(ctx), '');
  data.connection!.login = 'other';
  assert.throws(() => runBody(ctx, form), /로그인/);
  data.connection = null;
  assert.ok(runGate(ctx));
});

test('프로젝트 조회는 허용된 도구 한 개의 ID만 전달하고 사용을 중지하면 제외한다', () => {
  const data = fixture();
  const ctx = { item, data, projectId: 'local' };
  const input = { ...form, lookup };
  assert.deepEqual(runBody(ctx, input), {
    version: 3,
    id,
    projectId: 'local',
    lookup,
    web: false,
    team: false,
    images: [],
    material: '',
    instruction: form.instruction,
  });
  assert.throws(() => runBody({ item, data }, input), /조회/);
  assert.throws(() => runBody(ctx, { ...form, lookup: 'server#write' }), /조회/);
  data.project.enabled = false;
  assert.throws(() => runBody(ctx, input), /자료 전송/);
  assert.throws(() => runBody(ctx, form), /자료 전송/);
  data.project.enabled = true;
  data.members = {};
  assert.throws(() => runBody(ctx, input), /조회/);
});

test('웹 검색은 매번 직접 선택하고, 영상은 장면이나 자막이 있어야 전송한다', () => {
  const data = fixture();
  const research = { item: { ...item, name: 'deep-research' }, data };
  const video = { item: { ...item, name: 'video-understanding' }, data };
  assert.deepEqual(initialInput(item, '이전 결과'), {
    instruction: '',
    material: '이전 결과',
    frames: [],
    web: false,
    team: false,
    lookup: '',
  });
  assert.equal(initialInput({ ...item, name: 'council' }).team, true);
  assert.equal(initialInput(research.item).web, false);
  assert.throws(() => runBody(research, form), /웹 검색/);
  assert.ok(runBody(research, { ...form, web: true, team: true }).web);
  assert.throws(() => runBody(video, form), /자막/);
  assert.equal(runBody(video, { ...form, material: '자막' }).material, '자막');
  assert.deepEqual(runBody(video, { ...form, frames: [{ url: jpeg }] }).images, [jpeg]);
});

test('실행 요청의 글자 수와 JPEG 개수·합산 크기를 전송 전에 확인한다', () => {
  const ctx = { item, data: fixture() };
  for (const change of [
    { instruction: '   ' },
    { instruction: 'a'.repeat(4001) },
    { material: 'a'.repeat(30001) },
    { frames: [{ url: 'blob:original' }] },
    { frames: Array(7).fill({ url: jpeg }) },
    { frames: Array(2).fill({ url: jpeg + 'a'.repeat(runLimits.dataUrls / 2) }) },
  ])
    assert.throws(() => runBody(ctx, { ...form, ...change }));
  assert.equal(runBody(ctx, { ...form, frames: Array(6).fill({ url: jpeg }) }).images.length, 6);
});

test('UTF-8 파일은 파일명 없이 이어 붙이고 손상되거나 큰 파일은 내용을 자르지 않고 거절한다', async () => {
  assert.equal(
    await appendText('소개', new File(['\ufeff가,나\r\n1,2'], 'table.CSV')),
    '소개\n\n가,나\n1,2',
  );
  for (const file of [
    new File(['hi'], '.env.json'),
    new File(['hi'], 'token.txt'),
    new File(['x'], 'doc.docx'),
    new File([Uint8Array.of(255)], 'test.txt'),
    new File(['a\0b'], 'demo.py'),
    new File(['x'.repeat(122881)], 'large.md'),
  ])
    await assert.rejects(appendText('', file));
  await assert.rejects(appendText('x'.repeat(29998), new File(['y'], 'other.ts')), /30,000/);
});

test('영상은 비어 있는 칸만큼 균등하게 장면을 뽑고, 원본이나 외부 목록은 제외한다', async () => {
  const signal = new AbortController().signal;
  assert.deepEqual(sampleTimes(60, 8), [5, 15, 25, 35, 45, 55]);
  assert.deepEqual(sampleTimes(10, 2), [2.5, 7.5]);
  assert.deepEqual(sampleTimes(0.5, 6), [0.25]);
  assert.throws(() => sampleTimes(Infinity, 6));
  assert.equal(frameLabel({ url: jpeg, time: 62.4 }, 0), '영상 1:02');
  const video = new File(['#EXTM3U\nhttps://example.invalid'], 'list.mp4', { type: 'video/mp4' });
  await assert.rejects(prepareMedia([video], [], signal), /형식/);
  await assert.rejects(prepareMedia([video, video], [], signal), /하나/);
  await assert.rejects(prepareMedia([video], Array(6).fill({ url: jpeg }), signal), /6장/);
  await assert.rejects(prepareMedia([video], [], AbortSignal.abort()), { name: 'AbortError' });
});

test('영상 장면을 JPEG로 줄이고 정상 처리와 취소 모두 임시 URL을 해제한다', async () => {
  const file = new File(['\0\0\0\x14ftypisom'], 'video.mp4', { type: 'video/mp4' });
  const stop = new AbortController();
  const urls: string[] = [];
  let abortOnSeek = false;
  let draws = 0;
  class Video extends EventTarget {
    duration = 60;
    videoWidth = 1920;
    videoHeight = 1080;
    set src(url: string) {
      urls.push(url);
      this.dispatchEvent(new Event('loadeddata'));
    }
    set currentTime(_time: number) {
      if (abortOnSeek) stop.abort();
      else this.dispatchEvent(new Event('seeked'));
    }
    removeAttribute() {}
    load() {}
  }
  const canvas = {
    width: 0,
    getContext: () => ({
      fillRect() {},
      drawImage() {
        draws++;
      },
    }),
    toDataURL(type: string) {
      assert.equal(type, 'image/jpeg');
      return jpeg + 'a'.repeat(this.width === 1440 ? 350000 : 340000);
    },
  };
  const document = { createElement: (name: string) => (name === 'video' ? new Video() : canvas) };
  Object.assign(globalThis, { document, window: { setTimeout, clearTimeout } });
  try {
    const frames = await prepareMedia([file], [], stop.signal);
    assert.equal(draws, 12);
    const body = runBody({ item, data: fixture() }, { ...form, frames });
    assert.equal(body.images.length, 6);
    assert.ok(body.images.join('').length <= runLimits.dataUrls);
    abortOnSeek = true;
    await assert.rejects(prepareMedia([file], [], stop.signal));
    assert.equal(stop.signal.aborted, true);
    assert.equal(urls.length, 2);
    for (const url of urls) assert.equal(resolveObjectURL(url), undefined);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  }
});
