// npm.cmd run qa -- scripts/chat-verify.mjs [--native] [--inspect] [--screens]
// Exercise the built web UI with a fresh local database and a deterministic AI runner.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createOffice } from '../apps/server/server.ts';
import { productVersion } from '../packages/contracts/product.ts';
import { officeExamples, officeZip } from '../tests/office-fixture.ts';
import { browserTest, verifyNativeDemo } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

const native = process.argv.includes('--native');
const screens = !native && process.argv.includes('--screens');
const projectId = screens ? 'p-demo' : 'p-tools';
const calls = [];
const { app, store } = createOffice({
  database: ':memory:',
  seed: false,
  interval: 0,
  dist: join(root, 'dist'),
  providers: {
    scan: () => assert.fail('No local files'),
    connect: async () => ({
      version: 'test',
      ready: true,
      checkedAt: '1',
      login: 'chatgpt',
      message: '준비',
      models: [
        {
          id: 'default-model',
          name: 'default-model',
          efforts: ['low', 'medium'],
          defaultEffort: 'medium',
          isDefault: true,
        },
      ],
    }),
  },
  runner: async (input) => {
    const payload = JSON.parse(input.prompt.split('\n').at(-1));
    calls.push({ payload, images: input.images });
    input.onEvent({ kind: 'thread', id: 'fake' });
    return {
      text: JSON.stringify({
        kind: 'answer',
        text: '문서 확인 테스트 응답',
        mode: 'analysis',
        workflow: 'general',
        ...(payload.messages && {
          options: [],
          channel: 'C1',
          title: '',
          instruction: '',
          criteria: '',
          restrictions: '',
        }),
      }),
    };
  },
});
const { postId } = store.create(randomUUID(), {
  projectId,
  mode: 'analysis',
  title: '분기 보고서',
  instruction: '분기별 지표를 검토해 주세요.',
});
while (store.tick()) {
  /* only the synthetic task */
}

async function attachments({ url, send, evaluate, field, click, size, snap, wait, key, fill }) {
  const view = async () => {
    await send('Page.navigate', { url: url + '?post=' + (native ? 'b26' : postId) });
    await field('.om-write [aria-label="파일 첨부"]');
  };
  const attach = (action, files, area = '.om-write') =>
    evaluate(
      (area, action, files) => {
        const composer = document.querySelector(area);
        const dt = new DataTransfer();
        for (const { name, data, type, text } of files) {
          const bytes = data ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) : text;
          dt.items.add(new File([bytes], name, { type }));
        }
        if (action === 'pick') {
          const el = composer.querySelector('input[type=file][multiple]');
          el.files = dt.files;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (action === 'paste') {
          composer
            .querySelector('textarea')
            .dispatchEvent(
              new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
            );
        } else {
          for (const name of ['dragover', 'drop'])
            composer.dispatchEvent(
              new DragEvent(name, { dataTransfer: dt, bubbles: true, cancelable: true }),
            );
        }
      },
      area,
      action,
      files,
    );
  const file = (name, area = '.om-write') => area + ' [aria-label="' + name + ' 미리보기"]';
  const checkConsentFocus = async (area) => {
    const before = calls.length;
    await click(area + ' textarea');
    await key('Enter', 13);
    await wait((css) => {
      const consent = document.querySelector(css + ' .om-image-consent input');
      return consent && document.activeElement === consent && !consent.checked;
    }, area);
    assert.equal(calls.length, before, 'Enter must not grant consent or start an AI call');
  };
  const readEarlier = async () => {
    const overflow = await evaluate(() => {
      const box = document.querySelector('.om-scroll');
      box.scrollTop = 0;
      return box.scrollHeight - box.clientHeight > 28;
    });
    if (overflow) await field('.om-jump');
    return overflow;
  };
  const atLatest = () =>
    wait(() => {
      const box = document.querySelector('.om-scroll');
      return (
        box &&
        box.scrollHeight - box.clientHeight - box.scrollTop <= 28 &&
        !document.querySelector('.om-jump')
      );
    });
  const checkText = async (name, text, area) => {
    await click(file(name, area));
    await field('.om-file-text');
    const actual = await evaluate(() => document.querySelector('.om-file-text').textContent);
    assert.equal(actual, text);
    await key('Escape', 27);
    await wait(() => !document.querySelector('.om-file-text'));
  };

  await size(1440, 930);
  await evaluate(() => {
    document.body.innerText = '분기 요약 Report 2026';
  });
  const { data } = await send('Page.printToPDF', { displayHeaderFooter: false });
  const png = await evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 40;
    canvas.getContext('2d').fillRect(2, 2, 10, 10);
    return canvas.toDataURL().split(',')[1];
  });
  await view();
  const note = { name: '회의록.md', text: '주간 보고\n미처리 15건 <b>대기</b>' };
  const image = { name: '현황.png', type: 'image/png', data: png };
  const pdf = { name: '분기 요약.pdf', type: 'application/pdf', data };
  const long = '긴 글 붙여넣기 '.repeat(300);
  await evaluate((text) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    const area = document.querySelector('.om-write textarea');
    area.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, cancelable: true, bubbles: true }),
    );
  }, long);
  await checkText('붙여넣은 텍스트.txt', long);
  await click('.om-write [aria-label="붙여넣은 텍스트.txt 삭제"]');
  await attach('pick', [{ name: 'bad.exe', text: 'unsupported' }, note, image]);
  await field('.om-image-error');
  await field('.om-write .om-thumb img');
  assert.match(
    await evaluate(() => document.querySelector('.om-image-error').innerText),
    /bad.exe/,
  );
  await checkText(note.name, note.text);
  const pdfRequests = () =>
    evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((r) => /\/(readChatPdf|pdfReader)-[\w-]+\.js$/.test(new URL(r.name).pathname))
        .map((r) => new URL(r.name).pathname),
    );
  assert.deepEqual(await pdfRequests(), [], 'PDF code loaded for a text or image attachment');
  await attach('drop', [pdf]);
  const problem = await wait(() =>
    document.querySelector('.om-write [aria-label="분기 요약.pdf 미리보기"]')
      ? 'ok'
      : document.querySelector('.om-image-error')?.innerText,
  );
  assert.equal(problem, 'ok');
  await checkText(pdf.name, '분기 요약 Report 2026');
  assert.ok((await pdfRequests()).some((path) => path.includes('/readChatPdf-')));
  for (const w of [1440, 768, 375]) {
    await size(w, 860);
    await field(file(note.name));
    await snap('attachments-' + w);
  }
  await size(1440, 930);
  await click('.om-write [aria-label="회의록.md 삭제"]');
  await readEarlier();
  if (native) await click('.om-write .om-send');
  else {
    await click('.om-write [aria-label="전송 옵션"]');
    await click('[role=menuitem]', '댓글로만 남기기');
  }
  // Saved files load only when visible. Sending must reveal the new message
  // on its own even if the reader was looking at an earlier report.
  const showSavedMessage = async () => {
    await field('.om-saved-files');
    await field(file(pdf.name, '.om-saved-files'));
    await field('.om-saved-files .om-thumb img');
    await atLatest();
  };
  await showSavedMessage();
  assert.equal(calls.length, 0);
  await send('Page.reload', { ignoreCache: true });
  await showSavedMessage();
  await checkText(pdf.name, '분기 요약 Report 2026', '.om-saved-files');
  if (native) return;
  assert.equal(store.detail(postId).comments.at(-1).fileCount, 1);
  console.log('Local save, image, PDF, mixed selection, phone/desktop, reopen OK');

  await evaluate(
    async (version, project) => {
      const post = async (path, body) => {
        const res = await fetch('/api/v1/' + path, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Office-Client': 'board',
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw Error(path + ' ' + res.status);
        return res.json();
      };
      const next = await post('ai/connect', { version });
      await post('projects/' + project + '/director-setting', {
        version: next.version,
        enabled: true,
      });
    },
    store.ai(projectId).version,
    projectId,
  );
  await send('Page.reload', { ignoreCache: true });
  await field('.om-write .om-prompt');
  const code = { name: 'sum.ts', text: 'export const add = (a:number,b:number) => a+b;' };
  await atLatest();
  await attach('paste', [code, image]);
  const consent = '.om-write .om-image-consent input';
  await field(consent);
  await atLatest();
  assert.equal(await evaluate(() => document.querySelector('.om-send').disabled), true);
  assert.equal(await evaluate(() => document.querySelector('.om-prompt').disabled), true);
  await checkConsentFocus('.om-write');
  await click(consent);
  await attach('drop', [note]);
  await field(file(note.name));
  assert.equal(
    await evaluate(() => document.querySelector('.om-image-consent input').checked),
    false,
  );
  await click(consent);
  await size(1240, 680);
  await atLatest();
  assert.ok(await readEarlier(), 'The fixture must have earlier messages to scroll to');
  // Lose one request before it reaches the test server. Only the explicit
  // reconciliation may retry it, with the original key and attachment consent.
  await evaluate(() => {
    const original = window.fetch.bind(window);
    window.directorKeys = [];
    window.fetch = (path, options) => {
      if (String(path).endsWith('/director')) {
        window.directorKeys.push(options.headers['Idempotency-Key']);
        if (window.directorKeys.length === 1) return Promise.reject(new TypeError('Offline'));
      }
      return original(path, options);
    };
  });
  await click('.om-write .om-send');
  await wait(() => document.querySelector('.om-hint')?.innerText.includes('확인 후 재시도'));
  assert.equal(calls.length, 0);
  assert.equal(await evaluate(() => document.querySelector('.om-prompt').disabled), true);
  assert.equal(await evaluate(() => document.querySelector('.om-write textarea').readOnly), true);
  assert.equal(
    await evaluate(() => document.querySelector('.om-image-consent input').checked),
    false,
  );
  await field(file(code.name));
  await click('.om-hint button', '확인 후 재시도');
  await field(file(code.name, '.om-saved-files'));
  await wait(() => document.body.innerText.includes('문서 확인 테스트 응답'));
  await atLatest();
  // A reader who scrolls back up stays there when the editor changes height.
  assert.ok(await readEarlier());
  await size(1240, 640);
  await field('.om-jump');
  assert.equal(await evaluate(() => document.querySelector('.om-scroll').scrollTop), 0);
  await click('.om-jump');
  await atLatest();
  await size(1440, 930);
  assert.equal(calls.length, 1);
  const keys = await evaluate(() => window.directorKeys);
  assert.equal(keys.length, 2);
  assert.ok(keys[0] && keys[0] === keys[1]);
  assert.deepEqual(calls[0].payload.files, [code, note]);
  assert.doesNotMatch(JSON.stringify(calls[0].payload), /Report 2026|분기 요약\.pdf/);
  assert.equal(calls[0].images.length, 1);
  console.log('Paste, Enter consent, mixed AI request, auto-follow and manual scroll OK');
  await click('.nav-start button', '새 업무 지시');
  await field('.plan-write [aria-label="파일 첨부"]');
  const examples = officeExamples();
  await attach(
    'pick',
    examples.map(({ name, data }) => ({ name, data: data.toString('base64') })),
    '.plan-write',
  );
  await field(file(examples.at(-1).name, '.plan-write'));
  for (const { name, expect } of examples) await checkText(name, expect, '.plan-write');
  assert.equal(await evaluate(() => document.querySelector('.plan-write .primary').disabled), true);
  await checkConsentFocus('.plan-write');
  await click('.plan-write .om-image-consent input');
  await click('.plan-write .primary');
  await field('.plan-log .plan-director');
  assert.deepEqual(
    calls.at(-1).payload.files,
    examples.map(({ name, expect }) => ({ name, text: expect })),
  );
  assert.equal(calls.length, 2);
  await field('.plan-log .om-file');
  assert.equal(
    await evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('주간 보고')),
    false,
  );
  console.log('Planning, DOCX, XLSX, PPTX, confirmation and preview OK');

  if (!screens) return;
  const example = store.create(randomUUID(), {
    projectId,
    mode: 'analysis',
    title: '물류센터별 주문 처리 현황',
    instruction: '오전 출고 목표를 달성한 센터와 지원이 필요한 센터를 구분해 주세요.',
  });
  while (store.tick()) {
    /* synthetic review */
  }
  await send('Page.navigate', { url: url + '?post=' + example.postId });
  await field('.om-write .om-prompt');
  await field('.om-report .report-brief');
  await wait(() => {
    const box = document.querySelector('.om-scroll');
    return box.scrollHeight - box.clientHeight - box.scrollTop <= 28;
  });
  assert.equal(
    await evaluate(() => document.querySelector('.app-version')?.textContent?.trim()),
    'v' + productVersion,
  );
  const chart = await evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 500;
    canvas.height = 340;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f4f6ff';
    ctx.fillRect(0, 0, 500, 340);
    ctx.fillStyle = '#20254c';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText('오전 출고 완료', 32, 52);
    [58, 84, 65].forEach((n, i) => {
      const y = 84 + i * 82;
      ctx.fillStyle = '#20254c';
      ctx.fillText(['A', 'B', 'C'][i], 32, y + 35);
      ctx.fillText(n + '건', 388, y + 35);
      ctx.fillStyle = ['#7b67e8', '#2377de', '#159980'][i];
      ctx.fillRect(78, y, n * 3.4, 46);
    });
    return canvas.toDataURL().split(',')[1];
  });
  const criteria = [
    '오전 출고 검수 기준',
    '정오까지 출고가 완료된 주문만 집계합니다. 취소한 주문은 제외합니다.',
    '센터별 목표 수량',
    '• A센터  60건',
    '• B센터  80건',
    '• C센터  75건',
    '목표에 미달한 센터는 부족한 건수가 많은 순서대로 지원합니다.',
  ];
  const guide = officeZip({
    'word/document.xml':
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      criteria.map((line) => '<w:p><w:r><w:t>' + line + '</w:t></w:r></w:p>').join('') +
      '</w:body></w:document>',
  });
  const name = '출고 검수 기준.docx';
  await attach('drop', [
    { ...image, data: chart },
    { name, data: guide.toString('base64') },
  ]);
  await field(file(name));
  await field('.om-write .om-thumb img');
  await fill(
    '.om-write textarea',
    '이미지 속 출고 건수와 문서의 목표를 비교해 주세요. 어느 센터부터 지원하면 좋을까요?',
  );
  assert.equal(await evaluate(() => document.querySelector('.om-send').disabled), true);
  await atLatest();
  await snap('attachments', true);
  await click(file(name));
  await field('.om-file-text');
  assert.equal(
    await evaluate(() => document.querySelector('.om-file-text').textContent),
    criteria.join('\n'),
  );
  await snap('attachment-preview', true);
  assert.equal(calls.length, 2, 'Screenshots must not send the sample files');
}

try {
  if (native) await verifyNativeDemo(attachments);
  else {
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    assert.notEqual(new URL(address).port, '3426');
    await browserTest(address + '/board', attachments);
  }
} finally {
  app.server.closeAllConnections();
  await app.close();
}
