// 마지막 웨이브 뒤에 생기는 동굴 (절차 생성). 로컬 좌표: 입구가 z=0, 안쪽이 +z, 바닥 y=0
import * as THREE from 'three';

export const CAVE_DIM = { half: 1.9, depth: 12.2, cat: 10.4, pad: 15, padZ: 7 }; // 통로 반폭, 깊이, 고양이 자리, 땅을 고르는 반경과 중심
const outer = z => z < 10 ? 1 : Math.sqrt(Math.max(0, 1 - ((z - 10) / 6.6) ** 2));
// 몸이 들어갈 수 없는 바위 부분인지
export function caveSolid(x, z) {
  if (z < -0.2 || z > 16 || Math.abs(x) > 5.6 * outer(Math.max(0, z))) return false;
  return !(Math.abs(x) < CAVE_DIM.half && z < CAVE_DIM.depth);
}
// 이 자리의 바위 높이 { top: 바깥면, ceil: 통로 천장(통로가 아니면 0) }. 동굴 밖이면 null
export function caveShape(x, z) {
  if (z < -0.2 || z > 16) return null;
  const f = outer(Math.max(0, z)); if (Math.abs(x) > 5.6 * f) return null;
  const top = Math.max(2.2, 6.2 * f * Math.sqrt(Math.max(0, 1 - (x / (6.2 * f)) ** 2))); // 가장자리도 걸어서는 못 올라가게 최소 2.2m
  return { top, ceil: caveSolid(x, z) ? 0 : 3.5 * Math.sqrt(1 - (x / 2.5) ** 2) };
}
export function buildCave(noise) {
  const P = [], C = [], I = [], A = 14, c = new THREE.Color(), dark = new THREE.Color(0x3a3a3c), rock = new THREE.Color(0x77746d), moss = new THREE.Color(0x4a5a35);
  const add = (x, y, z, inside) => {
    const n = noise(x * 0.9 + 5, z * 0.9 + y * 0.7), k = inside ? 0.22 : 0.75; const r = Math.hypot(x, y) || 1;
    const s = inside ? 1 + Math.abs(n) * k / r * 1.5 : 1 + n * k / r; // 안쪽 면은 통로를 좁히지 않게 바깥으로만 흔듦
    P.push(x * s, y * s, z + (inside ? 0 : noise(y * 0.8, x * 0.8 + z) * 0.35));
    c.copy(dark).lerp(rock, inside ? 0.25 + 0.3 * Math.abs(n) : 0.6 + 0.4 * n); if (!inside && y > 4) c.lerp(moss, 0.5 + 0.4 * n);
    C.push(c.r, c.g, c.b); return P.length / 3 - 1;
  };
  const arch = (w, h, z, inside) => Array.from({ length: A + 1 }, (_, i) => { const t = i / A * Math.PI; return add(Math.cos(t) * w, Math.sin(t) * h - (i === 0 || i === A ? 0.8 : 0), z, inside); });
  const join = (a, b) => { for (let i = 0; i < A; i++) I.push(a[i], b[i], a[i + 1], a[i + 1], b[i], b[i + 1]); };
  let prev = null; const mouth = arch(2.5, 3.5, 0, true);
  for (let z = 0; z <= 12.8; z += 1.28) { const a = z === 0 ? mouth : arch(2.5, 3.5, z, true); if (prev) join(prev, a); prev = a; }
  const end = add(0, 1.2, 13.2, true); for (let i = 0; i < A; i++) I.push(prev[i], end, prev[i + 1]); I.push(prev[A], end, prev[0]);
  const mid = arch(4.2, 4.8, -0.4, false), front = arch(6.2, 6.2, 0.3, false); join(mouth, mid); join(mid, front); prev = front;
  for (const z of [1.6, 3, 4.5, 6, 7.5, 9, 10.5, 12, 13.4, 14.8, 15.8, 16.5]) { const f = outer(z), a = arch(6.2 * f + 0.1, 6.2 * f + 0.1, z, false); join(prev, a); prev = a; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I); g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }));
}
