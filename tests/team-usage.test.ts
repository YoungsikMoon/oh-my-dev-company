import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { teamUsage, debitTeam, reserveTeam, recordTeamReply } from '../apps/server/teamUsage.ts';
import { dailyStatus } from '../apps/web/src/dailyStatus.ts';

const schema = readFileSync(
  new URL('../packages/contracts/team-usage.sql', import.meta.url),
  'utf8',
);
function tx<T>(db: DatabaseSync, work: () => T) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
function sample() {
  const path = join(tmpdir(), randomUUID() + '.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE projects(id TEXT PRIMARY KEY); CREATE TABLE posts(id TEXT PRIMARY KEY,projectId TEXT); CREATE TABLE runs(id TEXT PRIMARY KEY,postId TEXT,status TEXT DEFAULT 'running',closedAt TEXT,plan TEXT DEFAULT '{}');
    INSERT INTO projects VALUES ('p'),('q'); INSERT INTO posts VALUES ('p1','p'),('p2','p'),('q1','q');
    INSERT INTO runs(id,postId) VALUES ('a','p1'),('b','p2'),('c','q1')`);
  db.exec(schema);
  db.exec(schema);
  return { db, path };
}
const choice = { version: 1, auto: true as const, turns: 8 };

test('일일 팀 한도는 80% 경고와 QA 잔량 부족, 무제한, 집계 누락을 구분한다', () => {
  const sample = { calls: 8, held: 0, day: '2026-01-02', tokens: 4, replies: 7, known: 6 };
  assert.equal(dailyStatus(sample, 0)?.warning, false);
  assert.equal(dailyStatus(sample, 11)?.warning, false);
  const constrained = dailyStatus(sample, 11, 12)!;
  assert.equal(constrained.warning, true);
  assert.equal(constrained.blocked, false);
  assert.match(constrained.text, /현재 최대 3회.*QA 후 자동 보완.*6회/);
  assert.doesNotMatch(constrained.text, /80%/);

  assert.equal(dailyStatus({ ...sample, held: 1 }, 11)?.blocked, true);
  const almost = dailyStatus({ ...sample, calls: 16 }, 20)!;
  assert.equal(almost.warning, true);
  assert.equal(almost.blocked, false);
  for (const held of [0, 1, 2]) {
    const locked = dailyStatus({ ...sample, held }, 10)!;
    assert.equal(locked.blocked, true);
    assert(locked.text.includes('잔여 ' + (2 - held) + '회 · 새 업무 시작 불가'));
    assert.doesNotMatch(locked.text, /추가로|회 가능/);
  }
  assert.match(dailyStatus(sample, 11)!.text, /추가로 3회 가능/);
  assert.match(dailyStatus(sample, 8)!.text, /한도 도달/);
  assert.match(dailyStatus(sample, 11)!.detail, /응답 미확인 1회.*토큰 미확인 2회/);
  assert.equal(dailyStatus(undefined, 12), undefined);
});

test('프로젝트별 동시 회차·중복 차감 및 업무 삭제 뒤 재시작에도 실팀 호출을 보호한다', () => {
  const { db, path } = sample();
  const peer = new DatabaseSync(path);
  try {
    assert.equal(
      tx(db, () => reserveTeam(db, 'p', 'a', choice, 11)),
      8,
    );
    assert.throws(() => tx(peer, () => reserveTeam(peer, 'p', 'a', choice, 11)), /중복/);
    assert.equal(
      tx(peer, () => reserveTeam(peer, 'p', 'b', choice, 11)),
      3,
    );
    assert.equal(
      tx(db, () => reserveTeam(db, 'q', 'c', choice, 5)),
      5,
    );
    assert.throws(() => tx(db, () => debitTeam(db, 'q', 'b', 1, 5)), /중복/);
    const first = tx(db, () => debitTeam(db, 'p', 'a', 1, 11));
    assert.throws(() => tx(peer, () => debitTeam(peer, 'p', 'a', 1, 11)), /중복/);
    assert.throws(() => tx(peer, () => debitTeam(peer, 'p', 'a', 3, 11)), /중복/);
    tx(peer, () => debitTeam(peer, 'p', 'b', 1, 11));
    tx(db, () => recordTeamReply(db, 'p', first, undefined));
    assert.equal(teamUsage(peer, 'p').held, 9);
    assert.equal(teamUsage(peer, 'q').calls, 0);
    db.exec(
      "DELETE FROM runs WHERE postId='p1';DELETE FROM posts WHERE id='p1'; UPDATE runs SET status='reconciling' WHERE id='b'",
    );
  } finally {
    peer.close();
    db.close();
  }
  const again = new DatabaseSync(path);
  try {
    const { calls, held, known, replies } = teamUsage(again, 'p');
    assert.deepEqual({ calls, held, known, replies }, { calls: 2, held: 0, known: 0, replies: 1 });
  } finally {
    again.close();
  }
});

test('한국 자정 뒤에는 남은 QA 회수를 다시 확보하고 날짜가 바뀐 뒤 온 응답은 처음 날에만 합산한다', () => {
  const { db } = sample();
  try {
    tx(db, () => reserveTeam(db, 'p', 'a', choice, 5));
    const today = tx(db, () => debitTeam(db, 'p', 'a', 1, 5));
    assert.equal(today, new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10));
    db.exec(
      "UPDATE runs SET plan=json_set(plan,'$.daily.day','2000-01-01') WHERE id='a';UPDATE project_team_usage SET day='2000-01-01'",
    );
    assert.equal(teamUsage(db, 'p').calls, 0);
    tx(db, () => reserveTeam(db, 'p', 'b', choice, 5));
    assert.throws(() => tx(db, () => debitTeam(db, 'p', 'a', 2, 5)), /일일 팀 호출 한도/);
    assert.equal(teamUsage(db, 'p').calls, 0);
    db.exec("UPDATE runs SET status='failed' WHERE id='b'");
    tx(db, () => debitTeam(db, 'p', 'a', 2, 5));
    tx(db, () => recordTeamReply(db, 'p', '2000-01-01', 50));
    assert.equal(teamUsage(db, 'p').calls, 1);
    assert.equal(teamUsage(db, 'p').tokens, 0);
    assert.equal(teamUsage(db, 'p').held, 3);
    assert.equal(
      db.prepare("SELECT tokens FROM project_team_usage WHERE day='2000-01-01'").get()?.tokens,
      50,
    );
  } finally {
    db.close();
  }
});
