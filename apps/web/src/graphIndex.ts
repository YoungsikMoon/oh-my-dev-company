// Snapshot order also determines the direction of an auxiliary chat edge.
export function indexGraph<T extends { id: string; column: number }>(nodes: readonly T[]) {
  const heights = new Map<number, number>();
  const byId = new Map<string, T>();
  const positions = new Map<string, number>();
  for (const node of nodes) {
    heights.set(node.column, (heights.get(node.column) ?? 0) + 1);
    positions.set(node.id, positions.size);
    byId.set(node.id, node);
  }
  function pair(from: string, to: string) {
    const a = byId.get(from),
      b = byId.get(to);
    if (!a || !b || a === b) return;
    return positions.get(from)! < positions.get(to)! ? [a, b] : [b, a];
  }
  return { heights, byId, pair };
}
