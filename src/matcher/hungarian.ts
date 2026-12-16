// Minimum-cost assignment (Hungarian algorithm, O(n³), Jonker–Volgenant style potentials) on a
// rectangular cost matrix, with every row and column allowed to stay unmatched at `unmatchedCost`.

/** Square assignment: returns for every row the column assigned to it. */
export function solveSquare(cost: number[][]): number[] {
  const n = cost.length;
  const INF = Number.POSITIVE_INFINITY;
  const u = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(n + 1).fill(0);
  const p = new Array<number>(n + 1).fill(0); // p[j] = row matched to column j (1-based)
  const way = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(n + 1).fill(INF);
    const used = new Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = INF;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }
  const assignment = new Array<number>(n).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j] > 0) assignment[p[j] - 1] = j - 1;
  return assignment;
}

/** Rows × columns assignment where leaving a row or a column unmatched costs `unmatchedCost`.
 *  Returns [row, column] pairs; rows/columns not listed stay unmatched. */
export function assignWithUnmatched(cost: number[][], rows: number, cols: number, unmatchedCost: number): [number, number][] {
  const n = rows + cols;
  if (rows === 0 || cols === 0) return [];
  const big = unmatchedCost * 1000;
  const square: number[][] = [];
  for (let i = 0; i < n; i++) {
    const row: number[] = [];
    for (let j = 0; j < n; j++) {
      if (i < rows && j < cols) row.push(cost[i][j]);
      else if (i < rows) row.push(j - cols === i ? unmatchedCost : big); // row i left unmatched
      else if (j < cols) row.push(i - rows === j ? unmatchedCost : big); // column j left unmatched
      else row.push(0);
    }
    square.push(row);
  }
  const assignment = solveSquare(square);
  const pairs: [number, number][] = [];
  for (let i = 0; i < rows; i++) if (assignment[i] < cols) pairs.push([i, assignment[i]]);
  return pairs;
}
