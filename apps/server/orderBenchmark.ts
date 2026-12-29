// Versioned synthetic input for the existing QuickJS timing boundary.
// Only the oracle runs in Node. Never evaluate a project function here.
export const orderPreset = '@orders-v1';
type Order = { id: number; name: string; status: string; amount: number };
type Query = { status: string; q: string; page: number; size: number };

function answer(rows: Order[], query: Query) {
  const matches = rows.filter(
    (row) =>
      (!query.status || row.status === query.status) &&
      row.name.toLowerCase().includes(query.q.toLowerCase()),
  );
  const start = (query.page - 1) * query.size;
  return JSON.stringify([
    matches.length,
    matches.reduce((amount, row) => amount + row.amount, 0),
    matches.map(({ id }) => id).slice(start, start + query.size),
  ]);
}

const amount = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

// The independent functional check must use the same signature on a small,
// different input. A tautological assertion is insufficient.
export function validOrderProbe(args: unknown[], expected: unknown) {
  if (args.length !== 2 || !Array.isArray(args[0]) || args[0].length > 10) return false;
  const rows = args[0];
  if (
    !rows.every(
      (row) =>
        amount(row?.id) &&
        amount(row.amount) &&
        typeof row.name === 'string' &&
        typeof row.status === 'string',
    )
  )
    return false;
  const query = args[1] as Query | null;
  if (
    !query ||
    typeof query.q !== 'string' ||
    typeof query.status !== 'string' ||
    !amount(query.page) ||
    query.page < 1 ||
    !amount(query.size) ||
    query.size < 1
  )
    return false;
  return expected === answer(rows, query);
}

export function orderBenchmark() {
  const rows: Order[] = Array.from({ length: 233 }, (_, i) => ({
    id: 1000 + ((i * 97) % 233),
    name: ['Alpha 책상', 'BETA 의자', 'alpha 스탠드', '서랍장'][i % 4],
    status: ['paid', 'pending', 'cancelled'][i % 3],
    amount: i % 11 === 0 ? 0 : (((i * 193) % 450) + 1) * 100,
  }));
  const queries: Query[] = [
    { status: 'paid', q: '', page: 2, size: 9 },
    { status: '', q: 'aLPHa', page: 1, size: 7 },
    { status: 'pending', q: '책상', page: 2, size: 5 },
    { status: '', q: '', page: 12, size: 20 },
    { status: 'cancelled', q: '책꽂이', page: 1, size: 6 },
  ];
  return {
    args: [rows, queries],
    description: `합성 주문 ${rows.length}건 · 검색 조건 ${queries.length}개`,
    expected: JSON.stringify(queries.map((query) => answer(rows, query))),
  };
}
