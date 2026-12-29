// Public, synthetic benchmark inputs only. Neither candidate executes in Node.
export const criterion = 'orders.ts summary(@orders-v1) 실행 시간 20% 단축';
export const path = 'orders.ts';
export const probe = {
  name: '빈 목록의 합계와 ID 목록',
  expression: `load("orders.ts").summary([],{"status":"paid","q":"","page":1,"size":10}) === "[0,0,[]]"`,
};
const signature = `type Order = { id: number; amount: number; name: string; status: string };
type Query = { status: string; q: string; page: number; size: number };
export function summary(orders: readonly Order[], query: Query) {`;
// A typical three-pass UI computes each widget from a fresh filtered list.
export const original = [
  {
    path,
    text: `${signature}
  const matches = (r: Order) => (!query.status || r.status === query.status)
    && r.name.toLowerCase().includes(query.q.toLowerCase());
  const count = orders.filter(matches).length;
  const total = orders.filter(matches).reduce((sum, order) => sum + order.amount, 0);
  const offset = (query.page-1)*query.size;
  const ids = orders.filter(matches).slice(offset, offset + query.size).map(x=>x.id);
  return JSON.stringify([count,total,ids]);
}`,
  },
];
// Compute all three values from a single scan without modifying the dataset.
export const candidate = [
  {
    path,
    text: `${signature}
  const q=query.q.toLowerCase(), offset=(query.page-1)*query.size;
  const ids:number[]=[];
  let count=0,total=0;
  for(let i=0;i<orders.length;i++){
    const order=orders[i];
    if(query.status && query.status!==order.status) continue;
    if(q && !order.name.toLowerCase().includes(q)) continue;
    if(count>=offset && ids.length<query.size) ids.push(order.id);
    total+=order.amount;
    count++;
  }
  return JSON.stringify([count,total,ids]);
}`,
  },
];
