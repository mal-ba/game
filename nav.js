// 귀신 길찾기: 집마다 격자(0.25m)를 여백까지 넓혀 두고, 플레이어까지의 비용장을 만들어 문으로 돌아 들어가게 함
// 좌표는 집 로컬 (모델 좌표, 미터). 몸 반경 R 별로 '설 수 있는 칸'이 달라서 큰 보스는 문을 못 지나 밖에서 기다림
const EXTRA = 20; // json 격자 바깥으로 더 넓히는 칸 수 (5m)
const DIRS = [[1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10], [1, 1, 14], [1, -1, 14], [-1, 1, 14], [-1, -1, 14]];
const INF = 1e9;

export function createNavGrid(g) {
  const nx = g.nx + EXTRA * 2, nz = g.nz + EXTRA * 2, cell = g.cell, x0 = g.x0 - EXTRA * cell, z0 = g.z0 - EXTRA * cell, n = nx * nz;
  const wall = new Uint8Array(n), clear = new Float32Array(n).fill(INF);
  const near = 18; // 이 칸 수까지만 벽과의 거리를 정확히 계산 (4.5m, 가장 큰 보스 반경 4m보다 큼)
  for (let k = 0; k < g.nz; k++) for (let i = 0; i < g.nx; i++) if (g.flags[k * g.nx + i] & 1) wall[(k + EXTRA) * nx + i + EXTRA] = 1;
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    const c = k * nx + i; if (!wall[c]) continue;
    clear[c] = 0;
    // 사방이 벽인 칸은 가장 가까운 벽이 될 수 없으니 건너뜀
    if (wall[c - 1] && wall[c + 1] && wall[c - nx] && wall[c + nx]) continue;
    for (let dk = -near; dk <= near; dk++) for (let di = -near; di <= near; di++) {
      const a = i + di, b = k + dk; if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
      const d = Math.hypot(Math.max(0, Math.abs(di) - 0.5), Math.max(0, Math.abs(dk) - 0.5)) * cell, t = b * nx + a;
      if (d < clear[t]) clear[t] = d;
    }
  }
  const masks = new Map();
  // 몸 반경 R 로 설 수 있고, 바깥과 이어진 칸 (밀폐된 틈은 제외)
  function mask(R) {
    let m = masks.get(R); if (m) return m;
    m = new Uint8Array(n); const st = [];
    const add = c => { if (!m[c] && clear[c] >= R) { m[c] = 1; st.push(c); } };
    for (let i = 0; i < nx; i++) { add(i); add((nz - 1) * nx + i); }
    for (let k = 0; k < nz; k++) { add(k * nx); add(k * nx + nx - 1); }
    while (st.length) {
      const c = st.pop(), i = c % nx, k = (c / nx) | 0;
      if (i > 0) add(c - 1); if (i < nx - 1) add(c + 1); if (k > 0) add(c - nx); if (k < nz - 1) add(c + nx);
    }
    masks.set(R, m); return m;
  }
  const cellAt = (x, z) => { const i = Math.floor((x - x0) / cell), k = Math.floor((z - z0) / cell); return i < 0 || k < 0 || i >= nx || k >= nz ? -1 : k * nx + i; };
  const cx = c => x0 + (c % nx + 0.5) * cell, cz = c => z0 + (((c / nx) | 0) + 0.5) * cell;
  const free = (m, x, z) => { const c = cellAt(x, z); return c < 0 || m[c] === 1; };
  function lineFree(m, ax, az, bx, bz) {
    const L = Math.hypot(bx - ax, bz - az), s = Math.max(1, Math.ceil(L / 0.1));
    for (let q = 1; q <= s; q++) if (!free(m, ax + (bx - ax) * q / s, az + (bz - az) * q / s)) return false;
    return true;
  }
  // c 에서 벽을 넘지 않고 가장 가까운 설 수 있는 칸 (벽 너머 칸을 고르지 않게 BFS). 없으면 직선거리로 가장 가까운 칸
  function nearestFree(m, c) {
    if (m[c]) return c;
    const seen = new Uint8Array(n), q = [c]; seen[c] = 1;
    for (let h = 0; h < q.length; h++) {
      const a = q[h]; if (m[a]) return a;
      const i = a % nx, k = (a / nx) | 0;
      for (let d = 0; d < 4; d++) {
        const u = i + DIRS[d][0], v = k + DIRS[d][1]; if (u < 0 || v < 0 || u >= nx || v >= nz) continue;
        const b = v * nx + u; if (!seen[b] && !wall[b]) { seen[b] = 1; q.push(b); }
      }
    }
    let best = -1, bd = INF; const ci = c % nx, ck = (c / nx) | 0;
    for (let b = 0; b < n; b++) if (m[b]) { const d = (b % nx - ci) ** 2 + (((b / nx) | 0) - ck) ** 2; if (d < bd) { bd = d; best = b; } }
    return best;
  }
  // 목표 (tx,tz) 까지의 비용장. 목표가 격자 밖이면 그쪽을 보는 가장자리에서 시작
  function field(m, tx, tz) {
    const cost = new Int32Array(n).fill(INF), buckets = [], tc = cellAt(tx, tz);
    const push = (c, v) => { if (v < cost[c]) { cost[c] = v; (buckets[v] || (buckets[v] = [])).push(c); } };
    if (tc >= 0) { const s = nearestFree(m, tc); if (s >= 0) push(s, 0); }
    else {
      const x1 = x0 + nx * cell, z1 = z0 + nz * cell, seeds = [];
      if (tx < x0) for (let k = 0; k < nz; k++) seeds.push(k * nx);
      if (tx >= x1) for (let k = 0; k < nz; k++) seeds.push(k * nx + nx - 1);
      if (tz < z0) for (let i = 0; i < nx; i++) seeds.push(i);
      if (tz >= z1) for (let i = 0; i < nx; i++) seeds.push((nz - 1) * nx + i);
      const ds = seeds.map(c => Math.hypot(cx(c) - tx, cz(c) - tz)); let min = INF; for (const d of ds) min = Math.min(min, d);
      seeds.forEach((c, q) => { if (m[c]) push(c, Math.round((ds[q] - min) / cell * 10)); });
    }
    for (let v = 0; v < buckets.length; v++) {
      const b = buckets[v]; if (!b) continue;
      for (let h = 0; h < b.length; h++) {
        const c = b[h]; if (cost[c] !== v) continue;
        const i = c % nx, k = (c / nx) | 0;
        for (const [di, dk, w] of DIRS) {
          const u = i + di, t = k + dk; if (u < 0 || t < 0 || u >= nx || t >= nz) continue;
          const o = t * nx + u; if (!m[o] || (di && dk && !(m[c + di] && m[c + dk * nx]))) continue; // 모서리 대각선 금지
          push(o, v + (clear[o] < 0.8 ? w * 2 : w)); // 벽에 바짝 붙는 길은 비싸게 → 통로 가운데로
        }
      }
      buckets[v] = null;
    }
    return cost;
  }
  // 비용장을 따라 내려가며 곧장 갈 수 있는 가장 먼 칸. 이미 목표 칸이면 null
  function follow(m, cost, x, z) {
    let c = cellAt(x, z), best = null; if (c < 0 || cost[c] >= INF) return null;
    for (let s = 0; s < 16; s++) {
      const i = c % nx, k = (c / nx) | 0; let nb = -1, nv = cost[c];
      for (const [di, dk] of DIRS) {
        const u = i + di, t = k + dk; if (u < 0 || t < 0 || u >= nx || t >= nz) continue;
        const o = t * nx + u; if (cost[o] < nv && !(di && dk && !(m[c + di] && m[c + dk * nx]))) { nv = cost[o]; nb = o; }
      }
      if (nb < 0 || (best && !lineFree(m, x, z, cx(nb), cz(nb)))) break;
      c = nb; best = [cx(c), cz(c)];
    }
    return best;
  }
  return { mask, cellAt, cx, cz, free, lineFree, nearestFree, field, follow };
}
