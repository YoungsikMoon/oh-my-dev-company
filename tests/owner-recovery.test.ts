import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../apps/server/store.ts';

// Preserve the WAL while the writer dies. The first submit committed without
// a response. The second was still in flight, with an uncommitted local edit.
test(
  '실행 프로세스 강제 종료 후 접수·미확인·미커밋을 분리하고 재실행하지 않는다',
  { timeout: 30000 },
  async () => {
    const dir = mkdtempDisposableSync(join(tmpdir(), 'wal-'));
    const file = join(dir.path, 'office.db');
    const key = randomUUID();
    const input = {
      mode: 'analysis' as const,
      projectId: 'p-demo',
      title: '복원 확인',
      instruction: '지시 본문',
    };
    const moduleUrl = new URL('../apps/server/store.ts', import.meta.url).href;
    const child = spawn(
      process.execPath,
      [
        '--experimental-strip-types',
        '--input-type=module',
        '-e',
        `
 import {Store} from ${JSON.stringify(moduleUrl)};
 import {DatabaseSync} from 'node:sqlite';
 const [file,key,options]=process.argv.slice(1), input=JSON.parse(options);
 const app=new Store(file,false);
 app.drafts('p-demo',crypto.randomUUID(),{op:'prepare',scope:{kind:'task'},revision:0,text:input.instruction,requestKey:key});
 const {postId}=app.create(key,input);
 for(let n=0;app.tick();n++)if(n>100)throw Error('too many events');
 app.drafts('p-demo',crypto.randomUUID(),{op:'prepare',scope:{kind:'comment',postId},revision:0,text:'미전송',requestKey:crypto.randomUUID()});
 const writer=new DatabaseSync(file);
 writer.exec("BEGIN IMMEDIATE;UPDATE owner_drafts SET text='미커밋';");
 process.send(postId);
 setInterval(()=>{},5000);
 `,
        file,
        key,
        JSON.stringify(input),
      ],
      { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true },
    );
    const exited = once(child, 'close');
    try {
      const [postId] = await Promise.race([
        once(child, 'message', { signal: AbortSignal.timeout(15000) }),
        exited.then(() => [null]),
      ]);
      assert.equal(typeof postId, 'string');
      assert(child.kill('SIGKILL'));
      await exited;
      const app = new Store(file, false);
      const db = new DatabaseSync(file);
      try {
        assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
        assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
        assert.equal(
          app.drafts('p-demo', randomUUID(), { op: 'read', scope: { kind: 'task' } }).text,
          undefined,
        );
        const pending = app.drafts('p-demo', randomUUID(), {
          op: 'read',
          scope: { kind: 'comment', postId },
        });
        assert.equal(pending.text, '미전송');
        assert(pending.uncertain);
        const before = app.detail(postId);
        assert(before.comments.length > 0);
        assert.equal(app.create(key, input).postId, postId);
        assert.throws(() => app.create(key, { ...input, instruction: '변경' }), {
          statusCode: 409,
        });
        assert(!app.tick());
        assert.deepEqual(app.detail(postId), before);
        assert.equal(db.prepare('SELECT count(*) n FROM posts').get()?.n, 1);
      } finally {
        db.close();
        app.close();
      }
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exited;
      dir.remove();
    }
  },
);
