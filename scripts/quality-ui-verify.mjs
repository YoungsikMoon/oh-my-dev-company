// npm.cmd run qa -- scripts/quality-ui-verify.mjs [--screens]
// Synthetic event history in a disposable demo. No provider or project access.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createOffice } from '../apps/server/server.ts';
import { browserTest } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

const qa = process.env.OMDC_QA_DIR;
const database = join(qa, 'quality.sqlite');
const { app, store } = createOffice({
  database,
  seed: false,
  demo: true,
  interval: 0,
  dist: join(root, 'dist'),
  inventoryHome: process.cwd(),
  runner: () => assert.fail('no live provider'),
});
const captures = new Map();
function seed() {
  const db = new DatabaseSync(database);
  try {
    const p = store.projects().find((p) => p.id === 'p-demo');
    const board = p.boards[0];
    const origin = Date.now() - 360000;
    for (let i = 1; i <= 3; i++) {
      const id = 'sample-' + i;
      const created = new Date(origin + i * 60000).toISOString(),
        closed = new Date(origin + i * 60000 + 48000).toISOString();
      db.prepare(
        "INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt) VALUES(?,?,?,?,'demo','analysis',?,?)",
      ).run(id, p.id, board.id, 'OMDC · QA #' + i, created, closed);
      const members = ['dev', 'qa'].map((role) => ({
        role,
        name: role === 'dev' ? 'Ada' : 'Grace',
        projectId: p.id,
        id: role,
      }));
      db.prepare(
        "INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings) VALUES(?,?,1,'demo','analysis','succeeded',?,?,?)",
      ).run(id, id, created, closed, JSON.stringify({ live: {}, members }));
      db.prepare(
        "INSERT INTO comments(id,postId,runId,kind,body,createdAt) VALUES(?,?,?,'report','demo',?)",
      ).run(id, id, id, closed);
      if (i !== 1) db.prepare('INSERT INTO task_completion VALUES(?,?,1)').run(id, closed);
      let seq = 0;
      const emit = (kind, payload) =>
        db
          .prepare(
            'INSERT INTO events(postId,runId,seq,kind,createdAt,payload) VALUES(?,?,?,?,?,?)',
          )
          .run(
            id,
            id,
            ++seq,
            kind,
            new Date(origin + i * 60000 + seq * 2500).toISOString(),
            JSON.stringify(payload),
          );
      const turn = (node, role, verdict, reworkOf) => {
        emit('task.assigned', { add: [{ id: node }], reworkOf });
        emit('attempt.started', { attempt: { node, id: node, role } });
        emit('attempt.finished', {
          finish: node,
          execution: { node, model: 'Codex · Demo', confirmed: true, tokens: 512 * i + seq * 3 },
          changes: { [node]: verdict },
        });
      };
      turn('D', 'dev', 'passed');
      if (i === 2) {
        turn('Q', 'qa', 'changes_requested');
        turn('D2', 'dev', 'passed', 'D');
      }
      turn(i === 2 ? 'Q2' : 'Q', 'qa', 'passed');
      emit('round.closed', {
        report: {
          brief: {
            review: 'passed',
            checks: [{ status: 'passed' }, { status: i === 1 ? 'unverified' : 'passed' }],
          },
        },
      });
    }
  } finally {
    db.close();
  }
}
try {
  seed();
  const base = await app.listen({ host: '127.0.0.1', port: 0 });
  for (const language of ['ko', 'en']) {
    await browserTest(
      base + '/board?owner=overview&project=p-demo',
      async function quality({ url, send, size, wait, click, evaluate, field }) {
        await send('Page.addScriptToEvaluateOnNewDocument', {
          source: `localStorage.setItem("office.language.v1",JSON.stringify({display:"${language}",ai:"display"}));localStorage.setItem("office.theme","${language === 'ko' ? 'light' : 'dark'}");`,
        });
        await size(1440, 950);
        await send('Page.navigate', { url });
        await click('.owner-quality > summary');
        await field('.owner-quality table');
        await wait(() => document.querySelector('.owner-quality dl').textContent.includes('67%'));
        const lang = await evaluate(
          () => document.querySelector('.owner-quality > summary').innerText,
        );
        assert.match(lang, language === 'ko' ? /업무 품질/ : /Quality/);
        await evaluate(async () => {
          await document.fonts.ready;
        });
        const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 94 });
        captures.set(language, Buffer.from(data, 'base64'));
        await evaluate(() => {
          const select = document.querySelector('.owner-quality select:last-of-type');
          select.selectedIndex = 1;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await wait(() =>
          document.querySelector('.owner-quality table').textContent.includes('4 / 4'),
        );
        await size(390, 800);
        await click('.owner-quality details summary');
        await field('.owner-quality li button');
        assert.ok(
          await evaluate(() =>
            [
              ...document.querySelectorAll(
                '.owner-quality, .owner-quality table, .owner-quality li button',
              ),
            ].every((x) => x.scrollWidth <= x.clientWidth + 2),
          ),
        );
        await click('.owner-quality li button');
        await wait(() => new URLSearchParams(location.search).get('post')?.startsWith('sample-'));
      },
    );
  }
  if (process.argv.includes('--screens'))
    for (const [lang, data] of captures)
      writeFileSync(join(root, 'docs/images/quality-' + lang + '-140.jpg'), data);
} finally {
  await app.close();
}
