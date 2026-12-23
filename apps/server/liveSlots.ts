import { availableParallelism, freemem, totalmem } from 'node:os';
import type { DatabaseSync } from 'node:sqlite';
import { reject } from './projects.ts';
import { exhausted } from './codexCapacity.ts';

// Leave a CPU and up to 2 GiB for the desktop. A 512 MiB headroom per
// additional worker is an admission estimate, not an OS resource guarantee.
export function localCapacity(
  quota?: number,
  cpus = availableParallelism(),
  free = freemem(),
  total = totalmem(),
) {
  const gib = 1024 ** 3;
  const reserve = Math.min(total * 0.1, 2 * gib);
  const memory = Math.floor((free - reserve) / (gib / 2));
  const pc = Math.max(1, Math.min(cpus - 1, memory));
  return quota === undefined ? pc : Math.max(0, Math.min(pc, Math.floor(quota)));
}

type Reservation = {
  id: string;
  owner: string;
  status: string;
  seats: number;
  auto: number;
  waiting: number;
  unknown: number;
};
type Transaction = <T>(work: () => T) => T;

// Both admitting a round and granting an extra seat must read this snapshot
// and update the plan in the same BEGIN IMMEDIATE transaction. Legacy jobs
// retain their old one/two-seat reservation for the whole round.
export function pressure(db: DatabaseSync) {
  const rows = db
    .prepare(
      `
    SELECT id,status,json_extract(plan,'$.owner') owner, json_extract(settings,'$.live.auto') auto,
      CASE WHEN json_extract(settings,'$.live.auto')=1 THEN COALESCE(json_extract(plan,'$.seats'),1)
           WHEN json_extract(settings,'$.live.turns') IN (4,6) THEN 2 ELSE 1 END seats,
      COALESCE(json_extract(plan,'$.waiting'),0) waiting,
      COALESCE(json_extract(plan,'$.unknown'),0) unknown
    FROM runs WHERE closedAt IS NULL AND status!='queued' AND json_extract(settings,'$.live') IS NOT NULL
  `,
    )
    .all() as Reservation[];
  const used = rows.reduce((sum, r) => sum + r.seats, 0);
  return { rows, used };
}

export class LiveSlots {
  private db: DatabaseSync;
  private tx: Transaction;
  private capacity: () => number;
  private sleepers = new Set<() => void>();
  constructor(db: DatabaseSync, tx: Transaction, capacity: () => number) {
    this.db = db;
    this.tx = tx;
    this.capacity = capacity;
  }
  // Local releases wake immediately. Queue polling observes releases by other
  // DB connections and CPU/memory/quota changes, without a timer per worker.
  wake() {
    for (const resume of this.sleepers) resume();
  }
  private wait(signal: AbortSignal) {
    return new Promise<void>((resolve) => {
      const resume = () => {
        this.sleepers.delete(resume);
        signal.removeEventListener('abort', resume);
        resolve();
      };
      this.sleepers.add(resume);
      signal.addEventListener('abort', resume, { once: true });
      if (signal.aborted) resume();
    });
  }

  private take(id: string, owner: string) {
    return this.tx(() => {
      const limit = this.capacity();
      if (!limit) reject(exhausted, 409);
      const { rows, used } = pressure(this.db);
      const round = rows.find((r) => r.id === id && r.owner === owner);
      if (!round || round.status !== 'running' || round.unknown) reject('중단된 업무입니다.', 409);
      const waiting = rows.filter((r) => r.status === 'running' && !r.unknown && r.waiting);
      const position = round.waiting || 1 + Math.max(0, ...waiting.map((r) => r.waiting));
      // Prefer the least-served team; break ties by the oldest unserved request.
      const before = waiting.some(
        (r) => r.seats < round.seats || (r.seats === round.seats && r.waiting < position),
      );
      // Leave a planning seat for a queued job when this team already has
      // work in flight. A lone waiting team can always claim the last seat.
      const planning =
        round.seats > 0 &&
        used === limit - 1 &&
        rows.length < limit &&
        !!this.db
          .prepare(
            "SELECT 1 FROM runs WHERE closedAt IS NULL AND status='queued' AND json_extract(settings,'$.live.auto')=1 LIMIT 1",
          )
          .get();
      if (before || planning || used >= limit) {
        if (!round.waiting)
          this.db
            .prepare("UPDATE runs SET plan=json_set(plan,'$.waiting',?) WHERE id=?")
            .run(position, id);
        return false;
      }
      this.db
        .prepare("UPDATE runs SET plan=json_set(plan,'$.seats',?,'$.waiting',0) WHERE id=?")
        .run(round.seats + 1, id);
      return true;
    });
  }

  forRound(id: string, owner: string, signal: AbortSignal) {
    let reserved = true;
    let failed = false;
    return async <T>(run: () => Promise<T>): Promise<T> => {
      // The plan owns one initial seat. No waiting parent retains its seat
      // while children join. A single-seat machine can run the entire graph.
      if (!reserved) {
        while (true) {
          if (signal.aborted || failed) reject('중단된 업무입니다.', 409);
          if (this.take(id, owner)) break;
          await this.wait(signal);
        }
      }
      reserved = false;
      let unknown: unknown;
      try {
        if (signal.aborted || failed) reject('중단된 업무입니다.', 409);
        if (!this.capacity()) reject(exhausted, 409);
        return await run();
      } catch (error) {
        failed = true;
        if (error && typeof error === 'object' && 'unknown' in error && error.unknown)
          unknown = error;
        throw error;
      } finally {
        try {
          this.tx(() => {
            this.db
              .prepare(
                `UPDATE runs SET plan=json_set(plan,
              '$.seats',json_extract(plan,'$.seats')-?,
              '$.unknown',MAX(COALESCE(json_extract(plan,'$.unknown'),0),?),
              '$.waiting',CASE WHEN ? THEN 0 ELSE COALESCE(json_extract(plan,'$.waiting'),0) END)
              WHERE id=? AND closedAt IS NULL AND json_extract(plan,'$.owner')=?
                AND json_extract(plan,'$.seats')>0`,
              )
              .run(unknown ? 0 : 1, Number(!!unknown), Number(failed), id, owner);
          });
        } catch (storageError) {
          // An uncertain dispatch cannot become a definite failure just because
          // its reservation could not be recorded. The original seat remains.
          throw unknown ?? storageError;
        } finally {
          this.wake();
        }
      }
    };
  }
}
