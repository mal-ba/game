import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { settings, freshSettings, saveSettings, DIFFICULTY, QUALITY, PAD_NAMES, keyName } from './settings.js';
import { input, initInput, pollInput, showTouch, rumble, clearInput, resetToggles, setPadListener, getPad, touchActive } from './input.js';
import * as menu from './menu.js';
import { createKnight } from './knight.js?v=1';
import { buildCave, caveShape, CAVE_DIM } from './cave.js?v=2';
import { createEnding } from './ending.js?v=1';
import { createNavGrid, placeShelves } from './nav.js?v=2';
import { initMusic, setMusicMode, setMusicVolume, updateMusic, speak, stopSpeech } from './music.js';

const IS_TOUCH = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches);
if (freshSettings && IS_TOUCH) { settings.quality = 'low'; saveSettings(); }

// ───────────────────────── 설정 ─────────────────────────
const CFG = {
  waves: 18,
  playerHP: 100,
  stamina: 140,
  walk: 5.5, sprint: 9.5, jumpV: 6.2, gravity: 20, eye: 1.7,
  slide: { v0: 15.5, v1: 10, dur: 0.6, cd: 0.5, sta: 20, drop: 0.8 }, // 슬라이딩: 시작·끝 속도, 시간, 끝난 뒤 대기, 스태미나, 카메라 낮아지는 높이
  sprintDrain: 22, jumpCost: 15, staRegen: 18, staDelay: 0.8, exhaustedUntil: 25,
  heal: 35, // heal: 집 안 구급상자 회복량
  dmg: 28, headMul: 2.5, range: 300,
  arenaR: 260,
  // 보스 (모델: 할로우 매트론). size는 일반 귀신 평균 크기(1.22) 대비 배율, hp/dmg/speed는 그 웨이브 일반 귀신 대비
  normalScale: 1.22,
  bossMid: { size: 2, hp: 8, dmg: 2.2, speed: 0.95 },        // 6·12 웨이브 중간보스: 일반의 2배
  bossFinal: { size: 2 * 2.5, hp: 12, dmg: 2.8, speed: 0.8 }, // 18 웨이브 최종보스: 중간보스의 2.5배
};
// 총기. low: 이 발수부터 재장전 안내, drop: 귀신이 탄약을 떨어뜨릴 확률
// 샷건 한 발 = AK 데미지 × dmgMul 을 pellets 개로 나눔. 산탄이 퍼져서 멀면 덜 맞고, 옆 귀신도 맞음. spread: 퍼짐 반각(라디안)
const GUNS = {
  gun: { name: 'AK-47', mag: 30, start: 150, max: 300, reload: 2.3, interval: 0.1, low: 7, drop: 0.55, near: 25, min: 0.2 },
  shotgun: { name: '샷건', mag: 5, start: 10, max: 30, reload: 2.6, interval: 0.75, low: 1, drop: 0.35, dropN: [2, 4], dropBoss: 12, // dropN: 한 번에 떨어지는 발수
    dmgMul: 2.5, pellets: 10, spread: 0.06, adsSpread: 0.042, range: 90, near: 10, min: 0.1, bodyR: 0.7 }, // bodyR: 귀신 몸을 원으로 봤을 때 반경 (멀리서 산탄이 몇 개나 맞을지 어림)
};
// 거리 반비례 대미지: near(m)까지는 100%, 그 뒤로 near/거리 (두 배 멀면 절반), 최소 min
const falloff = (gun, d) => Math.max(GUNS[gun].min, Math.min(1, GUNS[gun].near / d));
const WEAPONS = ['gun', 'katana', 'shotgun'], WEAPON_NAME = { gun: 'AK-47', katana: '카타나', shotgun: '샷건' }; // 순서 = 숫자키 1·2·3
const SHELF = { count: { villa: 3, apt: 4 }, height: 1.9, chance: 0.4, shells: [2, 4] }; // 집 선반: 웨이브마다 선반 하나당 chance 확률로 샷건 탄약
// 동료 기사: wave 웨이브를 깨면 무작위 집 안에 나타남. 체력 무한(귀신은 플레이어만 노림), 탄약 무한
// range: 이 거리 안의 귀신을 공격, cd: 공격 간격, dmg: 한 번 대미지 (총은 거리에 반비례해 줄어듦)
const ALLY = {
  wave: 6, walk: 3, run: 8.5, sprint: 12,
  gun: { range: 45, cd: 0.22, dmg: 17, acc: 0.8 }, shotgun: { range: 18, cd: 1.05, dmg: 85, acc: 1 }, katana: { range: 16, cd: 0.95, dmg: 50 },
};
// 보스 스킬 '파동': 떠올랐다가(windup초) 땅을 내리치면 고리 모양 파동이 퍼짐. 고리가 지나는 순간 발이 clear(m)보다 높으면 피함
// cd: 다음 사용까지 최소~최대 초, dmg: 보스 공격력 대비, gap: 보스가 여럿이어도 이 간격(초)보다 자주 안 나옴
const SHOCK = { windup: 1.1, cd: [6, 10], gap: 2.5, speed: 14, range: { mid: 32, final: 42 }, dmg: 0.7, clear: 0.25 };
// 웨이브별 괴물 스탯: 갈수록 체력↑ 속도↑
const waveStats = (w) => ({
  count: 5 + w * 2,
  maxAlive: Math.min(8 + w, 22),
  hp: 50 + (w - 1) * 22,
  speed: 3.4 + (w - 1) * 0.34,
  dmg: 8 + w * 0.7,
  boss: w === 18 ? 'final' : w % 6 === 0 ? 'mid' : false,
  blink: w >= 7, // 7웨이브부터 가까운 거리에서도 순간이동
});

// ───────────────────────── 노이즈 / 지형 ─────────────────────────
function hash(x, z) {
  let h = (x * 374761393 + z * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
function fbm(x, z, oct = 5) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x * f, z * f); f *= 2.03; a *= 0.5; }
  return s;
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function heightRaw(x, z) {
  const r = Math.hypot(x, z);
  let h = fbm(x * 0.008 + 3.1, z * 0.008 - 7.7) * 22 + fbm(x * 0.035, z * 0.035, 3) * 2.2;
  const ridge = 1 - Math.abs(fbm(x * 0.005 - 11, z * 0.005 + 5, 4));
  const m = smooth(140, 430, r);
  h += m * m * (80 + 110 * ridge);
  // 시작 지점 주변은 조금 평평하게
  h *= 0.35 + 0.65 * smooth(0, 40, r);
  return h;
}

// ── 집 5채: 시작 지점을 둘러싸게 흩어 놓고, 가장 평평한 자리를 골라 터를 고름 ──
// r: 바닥 외곽을 덮는 반경(m). 정문(모델 -Z)이 맵 중앙을 보게 회전
const HOUSE_KINDS = { villa: { r: 8.2 }, apt: { r: 21.5 } };
const HOUSES = (() => {
  const order = ['villa', 'apt', 'villa', 'apt', 'villa'], out = [];
  order.forEach((kind, i) => {
    const R = HOUSE_KINDS[kind].r; let best = null;
    for (let k = 0; k < 60; k++) {
      const a = (i / order.length) * Math.PI * 2 + 0.4 + (hash(i * 31 + k, 7) - 0.5) * 0.8;
      const r = 55 + R + hash(k * 3 + 1, i * 13 + 3) * 70;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (out.some(o => Math.hypot(o.x - x, o.z - z) < o.r + R + 30)) continue;
      let lo = Infinity, hi = -Infinity;
      for (let u = -1; u <= 1; u += 0.5) for (let v = -1; v <= 1; v += 0.5) { const h = heightRaw(x + u * R, z + v * R); lo = Math.min(lo, h); hi = Math.max(hi, h); }
      const score = hi - lo;
      if (!best || score < best.score) best = { x, z, score };
    }
    const y = heightRaw(best.x, best.z), yaw = Math.atan2(best.x, best.z);
    out.push({ kind, x: best.x, z: best.z, y, r: R, yaw, c: Math.cos(yaw), s: Math.sin(yaw), g: null, mesh: null });
  });
  return out;
})();
let HOME = null; // 엔딩 집터 { x, z, y, r }. 엔딩 동안만 땅을 평평하게
let CAVE = null; // 엔딩 동굴 { x, z, y, c, s, px, pz(땅을 고른 원의 중심), mesh, cat, hidden, verts }
function heightAt(x, z) {
  let h = heightRaw(x, z);
  if (CAVE) { const d = Math.hypot(x - CAVE.px, z - CAVE.pz), r = CAVE_DIM.pad; if (d < r + 14) h += (CAVE.y - h) * (1 - smooth(r, r + 14, d)); }
  if (HOME) { const d = Math.hypot(x - HOME.x, z - HOME.z); if (d < HOME.r + 14) h += (HOME.y - h) * (1 - smooth(HOME.r, HOME.r + 14, d)); }
  for (const H of HOUSES) {
    const d = Math.hypot(x - H.x, z - H.z);
    if (d < H.r + 14) h += (H.y - h) * (1 - smooth(H.r + 1.5, H.r + 14, d));
  }
  return h;
}
// 집 격자 (tools/bake_house.py 가 만든 json): floor/top/ceil = cm (ceil: 지붕 밑면, -100 = 지붕 없음), flags 1 = 벽, 2 = 실내, 4 = 선반 (몸은 막고 총알은 통과, 실행 중 표시)
function houseCellOf(H, x, z) {
  const g = H.g; if (!g) return -1;
  const dx = x - H.x, dz = z - H.z; if (dx * dx + dz * dz > (H.r + 3) * (H.r + 3)) return -1;
  const lx = dx * H.c - dz * H.s, lz = dx * H.s + dz * H.c; // 월드 → 집 로컬 (rotation.y = yaw 의 역)
  const ci = Math.floor((lx - g.x0) / g.cell), ck = Math.floor((lz - g.z0) / g.cell);
  return ci < 0 || ck < 0 || ci >= g.nx || ck >= g.nz ? -1 : ck * g.nx + ci;
}
function groundAt(x, z) { // 지형 + 집 바닥·계단
  let h = heightAt(x, z);
  for (const H of HOUSES) { const i = houseCellOf(H, x, z); if (i >= 0 && H.g.floor[i] >= 0) h = Math.max(h, H.y + H.g.floor[i] / 100); }
  return h;
}
function indoorAt(x, z) { for (const H of HOUSES) { const i = houseCellOf(H, x, z); if (i >= 0 && (H.g.flags[i] & 2)) return H; } return null; }
// 발 높이 feet 로 (x,z)에 설 수 없는지: 벽이거나 0.5m 넘는 턱 (점프하면 넘을 수 있음)
const HEAD = 1.8, LEDGE = 0.5; // 플레이어 키, 지붕·벽 위로 올라설 수 있는 턱
function houseBlocked(x, z, feet) {
  const cv = CAVE && caveShape(...toLocal(CAVE, x, z));
  if (cv && feet < CAVE.y + cv.top - LEDGE && (!cv.ceil || feet + HEAD > CAVE.y + cv.ceil + LEDGE)) return true;
  for (const H of HOUSES) {
    const i = houseCellOf(H, x, z); if (i < 0) continue; const g = H.g;
    if ((g.flags[i] & 5) && feet < H.y + g.top[i] / 100 - LEDGE) return true;
    if (g.ceil[i] > 0 && feet < H.y + g.top[i] / 100 - LEDGE && feet + HEAD > H.y + g.ceil[i] / 100 + LEDGE) return true; // 지붕 옆면. 살짝 닿는 정도는 resolveY 가 아래로 눌러 줌
    if (g.floor[i] >= 0 && H.y + g.floor[i] / 100 - feet > 0.5) return true;
  }
  for (const d of doors) if (doorShut(d) && Math.abs(x - d.wx) + Math.abs(z - d.wz) < 4 && feet < d.H.y + d.y + d.h && feet + HEAD > d.H.y + d.y) {
    const [lx, lz] = toLocal(d.H, x, z); if (Math.abs(lx - d.x) < d.w / 2 && Math.abs(lz - d.z) < 0.1) return true;
  }
  return false;
}
const BODY = [[0, 0], [0.28, 0], [-0.28, 0], [0, 0.28], [0, -0.28]];
function bodyBlocked(x, z, feet) { for (const [ox, oz] of BODY) if (houseBlocked(x + ox, z + oz, feet)) return true; return false; }
function pathBlocked(x0, z0, x1, z1, feet, test = bodyBlocked) { // 빠르게 움직여도 얇은 벽을 뚫지 않게 0.12m 간격으로 검사
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.12));
  for (let k = 1; k <= n; k++) if (test(x0 + (x1 - x0) * k / n, z0 + (z1 - z0) * k / n, feet)) return true;
  return false;
}
// 발 높이를 from → to 로 옮길 때 실제로 설 수 있는 높이. 지붕은 위에서는 바닥, 아래에서는 천장
// 몸 둘레까지 보므로 지붕 끝에 걸친 채 벽 속으로 떨어지지 않음
function resolveY(x, z, from, to) {
  let lo = groundAt(x, z), hi = Infinity;
  if (CAVE) for (const [ox, oz] of BODY) {
    const cv = caveShape(...toLocal(CAVE, x + ox, z + oz)); if (!cv) continue;
    if (from >= CAVE.y + cv.top - LEDGE) lo = Math.max(lo, CAVE.y + cv.top); else if (cv.ceil) hi = Math.min(hi, CAVE.y + cv.ceil - HEAD);
  }
  let perch = null; // 밟고 선 바위
  if (!SBX()?.fly) for (const t of propsNear(x, z, 0.4)) {
    if (t.type === 'pines' || Math.hypot(x - t.x, z - t.z) >= t.r + 0.4) continue;
    const top = propTop(t, x, z); if (from >= top - LEDGE && top > lo) { lo = top; perch = t; }
  }
  for (const [ox, oz] of BODY) for (const H of HOUSES) {
    const i = houseCellOf(H, x + ox, z + oz); if (i < 0) continue; const g = H.g;
    if (!(g.flags[i] & 5) && g.ceil[i] <= 0) continue;
    const top = H.y + g.top[i] / 100;
    if (from >= top - LEDGE) lo = Math.max(lo, top); else if (!(g.flags[i] & 5)) hi = Math.min(hi, H.y + g.ceil[i] / 100 - HEAD);
  }
  return { y: Math.max(lo, Math.min(to, hi)), lo, hit: to > hi, perch };
}
// ── 나무·바위의 실제 높이: 그보다 위에 있으면 막히지 않음 ──
const topGrid = {}, TOP_N = 40;
function rockGrid(type) { // 저폴리 모델을 위에서 내려다본 높이 (모델 좌표)
  if (topGrid[type]) return topGrid[type];
  const geo = PROPS[type].lo.geometry, p = geo.attributes.position, ix = geo.index, b = geo.boundingBox || (geo.computeBoundingBox(), geo.boundingBox);
  const x0 = b.min.x, z0 = b.min.z, sx = (b.max.x - x0) / TOP_N, sz = (b.max.z - z0) / TOP_N, W = TOP_N + 1, h = new Float32Array(W * W).fill(b.min.y);
  for (let k = 0; k < ix.count; k += 3) {
    const [a, c, d] = [0, 1, 2].map(n => { const v = ix.getX(k + n); return [(p.getX(v) - x0) / sx, (p.getZ(v) - z0) / sz, p.getY(v)]; });
    const den = (c[1] - d[1]) * (a[0] - d[0]) + (d[0] - c[0]) * (a[1] - d[1]); if (Math.abs(den) < 1e-9) continue;
    for (let i = Math.ceil(Math.min(a[0], c[0], d[0])); i <= Math.max(a[0], c[0], d[0]); i++) for (let j = Math.ceil(Math.min(a[1], c[1], d[1])); j <= Math.max(a[1], c[1], d[1]); j++) {
      const u = ((c[1] - d[1]) * (i - d[0]) + (d[0] - c[0]) * (j - d[1])) / den, v = ((d[1] - a[1]) * (i - d[0]) + (a[0] - d[0]) * (j - d[1])) / den;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const o = Math.min(W - 1, i) * W + Math.min(W - 1, j); h[o] = Math.max(h[o], u * a[2] + v * c[2] + (1 - u - v) * d[2]);
    }
  }
  return topGrid[type] = { x0, z0, sx, sz, W, h };
}
function propTop(t, x, z) { // (x,z)에서 나무 꼭대기 / 바위 윗면의 높이
  const P = PROPS[t.type], m = P.list[t.i].m.elements; if (!P.lo) return Infinity;
  if (t.type === 'pines') return m[13] + m[5] * (P.lo.geometry.boundingBox || (P.lo.geometry.computeBoundingBox(), P.lo.geometry.boundingBox)).max.y;
  const g = rockGrid(t.type), s2 = m[0] * m[0] + m[2] * m[2], dx = x - m[12], dz = z - m[14]; // 회전은 Y축뿐이라 역행렬이 간단함
  const u = ((dx * m[0] + dz * m[2]) / s2 - g.x0) / g.sx, v = ((dx * m[8] + dz * m[10]) / s2 - g.z0) / g.sz;
  const at = (i, j) => i < 0 || j < 0 || i >= g.W || j >= g.W ? g.h[0] : g.h[i * g.W + j], i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
  return m[13] + m[5] * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
}
// 플레이어와 나무·바위: 땅에서는 둘레에서 막히고, 뛰어서 윗면보다 높으면 넘거나 올라섬
function collideProps(x0, z0, dt, wasGround) {
  const p = player.pos, v = player.vel;
  for (const t of propsNear(p.x, p.z, 0.4)) {
    let dx = p.x - t.x, dz = p.z - t.z, d = Math.hypot(dx, dz); const min = t.r + 0.4; if (d >= min) continue;
    if (d < 0.001) { dx = 0.001; dz = 0; d = 0.001; }
    const top = propTop(t, p.x, p.z), was = Math.hypot(x0 - t.x, z0 - t.z) < min - 1e-6;
    if (t.type === 'pines') {
      if (p.y >= top) continue;
      const out = was ? Math.min(min, d + 8 * dt) : min; // 나무 위로 떨어지면 옆으로 미끄러져 내려옴
      p.x = t.x + dx / d * out; p.z = t.z + dz / d * out; continue;
    }
    const top0 = was ? propTop(t, x0, z0) : Infinity, on = was && p.y >= top0 - LEDGE; // 이미 바위 위
    const step = on && wasGround ? 1.4 * Math.hypot(p.x - x0, p.z - z0) + 0.05 : 0.3;
    if ((on || !wasGround) && p.y >= top - step) continue;
    if (on) { // 바위 위의 가파른 턱: 축별로 미끄러짐
      if (p.y >= propTop(t, p.x, z0) - step) { p.z = z0; v.z = 0; } else if (p.y >= propTop(t, x0, p.z) - step) { p.x = x0; v.x = 0; } else { p.x = x0; p.z = z0; v.x = v.z = 0; }
    } else { p.x = t.x + dx / d * min; p.z = t.z + dz / d * min; }
  }
}
// 수평 이동: 집 벽·지붕에 막히면 축별로 미끄러짐
function slideWalls(x0, z0, feet) {
  const p = player.pos, v = player.vel;
  // 이미 어딘가에 끼어 있으면 빠져나올 수 있게 몸 둘레 대신 중심만 검사 (중심까지 막혔을 때만 검사 안 함)
  const test = !bodyBlocked(x0, z0, feet) ? bodyBlocked : !houseBlocked(x0, z0, feet) ? houseBlocked : null;
  if (!test || !pathBlocked(x0, z0, p.x, p.z, feet, test)) return;
  if (!pathBlocked(x0, z0, p.x, z0, feet, test)) { p.z = z0; v.z = 0; }
  else if (!pathBlocked(x0, z0, x0, p.z, feet, test)) { p.x = x0; v.x = 0; }
  else { p.x = x0; p.z = z0; v.x = v.z = 0; }
}
// 그 높이가 지붕 아래(집 안)인지
function underRoof(x, y, z) { const H = indoorAt(x, z); return H && y < H.y + H.g.top[houseCellOf(H, x, z)] / 100 - LEDGE ? H : null; }
// 총알이 집 벽·지붕에 막히는지: 집 반경 원과 겹치는 구간만 0.12m 간격으로 진행
function houseHit(ro, rd, maxD) {
  let best = -1;
  for (const H of HOUSES) {
    if (!H.g) continue;
    const ox = ro.x - H.x, oz = ro.z - H.z, a = rd.x * rd.x + rd.z * rd.z; if (a < 1e-6) continue;
    const b = ox * rd.x + oz * rd.z, c = ox * ox + oz * oz - (H.r + 1) * (H.r + 1), disc = b * b - a * c; if (disc < 0) continue;
    const sq = Math.sqrt(disc), t0 = Math.max(0.3, (-b - sq) / a), t1 = Math.min((-b + sq) / a, best > 0 ? best : maxD);
    for (let t = t0; t < t1; t += 0.12) {
      const x = ro.x + rd.x * t, y = ro.y + rd.y * t, z = ro.z + rd.z * t, i = houseCellOf(H, x, z);
      if (i >= 0 && y < H.y + H.g.top[i] / 100 && ((H.g.flags[i] & 1) ? y > H.y - 0.5 : H.g.ceil[i] > 0 && y > H.y + H.g.ceil[i] / 100)) { best = t; break; }
    }
    for (const d of doors) if (d.H === H && doorShut(d)) { // 닫힌 문
      const [lx, lz] = toLocal(H, ro.x, ro.z), dx = rd.x * H.c - rd.z * H.s, dz = rd.x * H.s + rd.z * H.c; if (Math.abs(dz) < 1e-6) continue;
      const t = (d.z - lz) / dz, y = ro.y + rd.y * t - H.y - d.y;
      if (t > 0.05 && t < (best > 0 ? best : maxD) && Math.abs(lx + dx * t - d.x) < d.w / 2 && y > 0 && y < d.h) best = t;
    }
  }
  return best;
}

// ── 귀신과 집 벽: 집마다 길찾기 격자(H.nav)를 두고, 벽을 통과하지 않고 문으로 돌아가게 함 ──
const toLocal = (H, x, z) => { const dx = x - H.x, dz = z - H.z; return [dx * H.c - dz * H.s, dx * H.s + dz * H.c]; };
const toWorld = (H, lx, lz) => [H.x + lx * H.c + lz * H.s, H.z - lx * H.s + lz * H.c];
const NAV_R = 32; // 집 중심에서 이보다 멀면 격자 밖
function navHouse(x, z) { // 이 위치를 담는 길찾기 격자의 집
  for (const H of HOUSES) {
    if (!H.nav || Math.hypot(x - H.x, z - H.z) > NAV_R) continue;
    const [lx, lz] = toLocal(H, x, z); if (H.nav.cellAt(lx, lz) >= 0) return H;
  }
  return null;
}
// 벽과 부딪히는 몸 반경. 보스는 몸집만큼 커서 문으로 못 들어감
function bodyRadius(scale, boss) {
  if (!boss && scale <= 1.4) return 0.15; // 일반 귀신은 플레이어가 지나는 틈이면 다 지나감 (플레이어만 숨을 수 있는 틈이 없게)
  return Math.min(4, Math.max(0.25, Math.round((boss ? scale * 0.65 : scale * 0.25) * 4) / 4)); // 0.25m 단위로 묶어 격자를 같이 씀
}
function spotFree(x, z, R) { // 등장·순간이동 자리: 벽에 안 겹치고 집 안도 아닌 곳
  if (Math.hypot(x, z) > CFG.arenaR || indoorAt(x, z)) return false;
  if (propsNear(x, z, R + 0.5).some(t => Math.hypot(t.x - x, t.z - z) < t.r + propRadius(R))) return false;
  const H = navHouse(x, z); return !H || H.nav.free(H.nav.mask(R), ...toLocal(H, x, z));
}
// 플레이어까지 비용장 (플레이어가 움직였을 때만, 최대 초당 4번 다시 계산)
function navField(H, R) {
  const f = H.fields.get(R), p = player.pos;
  if (f) {
    const moved = Math.hypot(p.x - f.x, p.z - f.z), far = Math.hypot(p.x - H.x, p.z - H.z);
    if (moved < Math.max(0.3, (far - 25) * 0.1) || (G.time - f.t < 0.25 && G.time >= f.t)) return f.cost;
  }
  const cost = H.nav.field(H.nav.mask(R), ...toLocal(H, p.x, p.z));
  H.fields.set(R, { cost, x: p.x, z: p.z, t: G.time }); return cost;
}
// 갈 방향. direct: 막힌 것 없이 곧장, hold: 더 가까이 갈 수 없음
function steer(e) {
  const m = e.mesh.position, p = player.pos, dx = p.x - m.x, dz = p.z - m.z, d = Math.hypot(dx, dz) || 1;
  const straight = { x: dx / d, z: dz / d, direct: true, hold: false }, H = navHouse(m.x, m.z);
  if (!H) return straight;
  const mask = H.nav.mask(e.R), [ax, az] = toLocal(H, m.x, m.z), [bx, bz] = toLocal(H, p.x, p.z);
  if (H.nav.lineFree(mask, ax, az, bx, bz)) return straight;
  const t = H.nav.follow(mask, navField(H, e.R), ax, az);
  if (!t) return H.nav.cellAt(bx, bz) < 0 ? straight : { x: 0, z: 0, direct: false, hold: true };
  const [wx, wz] = toWorld(H, t[0], t[1]), tx = wx - m.x, tz = wz - m.z, td = Math.hypot(tx, tz) || 1;
  return { x: tx / td, z: tz / td, direct: false, hold: false };
}
// ── 나무·바위: 원기둥 충돌체를 돌아서 감 ──
// 보스는 몸집 그대로면 숲을 못 지나가서 몸통 폭만 씀 (팔과 나뭇잎은 겹칠 수 있음)
const propRadius = R => R <= 0.3 ? 0.35 : Math.min(1.5, R * 0.5);
function propsNear(x, z, pad) { // 주변 충돌체 목록
  const out = [];
  for (let gx = Math.floor((x - pad) / GRID); gx <= Math.floor((x + pad) / GRID); gx++)
    for (let gz = Math.floor((z - pad) / GRID); gz <= Math.floor((z + pad) / GRID); gz++) {
      const l = treeGrid.get(`${gx},${gz}`); if (l) for (const t of l) if (isColliderActive(t) && !out.includes(t)) out.push(t);
    }
  return out;
}
const AVOID = 3; // 이만큼 앞을 내다봄 (m)
function dirFree(e, dx, dz, L) { // 이 방향으로 L 만큼 나무·바위·집 벽에 안 막히는지
  const m = e.mesh.position, pr = propRadius(e.R);
  for (const t of e.props) {
    const ox = t.x - m.x, oz = t.z - m.z, a = ox * dx + oz * dz; if (a <= 0) continue; // 멀어지는 방향
    const k = Math.min(a, L), rr = t.r + pr - 0.04;
    if ((ox - dx * k) ** 2 + (oz - dz * k) ** 2 < rr * rr) return false;
  }
  if (CAVE) for (let k = 0.4; k <= Math.min(2, L); k += 0.4) if (bodyBlocked(m.x + dx * k, m.z + dz * k, m.y)) return false;
  const H = navHouse(m.x, m.z); if (!H) return true;
  return H.nav.lineFree(H.nav.mask(e.R), ...toLocal(H, m.x, m.z), ...toLocal(H, m.x + dx * Math.min(1, L), m.z + dz * Math.min(1, L)));
}
// 가려는 방향이 막히면 한쪽을 골라 계속 그쪽으로 돌아감 (좌우로 왔다 갔다 하지 않게)
function avoidProps(e, st, dist, dt) {
  const m = e.mesh.position; e.props = propsNear(m.x, m.z, AVOID + 2);
  if (G.perch && e !== G.ally) e.props = e.props.filter(t => t !== G.perch); // 플레이어가 올라선 바위는 귀신도 타고 오름
  if (st.hold || (!e.props.length && !CAVE)) { e.side = 0; return st; }
  const L = Math.min(AVOID, dist);
  if (dirFree(e, st.x, st.z, L)) { e.sideT -= dt; if (e.sideT <= 0) e.side = 0; return st; }
  const turn = (s) => {
    for (let k = 1; k <= 11; k++) {
      const a = s * k * Math.PI / 12, c = Math.cos(a), n = Math.sin(a), x = st.x * c - st.z * n, z = st.x * n + st.z * c;
      if (dirFree(e, x, z, L)) return { x, z, k };
    }
    return null;
  };
  // 2초 동안 1m도 못 움직였으면 반대쪽으로
  if (!e.side) { e.markT = 2; e.markX = m.x; e.markZ = m.z; }
  else if ((e.markT -= dt) <= 0) { if (Math.hypot(m.x - e.markX, m.z - e.markZ) < 1) e.side = -e.side; e.markT = 2; e.markX = m.x; e.markZ = m.z; }
  let d = e.side ? turn(e.side) : null;
  if (!d) { const a = turn(1), b = turn(-1); d = !a ? b : !b ? a : a.k <= b.k ? a : b; if (d) e.side = d === a ? 1 : -1; }
  e.sideT = 0.4;
  return d ? { x: d.x, z: d.z, direct: false, hold: false } : st;
}
function pushOut(e, x, z) { // 나무·바위 안으로 들어간 만큼 밀어냄
  const pr = propRadius(e.R);
  for (const t of e.props) {
    const dx = x - t.x, dz = z - t.z, d = Math.hypot(dx, dz), min = t.r + pr;
    if (d < min) { const o = Math.min(min, d + 0.15); if (d > 0.001) { x = t.x + dx / d * o; z = t.z + dz / d * o; } else x = t.x + o; } // 바위를 타고 오르던 중이면 조금씩 내려옴
  }
  return [x, z];
}
// 귀신이 떠 있을 바닥: 바위를 타고 오르는 중이면 바위 윗면 (갑자기 튀지 않게 부드럽게)
function enemyGround(e, dt) {
  const m = e.mesh.position; let y = groundAt(m.x, m.z);
  for (const t of G.perch ? [G.perch, ...(e.props || [])] : e.props || []) if (t.type !== 'pines' && Math.hypot(m.x - t.x, m.z - t.z) < t.r) y = Math.max(y, propTop(t, m.x, m.z));
  return e.gy = e.gy === undefined || Math.abs(y - e.gy) < 0.4 ? y : e.gy + (y - e.gy) * Math.min(1, dt * 12);
}
// 벽을 넘지 않게 이동: 0.1m씩 나눠 움직이고, 막히면 벽을 따라 미끄러짐
function moveEnemy(e, sx, sz) {
  const m = e.mesh.position, n = Math.max(1, Math.ceil(Math.hypot(sx, sz) / 0.1)); sx /= n; sz /= n;
  for (let k = 0; k < n; k++) {
    const [ox, oz] = pushOut(e, m.x + sx, m.z + sz), mx = ox - m.x, mz = oz - m.z;
    const H = navHouse(m.x, m.z) || navHouse(m.x + mx, m.z + mz);
    if (!H) {
      const hit = (x, z) => CAVE && bodyBlocked(x, z, m.y);
      if (!hit(m.x + mx, m.z + mz)) { m.x += mx; m.z += mz; } else if (!hit(m.x + mx, m.z)) m.x += mx; else if (!hit(m.x, m.z + mz)) m.z += mz;
      continue;
    }
    const mask = H.nav.mask(e.R); let [x, z] = toLocal(H, m.x, m.z);
    if (!H.nav.free(mask, x, z)) { // 어쩌다 벽에 겹쳤으면 가장 가까운 빈 칸으로 빼냄
      const c = H.nav.nearestFree(mask, H.nav.cellAt(x, z)); if (c >= 0) {
        const h = H.g.cell / 2 - 0.01, cx = H.nav.cx(c), cz = H.nav.cz(c);
        x = Math.min(cx + h, Math.max(cx - h, x)); z = Math.min(cz + h, Math.max(cz - h, z));
      }
    }
    const lx = mx * H.c - mz * H.s, lz = mx * H.s + mz * H.c;
    if (H.nav.free(mask, x + lx, z + lz)) { x += lx; z += lz; }
    else if (H.nav.free(mask, x + lx, z)) x += lx;
    else if (H.nav.free(mask, x, z + lz)) z += lz;
    const [px, pz] = toLocal(H, m.x, m.z), dr = doorAhead(H, px, pz, x, z);
    if (dr && !pushDoor(dr, e)) return; // 닫힌 문 앞에서 멈춤
    [m.x, m.z] = toWorld(H, x, z);
  }
}
// ── 문: 건물 출입구마다 하나. 플레이어는 대화 키로 여닫고, 귀신은 DOOR.bash초 두드린 뒤 열어젖히고, 기사는 바로 엶 ──
// 자리는 집 로컬 좌표 (모두 로컬 X축을 따라 난 구멍). y = 바닥, h = 문 높이, wall = 문 위를 벽으로 메울 높이
const DOOR = { bash: 1.2, speed: 3.2, reach: 2.2 };
const DOORWAYS = {
  villa: [{ x: -1.36, z: -3.84, w: 2.54, y: 0.35, h: 1.9 }, { x: 0.19, z: 4.28, w: 0.84, y: 0.36, h: 2.2 }],
  apt: [{ x: 4.97, z: -8.62, w: 1.62, y: 0.1, h: 2.1, wall: 0.3 }],
};
const doors = []; // { H, x, z, w, y, h, wx, wz, leaves, want(0 닫힘/1 열림), open(0~1), dir, first, last }
const doorShut = d => !d.want || d.open < 0.4;
function doorAhead(H, x0, z0, x1, z1) { // 이 걸음이 닫힌 문에 막히는지
  for (const d of doors) if (d.H === H && doorShut(d) && Math.abs(x1 - d.x) < d.w / 2 + 0.1) {
    const a = z0 - d.z, b = z1 - d.z; if (a * b <= 0 || (Math.abs(b) < 0.3 && Math.abs(b) < Math.abs(a))) return d;
  }
  return null;
}
function pushDoor(d, e) { // 막힌 귀신이 문을 두드림. 열렸으면 true
  if (d.want) return !doorShut(d);
  if (G.time - d.last > 0.5) { d.first = G.time; d.knock = 0; }
  d.last = G.time;
  if (e === G.ally || G.time - d.first >= DOOR.bash) { setDoor(d, 1, toLocal(d.H, e.mesh.position.x, e.mesh.position.z)[1]); return false; }
  if (G.time - d.first >= d.knock) { d.knock += 0.38; sfx.knock(d.pos); }
  return false;
}
function setDoor(d, want, fromZ = 0) {
  if (d.want === want) return; d.want = want; d.last = -9;
  if (want) { if (d.open < 0.05) d.dir = fromZ < d.z ? -1 : 1; } // 여는 쪽에서 먼 쪽으로 열림
  sfx.door(d.pos, want);
}
function doorway(d) { // 문을 닫을 때 걸리는 몸이 있는지
  const inWay = p => { const [x, z] = toLocal(d.H, p.x, p.z); return Math.abs(x - d.x) < d.w / 2 + 0.3 && Math.abs(z - d.z) < 0.5 && Math.abs(p.y - d.H.y - d.y) < 2; };
  return inWay(player.pos) || enemies.some(e => !e.dying && inWay(e.mesh.position)) || (G.ally && inWay(G.ally.mesh.position));
}
let allyPrompt = '';
function updateDoors(dt) {
  let near = null, nd = DOOR.reach; const p = player.pos, fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  for (const d of doors) {
    const o = d.want ? Math.min(1, d.open + dt * DOOR.speed) : Math.max(0, d.open - dt * DOOR.speed);
    if (o !== d.open) { d.open = o; poseDoor(d); }
    if (Math.abs(p.y - d.H.y - d.y) > 1.5) continue;
    const [lx, lz] = toLocal(d.H, p.x, p.z), cx = Math.max(d.x - d.w / 2, Math.min(d.x + d.w / 2, lx)), dist = Math.hypot(lx - cx, lz - d.z); if (dist >= nd) continue;
    const [wx, wz] = toWorld(d.H, (cx + d.x) / 2, d.z), l = Math.hypot(wx - p.x, wz - p.z); // 문 쪽을 보고 있을 때만
    if (l > 0.4 && ((wx - p.x) * fx + (wz - p.z) * fz) / l < 0.4) continue;
    near = d; nd = dist;
  }
  if (G.talk) return;
  const key = input.device === 'kb' ? `${keyName(settings.kb.talk)} · ` : input.device === 'pad' ? `${PAD_NAMES[settings.pad.talk]} · ` : '';
  const text = allyPrompt || (near ? key + (near.want ? '문 닫기' : '문 열기') : '');
  if (text !== promptText) document.querySelector('.talkbtn').textContent = allyPrompt || !near ? '대화' : near.want ? '문 닫기' : '문 열기';
  setPrompt(text);
  if (near && !allyPrompt && input.talk) {
    if (near.want && doorway(near)) pickupToast('문에 걸려서 닫히지 않음'); else setDoor(near, near.want ? 0 : 1, toLocal(near.H, p.x, p.z)[1]);
  }
}
function poseDoor(d) { const k = d.open * d.open * (3 - 2 * d.open) * 1.75; for (const l of d.leaves) l.rotation.y = l.userData.side * d.dir * k; }
function resetDoors() { for (const d of doors) { d.want = d.open = 0; d.dir = 1; d.first = d.last = -9; d.knock = 0; poseDoor(d); } }
function clearDoorway(g, o) { // 문 구멍 안의 격자: 벽으로 잡힌 칸을 비우고(옆문이 좁아 못 지나가던 문제), 꺼지거나 솟은 바닥을 문턱 높이로
  for (let k = 0; k < g.nz; k++) for (let i = 0; i < g.nx; i++) {
    const x = g.x0 + (i + .5) * g.cell, z = g.z0 + (k + .5) * g.cell, c = k * g.nx + i;
    if (Math.abs(x - o.x) > o.w / 2 - 0.1 || Math.abs(z - o.z) > 0.7) continue;
    if (g.flags[c] & 1) { g.flags[c] = 2; g.floor[c] = Math.round(o.y * 100); }
    else if (g.floor[c] < o.y * 100 - 5) g.floor[c] = Math.round(o.y * 100);
  }
}
function buildDoors(leafGeo, frameGeo) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }), fillMat = new THREE.MeshLambertMaterial({ color: 0xc9c5b8 });
  const IN = 0.358, OUT = 0.429; // 문틀 안쪽·바깥쪽 반폭 (tools/bake_door.py)
  for (const H of HOUSES) for (const o of DOORWAYS[H.kind]) {
    const s = o.h / 1.9, half = o.w / 2 - (OUT - IN) * s, n = o.w > 1.25 ? 2 : 1, [wx, wz] = toWorld(H, o.x, o.z); // 넓으면 두 짝
    const root = new THREE.Group(); root.position.set(wx, H.y + o.y, wz); root.rotation.y = H.yaw; scene.add(root);
    const fg = frameGeo.clone(), P = fg.attributes.position; // 기둥 굵기는 두고 사이만 늘림
    for (let i = 0; i < P.count; i++) { const x = P.getX(i), a = Math.abs(x); P.setX(i, a < IN ? x / IN * half : Math.sign(x) * (half + (a - IN) * s)); }
    root.add(new THREE.Mesh(fg, mat)); root.children[0].scale.set(1, s, 1);
    const d = { H, ...o, wx, wz, pos: new THREE.Vector3(wx, H.y + o.y + 1.2, wz), leaves: [] };
    for (let k = 0; k < n; k++) { // 원본은 경첩이 +x 쪽. 왼쪽 짝은 뒤집어서 (z축 회전 180° = x·z 반전, 앞뒤가 같은 모양)
      const pivot = new THREE.Group(), m = new THREE.Mesh(leafGeo, mat), left = k === 1; pivot.position.x = left ? -half : half; pivot.userData.side = left ? 1 : -1;
      m.scale.set(half * 2 / n / (IN * 2), s, 1); if (left) m.rotation.y = Math.PI; pivot.add(m); root.add(pivot); d.leaves.push(pivot);
    }
    if (o.wall) { const f = new THREE.Mesh(new THREE.BoxGeometry(o.w, o.wall, 0.16), fillMat); f.position.y = o.h + o.wall / 2; root.add(f); }
    doors.push(d);
  }
}
const _wo = new THREE.Vector3(), _wd = new THREE.Vector3();
function wallBetween(e) { // 플레이어와 귀신 사이를 벽이 가리는지 (벽 너머로 때리지 못하게)
  const p = player.pos, m = e.mesh.position, d = Math.hypot(m.x - p.x, m.z - p.z); if (!underRoof(p.x, p.y, p.z) !== !underRoof(m.x, m.y, m.z) && Math.abs(p.y - m.y) > 1.5) return true; // 한쪽만 지붕 아래
  if (d < 0.3) return false;
  _wo.set(p.x, p.y + 1.2, p.z); _wd.set((m.x - p.x) / d, 0, (m.z - p.z) / d);
  return houseHit(_wo, _wd, d) > 0;
}

// ───────────────────────── 렌더러 / 씬 ─────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const FOG = new THREE.Color(0x232a38);
scene.fog = new THREE.FogExp2(FOG, 0.0105);
scene.background = FOG;

const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 1500);
camera.rotation.order = 'YXZ';
scene.add(camera);

scene.add(new THREE.HemisphereLight(0x8ea0c8, 0x2a2418, 1.1));
const moon = new THREE.DirectionalLight(0xbfd0ff, 1.6);
moon.position.set(-200, 260, -120);
scene.add(moon);

// 하늘 돔: 카메라 위치만 따라가고 방향은 고정 (고개를 돌려도 달과 별이 제자리)
const skyRoot = new THREE.Group(); scene.add(skyRoot);
const MOON_DIR = new THREE.Vector3(-0.72, 0.54, -0.43).normalize(), MOON_R = 62; // 달빛과 같은 방위, 고도 약 33도
{
  const g = new THREE.SphereGeometry(1200, 32, 16);
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(0x141b2e) }, bot: { value: new THREE.Color(0x3b4660) } },
    vertexShader: 'varying vec3 p; void main(){ p = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'uniform vec3 top, bot; varying vec3 p; void main(){ float t = smoothstep(0.0, 0.6, p.y); float st = step(0.9985, fract(sin(dot(floor(p*400.), vec3(12.9898,78.233,37.719)))*43758.5453)) * smoothstep(0.1,0.4,p.y); gl_FragColor = vec4(mix(bot, top, t) + st*0.6, 1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
  });
  const sky = new THREE.Mesh(g, m); sky.renderOrder = -3; sky.frustumCulled = false; skyRoot.add(sky);
  // 달무리 (달 모델은 loadAssets 에서 붙임)
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'); const gr = x.createRadialGradient(64, 64, 10, 64, 64, 64);
  gr.addColorStop(0, 'rgba(190,205,255,.55)'); gr.addColorStop(0.35, 'rgba(170,190,255,.4)'); gr.addColorStop(0.6, 'rgba(150,175,255,.1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  const ms = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), fog: false, depthWrite: false }));
  ms.position.copy(MOON_DIR).multiplyScalar(1010); ms.scale.setScalar(MOON_R * 6.2); ms.renderOrder = -2;
  skyRoot.add(ms);
}

// 지형
let terrain;
{
  const SIZE = 1100, SEG = 300;
  const g = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
  const cGrass = new THREE.Color(0x2c3a1f), cGrass2 = new THREE.Color(0x3b4526), cRock = new THREE.Color(0x4a4a4c),
    cSnow = new THREE.Color(0xc8d0dc), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = heightAt(x, z);
    pos.setY(i, h);
    const sl = Math.hypot(heightAt(x + 1, z) - heightAt(x - 1, z), heightAt(x, z + 1) - heightAt(x, z - 1)) / 2;
    c.copy(cGrass).lerp(cGrass2, (vnoise(x * 0.05, z * 0.05) + 1) / 2);
    c.lerp(cRock, smooth(0.45, 0.9, sl));
    c.lerp(cSnow, smooth(115, 150, h + vnoise(x * 0.04, z * 0.04) * 10));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  terrain = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true })); scene.add(terrain);
}

// ── 지형 소품: 나무 군락(pines), 산 바위(sentinels), 바닥 바위(mossy) + 충돌 그리드 ──
const treeGrid = new Map();
const GRID = 8;
const gridKey = (x, z) => `${Math.floor(x / GRID)},${Math.floor(z / GRID)}`;
function addCollider(c) {
  for (let gx = Math.floor((c.x - c.r) / GRID); gx <= Math.floor((c.x + c.r) / GRID); gx++)
    for (let gz = Math.floor((c.z - c.r) / GRID); gz <= Math.floor((c.z + c.r) / GRID); gz++) {
      const k = `${gx},${gz}`; if (!treeGrid.has(k)) treeGrid.set(k, []); treeGrid.get(k).push(c);
    }
}
// near: 이 거리 안은 고품질 모델, 밖은 저폴리 모델 / frac: 그래픽 품질별 개수 비율 키
const PROPS = {
  pines: { list: [], near: 75, frac: 'trees', active: 0 },
  mossy: { list: [], near: 50, frac: 'rocks', active: 0 },
  sentinels: { list: [], near: 170, frac: null, active: 0 },
};
{
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const slope = (x, z, d = 2) => Math.abs(heightAt(x + d, z) - heightAt(x - d, z)) + Math.abs(heightAt(x, z + d) - heightAt(x, z - d));
  const put = (type, x, y, z, sc, sy, collR) => {
    if (HOUSES.some(H => Math.hypot(x - H.x, z - H.z) < H.r + 5 + sc * 0.4)) return; // 집터엔 나무·바위 없음
    const it = { x, z, sc, m: new THREE.Matrix4() };
    q.setFromAxisAngle(up, Math.random() * Math.PI * 2);
    it.m.compose(p.set(x, y, z), q, sv.set(sc, sc * sy, sc));
    const P = PROPS[type]; it.i = P.list.length; P.list.push(it);
    if (collR) addCollider({ x, z, r: collR, type, i: it.i });
  };
  // 나무 군락: 한 인스턴스에 소나무 3~4그루
  for (let tries = 0, n = 0; n < 1100 && tries < 12000; tries++) {
    const a = Math.random() * Math.PI * 2, r = 16 + Math.sqrt(Math.random()) * 470;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = heightAt(x, z);
    if (h > 125 || slope(x, z) > 3.4) continue;
    if (fbm(x * 0.02, z * 0.02, 2) < -0.25 && r < 200) continue; // 군데군데 공터
    const sc = 6 + Math.random() * 3.5;
    put('pines', x, h - 0.3, z, sc, 0.85 + Math.random() * 0.35, 0.24 * sc); n++; // 군락 안쪽으로 못 들어가게
  }
  // 바닥 바위: 플레이 구역 전체에 흩뿌림
  for (let tries = 0, n = 0; n < 550 && tries < 7000; tries++) {
    const a = Math.random() * Math.PI * 2, r = 8 + Math.sqrt(Math.random()) * 330;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (slope(x, z) > 4) continue;
    const sc = 1.4 + Math.random() ** 2 * 3.2;
    put('mossy', x, heightAt(x, z) - 0.12 * sc, z, sc, 0.8 + Math.random() * 0.4, 0.5 * sc); n++;
  }
  // 산 바위: 산비탈과 능선에 우뚝 선 바위 무더기
  for (let tries = 0, n = 0; n < 120 && tries < 6000; tries++) {
    const a = Math.random() * Math.PI * 2, r = 150 + Math.random() * 320;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = heightAt(x, z);
    if (h < 22) continue;
    const sc = 8 + Math.random() * 14;
    put('sentinels', x, h - 0.15 * sc, z, sc, 0.8 + Math.random() * 0.6, r < CFG.arenaR + 30 ? 0.42 * sc : 0); n++;
  }
}
const isColliderActive = c => c.i < PROPS[c.type].active && !PROPS[c.type].list[c.i].off; // off: 동굴 자리라 치운 것

// 모델이 형상만 있어서 정점 색을 직접 칠함
function colorize(geo, fn) {
  geo.computeVertexNormals();
  const P = geo.attributes.position, N = geo.attributes.normal, C = new Float32Array(P.count * 3), c = new THREE.Color();
  geo.computeBoundingBox(); const H = geo.boundingBox.max.y;
  for (let i = 0; i < P.count; i++) {
    fn(c, P.getX(i), P.getY(i), P.getZ(i), N.getY(i), H);
    C[i * 3] = c.r; C[i * 3 + 1] = c.g; C[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
  return geo;
}
const COL = {
  pineDark: new THREE.Color(0x10221a), pineMid: new THREE.Color(0x24432c), frost: new THREE.Color(0x5d7366), trunk: new THREE.Color(0x3a2a1c),
  rock: new THREE.Color(0x85867f), rockDark: new THREE.Color(0x4f504c), moss: new THREE.Color(0x4f7434), stone: new THREE.Color(0x77736b), stoneTop: new THREE.Color(0xa29f96),
};
const tint = (x, y, z, f = 9) => 0.82 + 0.36 * (vnoise(x * f + y * 3.1, z * f - y * 2.3) * 0.5 + 0.5);
const PAINT = {
  pines: (c, x, y, z, ny, H) => {
    if (y < H * 0.05) { c.copy(COL.trunk); return; }
    c.copy(COL.pineDark).lerp(COL.pineMid, Math.min(1, y / H * 1.3)).lerp(COL.frost, smooth(0.45, 0.95, ny) * 0.35).multiplyScalar(tint(x, y, z));
  },
  mossy: (c, x, y, z, ny) => {
    c.copy(COL.rockDark).lerp(COL.rock, smooth(-0.6, 0.2, ny)).lerp(COL.moss, smooth(0.4, 0.85, ny) * (0.6 + 0.4 * vnoise(x * 6, z * 6))).multiplyScalar(tint(x, y, z, 5));
  },
  sentinels: (c, x, y, z, ny, H) => {
    c.copy(COL.rockDark).lerp(COL.stone, smooth(0, 0.35, y / H)).lerp(COL.stoneTop, smooth(0.5, 0.9, ny) * 0.8).multiplyScalar(tint(x, y, z, 4));
  },
};
function buildProps(geos) {
  for (const [type, P] of Object.entries(PROPS)) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: type === 'pines' ? THREE.DoubleSide : THREE.FrontSide });
    for (const lod of ['hi', 'lo']) {
      const im = new THREE.InstancedMesh(colorize(geos[type][lod], PAINT[type]), mat, P.list.length);
      im.frustumCulled = false; im.count = 0; scene.add(im); P[lod] = im;
    }
  }
}
let propsT = 0;
function updateProps(force) {
  propsT -= 1; if (propsT > 0 && !force) return; propsT = 12; // 약 12프레임마다 LOD 재분류
  const cx = camera.position.x, cz = camera.position.z;
  const far = 2.7 / scene.fog.density, far2 = far * far; // 이 너머는 안개에 완전히 묻혀 안 보임
  for (const P of Object.values(PROPS)) {
    if (!P.hi) continue;
    let h = 0, l = 0; const n2 = P.near * P.near;
    for (let i = 0; i < P.active; i++) {
      const it = P.list[i]; if (it.off) continue; const dx = it.x - cx, dz = it.z - cz, d2 = dx * dx + dz * dz, rr = it.sc * 1.2;
      if (d2 > far2 + 2 * far * rr + rr * rr) continue;
      if (d2 < n2) P.hi.setMatrixAt(h++, it.m); else P.lo.setMatrixAt(l++, it.m);
    }
    P.hi.count = h; P.lo.count = l; P.hi.instanceMatrix.needsUpdate = true; P.lo.instanceMatrix.needsUpdate = true;
  }
}

// 안개 입자 (분위기)
const mist = (() => {
  const n = 600, g = new THREE.BufferGeometry(), a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = (Math.random() - .5) * 160; a[i * 3 + 1] = Math.random() * 8; a[i * 3 + 2] = (Math.random() - .5) * 160; }
  g.setAttribute('position', new THREE.BufferAttribute(a, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x9aa4b8, size: 0.25, transparent: true, opacity: 0.35, depthWrite: false }));
  scene.add(p); return p;
})();

// ───────────────────────── 오디오 (합성) ─────────────────────────
const AC = window.AudioContext ? new AudioContext() : null;
const master = AC ? AC.createGain() : null;
if (AC) { master.gain.value = settings.volume; master.connect(AC.destination); }
const noiseBuf = AC ? (() => { const b = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; })() : null;
function env(node, t, a, peak, dec) { node.gain.setValueAtTime(0.0001, t); node.gain.exponentialRampToValueAtTime(peak, t + a); node.gain.exponentialRampToValueAtTime(0.0001, t + a + dec); }
function spatial(pos) {
  if (!pos) return master; // 위치가 없으면 플레이어 자신의 소리
  const p = AC.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 4; p.rolloffFactor = 1.2;
  p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; p.connect(master); return p;
}
const sfx = {
  blast(pos) { // 샷건
    if (!AC) return; const t = AC.currentTime, master = spatial(pos);
    const n = AC.createBufferSource(); n.buffer = noiseBuf; n.playbackRate.value = 0.6 + Math.random() * .1;
    const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(3800, t); f.frequency.exponentialRampToValueAtTime(180, t + .4);
    const g = AC.createGain(); env(g, t, .002, 1.3, .45); n.connect(f).connect(g).connect(master); n.start(t, Math.random()); n.stop(t + .6);
    const o = AC.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(28, t + .25);
    const g2 = AC.createGain(); env(g2, t, .002, 1.1, .28); o.connect(g2).connect(master); o.start(t); o.stop(t + .35);
  },
  shot(pos) {
    if (!AC) return; const t = AC.currentTime, master = spatial(pos);
    const n = AC.createBufferSource(); n.buffer = noiseBuf; n.playbackRate.value = 0.8 + Math.random() * .2;
    const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(5000, t); f.frequency.exponentialRampToValueAtTime(400, t + .18);
    const g = AC.createGain(); env(g, t, .002, .9, .22); n.connect(f).connect(g).connect(master); n.start(t, Math.random()); n.stop(t + .3);
    const o = AC.createOscillator(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(40, t + .12);
    const g2 = AC.createGain(); env(g2, t, .002, .8, .14); o.connect(g2).connect(master); o.start(t); o.stop(t + .2);
  },
  click(freq = 1800, vol = .25) {
    if (!AC) return; const t = AC.currentTime; const o = AC.createOscillator(); o.type = 'square'; o.frequency.value = freq;
    const g = AC.createGain(); env(g, t, .001, vol, .04); o.connect(g).connect(master); o.start(t); o.stop(t + .06);
  },
  empty() { this.click(900, .2); },
  hit(head) { if (!AC) return; const t = AC.currentTime; const o = AC.createOscillator(); o.type = 'triangle'; o.frequency.value = head ? 1400 : 900; const g = AC.createGain(); env(g, t, .001, .18, .06); o.connect(g).connect(master); o.start(t); o.stop(t + .1); },
  hurt() {
    if (!AC) return; const t = AC.currentTime; const o = AC.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(50, t + .3);
    const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500; const g = AC.createGain(); env(g, t, .005, .5, .3); o.connect(f).connect(g).connect(master); o.start(t); o.stop(t + .4);
  },
  scream(pos, pitch = 1) {
    if (!AC) return; const t = AC.currentTime; const out = spatial(pos);
    for (let i = 0; i < 3; i++) {
      const o = AC.createOscillator(); o.type = 'sawtooth';
      const base = (700 + i * 37) * pitch; o.frequency.setValueAtTime(base, t); o.frequency.exponentialRampToValueAtTime(base * 0.45, t + 1.1);
      const lfo = AC.createOscillator(); lfo.frequency.value = 9 + i * 2; const lg = AC.createGain(); lg.gain.value = 30 * pitch; lfo.connect(lg).connect(o.frequency);
      const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1200 * pitch; f.Q.value = 2;
      const g = AC.createGain(); env(g, t, .08, .12, 1.1); o.connect(f).connect(g).connect(out); o.start(t); lfo.start(t); o.stop(t + 1.3); lfo.stop(t + 1.3);
    }
  },
  whisper(pos) {
    if (!AC) return; const t = AC.currentTime; const n = AC.createBufferSource(); n.buffer = noiseBuf;
    const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(2500, t); f.frequency.linearRampToValueAtTime(900, t + .6); f.Q.value = 6;
    const g = AC.createGain(); env(g, t, .05, .5, .6); n.connect(f).connect(g).connect(spatial(pos)); n.start(t, Math.random()); n.stop(t + .8);
  },
  charge(pos) { // 파동 준비: 점점 높아지는 울림
    if (!AC) return; const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(60, t); o.frequency.exponentialRampToValueAtTime(320, t + SHOCK.windup);
    const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    env(g, t, SHOCK.windup * 0.85, 1, .2); o.connect(f).connect(g).connect(spatial(pos)); o.start(t); o.stop(t + SHOCK.windup + .2);
  },
  slam(pos) { // 내리침
    if (!AC) return; const t = AC.currentTime, out = spatial(pos), o = AC.createOscillator(), g = AC.createGain();
    o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(28, t + .6); env(g, t, .005, 2, .7); o.connect(g).connect(out); o.start(t); o.stop(t + .8);
    const n = AC.createBufferSource(); n.buffer = noiseBuf; const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700;
    const g2 = AC.createGain(); env(g2, t, .005, 1.4, .8); n.connect(f).connect(g2).connect(out); n.start(t, Math.random()); n.stop(t + 1);
  },
  die(pos) { this.scream(pos, 0.6); },
  knock(pos) { // 귀신이 문을 두드림
    if (!AC) return; const t = AC.currentTime, out = spatial(pos), o = AC.createOscillator(), g = AC.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(55, t + .12); env(g, t, .003, 1.5, .16); o.connect(g).connect(out); o.start(t); o.stop(t + .2);
  },
  door(pos, open) { // 삐걱 + 닫힐 때 쿵
    if (!AC) return; const t = AC.currentTime, out = spatial(pos), o = AC.createOscillator(), f = AC.createBiquadFilter(), g = AC.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(open ? 95 : 130, t); o.frequency.linearRampToValueAtTime(open ? 150 : 90, t + .3); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 5;
    env(g, t, .04, .5, .28); o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + .36);
    if (!open) setTimeout(() => this.knock(pos), 280);
  },
  swing() {
    if (!AC) return; const t = AC.currentTime; const n = AC.createBufferSource(); n.buffer = noiseBuf;
    const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2; f.frequency.setValueAtTime(600, t); f.frequency.exponentialRampToValueAtTime(3500, t + .18);
    const g = AC.createGain(); env(g, t, .03, .45, .2); n.connect(f).connect(g).connect(master); n.start(t, Math.random()); n.stop(t + .3);
  },
  slide() {
    if (!AC) return; const t = AC.currentTime; const n = AC.createBufferSource(); n.buffer = noiseBuf;
    const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.8; f.frequency.setValueAtTime(1600, t); f.frequency.exponentialRampToValueAtTime(350, t + .55);
    const g = AC.createGain(); env(g, t, .03, .5, .55); n.connect(f).connect(g).connect(master); n.start(t, Math.random()); n.stop(t + .65);
  },
  meow(pos, vol = 0.8) { // 야옹
    if (!AC) return; const t = AC.currentTime, out = spatial(pos), g = AC.createGain(), f = AC.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.6;
    f.frequency.setValueAtTime(900, t); f.frequency.linearRampToValueAtTime(2300, t + .22); f.frequency.linearRampToValueAtTime(800, t + .75);
    for (const [type, k] of [['sawtooth', 1], ['triangle', 2]]) { const o = AC.createOscillator(); o.type = type; o.frequency.setValueAtTime(430 * k, t); o.frequency.linearRampToValueAtTime(680 * k, t + .2); o.frequency.exponentialRampToValueAtTime(380 * k, t + .8); o.connect(f); o.start(t); o.stop(t + .9); }
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + .1); g.gain.setValueAtTime(vol, t + .35); g.gain.exponentialRampToValueAtTime(0.0001, t + .85); f.connect(g).connect(out);
  },
  whoosh(pos) { // 기사의 칼 휘두름
    if (!AC) return; const t = AC.currentTime; const n = AC.createBufferSource(); n.buffer = noiseBuf;
    const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2; f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(2600, t + .22);
    const g = AC.createGain(); env(g, t, .04, .6, .25); n.connect(f).connect(g).connect(spatial(pos)); n.start(t, Math.random()); n.stop(t + .35);
  },
  slash() {
    if (!AC) return; const t = AC.currentTime; const n = AC.createBufferSource(); n.buffer = noiseBuf;
    const f = AC.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1500; const g = AC.createGain(); env(g, t, .002, .6, .12);
    n.connect(f).connect(g).connect(master); n.start(t, Math.random()); n.stop(t + .2);
    const o = AC.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(60, t + .15);
    const g2 = AC.createGain(); env(g2, t, .002, .5, .15); o.connect(g2).connect(master); o.start(t); o.stop(t + .2);
  },
  pickup() { if (!AC) return; const t = AC.currentTime; [660, 990].forEach((fr, i) => { const o = AC.createOscillator(); o.frequency.value = fr; const g = AC.createGain(); env(g, t + i * .07, .005, .25, .12); o.connect(g).connect(master); o.start(t + i * .07); o.stop(t + i * .07 + .2); }); },
  heartbeat() { if (!AC) return; const t = AC.currentTime; [0, .22].forEach(d => { const o = AC.createOscillator(); o.frequency.setValueAtTime(60, t + d); o.frequency.exponentialRampToValueAtTime(30, t + d + .15); const g = AC.createGain(); env(g, t + d, .01, .7, .15); o.connect(g).connect(master); o.start(t + d); o.stop(t + d + .25); }); },
  wave() { if (!AC) return; const t = AC.currentTime; const o = AC.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 55; const o2 = AC.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = 58.3; const f = AC.createBiquadFilter(); f.frequency.value = 300; const g = AC.createGain(); env(g, t, .3, .35, 2.2); o.connect(f); o2.connect(f); f.connect(g).connect(master); o.start(t); o2.start(t); o.stop(t + 2.6); o2.stop(t + 2.6); },
};
let windNode = null, windGain = null;
function startWind() {
  if (!AC || windNode) return;
  const n = AC.createBufferSource(); n.buffer = noiseBuf; n.loop = true;
  const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 400; f.Q.value = 0.7;
  const lfo = AC.createOscillator(); lfo.frequency.value = 0.08; const lg = AC.createGain(); lg.gain.value = 250; lfo.connect(lg).connect(f.frequency);
  const g = AC.createGain(); g.gain.value = 0.08; n.connect(f).connect(g).connect(master); n.start(); lfo.start(); windNode = n; windGain = g;
}

// ───────────────────────── 모델 로드 ─────────────────────────
const loader = new GLTFLoader();
const loadProg = {};
const loadGLB = (url) => new Promise((res, rej) => loader.load(url, g => res(g), e => {
  loadProg[url] = e.total ? e.loaded / e.total : 0.5;
  const v = Object.values(loadProg); document.getElementById('loadfill').style.width = (v.reduce((a, b) => a + b, 0) / 27 * 100) + '%';
}, rej));
let momoGeo = null, momoGeoHi = null, momoGeoLow = null;
let matronGeo = null, matronGeoHi = null, matronGeoLow = null, eyeTex = null;
const gunRoot = new THREE.Group(); camera.add(gunRoot);
const gunKick = new THREE.Group(); gunRoot.add(gunKick);
// 카타나 뷰모델: katanaRoot(위치/흔들림) → katanaSwing(베기 애니메이션 회전) → 메시
const katanaRoot = new THREE.Group(); camera.add(katanaRoot);
const katanaSwing = new THREE.Group(); katanaRoot.add(katanaSwing);
katanaRoot.visible = false;
const muzzle = new THREE.Object3D(), muzzleSg = new THREE.Object3D();
let endGeo = null, catGeo = null, knight = null; // createKnight 결과 (한 명뿐이라 모델을 다시 씀)
let akModel, sgModel, shelfGeo, shellGeo = null;
let flash, flashLight;

// 모모 모델의 오른쪽 들어 올린 팔(손가락 든 팔)을 삼각형 단위로 잘라냄
// 모델 좌표(바닥 y=0, 정면 +Z): 몸통 반폭은 약 0.25, 팔은 x>0.27 · y>0.62 · z>0.15 영역
function removeArm(geo) {
  const P = geo.attributes.position, src = geo.index.array, keep = [];
  for (let i = 0; i < src.length; i += 3) {
    const a = src[i], b = src[i + 1], c = src[i + 2];
    const x = (P.getX(a) + P.getX(b) + P.getX(c)) / 3, y = (P.getY(a) + P.getY(b) + P.getY(c)) / 3, z = (P.getZ(a) + P.getZ(b) + P.getZ(c)) / 3;
    if (x > 0.27 && y > 0.62 && z > 0.15) continue;
    keep.push(a, b, c);
  }
  geo.setIndex(keep);
}
function makeIcon(geo, id, tilt) {
  const W = 220, H = 80, r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  r.setSize(W, H); r.setPixelRatio(2);
  const sc = new THREE.Scene(), m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xe8e8e8 }));
  geo.computeBoundingBox(); const bb = geo.boundingBox, c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
  m.position.set(-c.x, -c.y, -c.z); const g = new THREE.Group(); g.add(m); g.rotation.z = tilt; sc.add(g);
  const half = Math.max(sz.x / 2 / (W / H), sz.y / 2) * 1.08;
  const cam = new THREE.OrthographicCamera(-half * W / H, half * W / H, half, -half, -10, 10); cam.position.z = 5;
  r.render(sc, cam);
  const img = document.getElementById(id); if (img) img.src = r.domElement.toDataURL('image/png');
  r.dispose(); r.forceContextLoss?.();
}
async function loadAssets() {
  const names = ['ak47', 'katana', 'magazine', 'momo_lod', 'momo_low', 'matron_hi', 'matron_lo', 'house_villa', 'house_villa_lo', 'house_apt', 'house_apt_lo', 'pines_hi', 'pines_lo', 'mossy_hi', 'mossy_lo', 'sentinels_hi', 'sentinels_lo', 'shotgun', 'shelf', 'shells', 'knight', 'cat', 'door_leaf', 'door_frame', 'moon', 'home', 'hero'];
  const [loaded, houseGrids] = await Promise.all([Promise.all(names.map(n => loadGLB(`models/${n}.glb?v=10`))),
    Promise.all(['villa', 'apt'].map(k => fetch(`models/house_${k}.json?v=2`).then(r => r.json())))]);
  const G2 = {}; names.forEach((n, i) => loaded[i].scene.traverse(o => { if (o.isMesh) G2[n] = o.geometry; }));
  const [ak, , , momo, momoLow] = loaded;
  // 카타나: 원본은 칼끝 -X, 손잡이 +X. 손잡이(x≈0.65)를 손 위치(피벗)에 맞추고 칼날이 위로 서게
  const kg = G2.katana; kg.computeVertexNormals();
  { const P = kg.attributes.position, C = new Float32Array(P.count * 3), steel = new THREE.Color(0xc9ccd2), wrap = new THREE.Color(0x231616), gold = new THREE.Color(0x8a6a2a), cc = new THREE.Color();
    for (let i = 0; i < P.count; i++) { const x = P.getX(i); cc.copy(x > 0.45 ? wrap : x > 0.36 ? gold : steel); C.set([cc.r, cc.g, cc.b], i * 3); }
    kg.setAttribute('color', new THREE.BufferAttribute(C, 3)); }
  const kat = new THREE.Mesh(kg, new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.75, roughness: 0.28, fog: false }));
  const KS = 0.62; kat.scale.setScalar(KS); kat.rotation.z = -Math.PI / 2; kat.position.y = 0.65 * KS;
  katanaSwing.add(kat);
  setTimeout(() => { knight = createKnight(loaded[names.indexOf('knight')], { gun: akModel, shotgun: sgModel, katana: kat }); }); // 총 모델이 준비된 뒤
  // HUD 무기 슬롯 아이콘: 실제 모델을 실루엣으로 렌더링 (AK는 총구 -X, 카타나는 칼끝 -X → 둘 다 왼쪽을 향함)
  makeIcon(G2.ak47, 'icon-gun', 0); makeIcon(kg, 'icon-katana', 0.18); makeIcon(G2.shotgun, 'icon-shotgun', 0);
  { // 달: 스스로 빛나는 구. 하늘과 함께 카메라를 따라다녀 가까워지지 않음
    const m = new THREE.Mesh(G2.moon, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })); m.material.color.setScalar(1.5);
    m.scale.setScalar(MOON_R); m.position.copy(MOON_DIR).multiplyScalar(1000); m.lookAt(0, 0, 0); m.renderOrder = -1; skyRoot.add(m);
  }
  endGeo = { home: G2.home, hero: G2.hero };
  magGeo = G2.magazine; magGeo.computeVertexNormals(); magGeo.center();
  buildProps({
    pines: { hi: G2.pines_hi, lo: G2.pines_lo }, mossy: { hi: G2.mossy_hi, lo: G2.mossy_lo }, sentinels: { hi: G2.sentinels_hi, lo: G2.sentinels_lo },
  });
  // AK: 원본은 총구가 -X, 위가 +Y. 나무 부분에 색 입히기
  let akMesh; ak.scene.traverse(o => { if (o.isMesh) akMesh = o; });
  const g = akMesh.geometry; g.computeVertexNormals();
  const P = g.attributes.position, C = new Float32Array(P.count * 3);
  const metal = new THREE.Color(0x2b2b2e), wood = new THREE.Color(0x6b3a1e), cc = new THREE.Color();
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i);
    const isStock = x > 0.42;
    const isGuard = x > -0.52 && x < -0.18 && y > -0.06 && y < 0.13;
    const isGrip = x > 0.12 && x < 0.38 && y < -0.04;
    cc.copy(isStock || isGuard || isGrip ? wood : metal);
    C.set([cc.r, cc.g, cc.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(C, 3));
  const gun = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.45, fog: false }));
  gun.rotation.y = -Math.PI / 2; // -X → -Z(카메라 정면)
  gun.scale.setScalar(0.3);
  gunKick.add(gun); akModel = gun;
  // 샷건: 총구 -X, 길이 1. 가늠쇠 윗면(y=0.288)을 조준할 때 눈높이(0.088)에 거의 맞춤
  G2.shotgun.computeVertexNormals(); G2.shells.computeVertexNormals(); G2.cat.computeVertexNormals(); catGeo = G2.cat; shellGeo = G2.shells; shelfGeo = G2.shelf;
  sgModel = new THREE.Mesh(G2.shotgun, new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.5, fog: false }));
  sgModel.rotation.y = -Math.PI / 2; sgModel.scale.setScalar(0.66); sgModel.position.set(0, 0.07 - 0.288 * 0.66, -0.2); sgModel.visible = false; gunKick.add(sgModel);
  muzzleSg.position.set(-0.52, 0.22, 0); muzzleSg.scale.setScalar(0.6); sgModel.add(muzzleSg);
  muzzle.position.set(-0.98, 0.12, 0); gun.add(muzzle);

  // 머즐 플래시
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'); const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,220,1)'); gr.addColorStop(.3, 'rgba(255,190,60,.9)'); gr.addColorStop(1, 'rgba(255,80,0,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  flash.scale.setScalar(0.9); flash.visible = false; muzzle.add(flash);
  flashLight = new THREE.PointLight(0xffaa44, 0, 18, 2); camera.add(flashLight); flashLight.position.set(0.2, -0.1, -1);
  const gunLight = new THREE.PointLight(0xc8d4ff, 0.6, 1.5, 1); gunLight.position.set(0.1, 0.3, 0); camera.add(gunLight);

  // 귀신
  momo.scene.traverse(o => { if (o.isMesh) momoGeoHi = o.geometry; });
  momoLow.scene.traverse(o => { if (o.isMesh) momoGeoLow = o.geometry; });
  for (const g2 of [momoGeoHi, momoGeoLow]) { removeArm(g2); g2.computeVertexNormals(); g2.computeBoundingSphere(); }
  momoGeo = QUALITY[settings.quality].lowModel ? momoGeoLow : momoGeoHi;
  // 보스: 할로우 매트론 (참고 이미지를 정면 투영해 정점 색을 구운 모델, tools/bake_matron.py)
  matronGeoHi = G2.matron_hi; matronGeoLow = G2.matron_lo;
  for (const g2 of [matronGeoHi, matronGeoLow]) { g2.computeVertexNormals(); g2.computeBoundingSphere(); }
  matronGeo = QUALITY[settings.quality].lowModel ? matronGeoLow : matronGeoHi;
  buildHouses({ villa: { hi: G2.house_villa, lo: G2.house_villa_lo, grid: houseGrids[0] }, apt: { hi: G2.house_apt, lo: G2.house_apt_lo, grid: houseGrids[1] } });
  buildDoors(G2.door_leaf, G2.door_frame);
  { const c2 = document.createElement('canvas'); c2.width = c2.height = 64; const x2 = c2.getContext('2d');
    const gr2 = x2.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr2.addColorStop(0, 'rgba(255,230,170,1)'); gr2.addColorStop(.25, 'rgba(255,120,40,.85)'); gr2.addColorStop(1, 'rgba(120,0,0,0)');
    x2.fillStyle = gr2; x2.fillRect(0, 0, 64, 64); eyeTex = new THREE.CanvasTexture(c2); }
}

// ───────────────────────── 집 / 구급상자 ─────────────────────────
const houseLight = new THREE.PointLight(0xffc68a, 0, 16, 1.6); scene.add(houseLight); // 집 안에서만 켜지는 따뜻한 불빛
const medkits = []; // extra: 샌드박스 구급상자 배수로만 나오는 자리
const MED_MAX = 5;  // 샌드박스 구급상자 배수 최대 (menu.js 슬라이더와 같게)
function extraMedSpots(H) { // 문에서 걸어갈 수 있는 실내 칸 중 기존 자리·서로와 떨어진 곳
  const g = H.g, m = H.nav.mask(0.25), cells = [], out = [];
  for (let k = 1; k < g.nz - 1; k++) for (let i = 1; i < g.nx - 1; i++) {
    let ok = true; for (let a = -1; a <= 1 && ok; a++) for (let b = -1; b <= 1; b++) if (g.flags[(k + a) * g.nx + i + b] !== 2) ok = false;
    const x = g.x0 + (i + .5) * g.cell, z = g.z0 + (k + .5) * g.cell; if (ok && m[H.nav.cellAt(x, z)]) cells.push([x, z]);
  }
  while (out.length < g.heal.length * (MED_MAX - 1) && cells.length) { // 가장 먼 칸부터
    let best = null, bd = 0; for (const c of cells) { let d = Infinity; for (const o of [...g.heal, ...out]) d = Math.min(d, Math.hypot(o[0] - c[0], o[1] - c[1])); if (d > bd) { bd = d; best = c; } }
    if (!best || bd < 0.6) break; out.push(best);
  }
  return out;
}
function buildHouses(defs) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); // 빌라 벽은 한 겹이라 안쪽에서도 보이게
  for (const d of Object.values(defs)) {
    for (const g of [d.hi, d.lo]) { g.computeVertexNormals(); g.computeBoundingSphere(); }
    const j = d.grid; j.floor = Int16Array.from(j.floor); j.top = Int16Array.from(j.top); j.ceil = Int16Array.from(j.ceil); j.flags = Uint8Array.from(j.flags);
    for (const o of DOORWAYS[d === defs.villa ? 'villa' : 'apt']) clearDoorway(j, o);
    j.shelves = placeShelves(j, SHELF.count[d === defs.villa ? 'villa' : 'apt']);
  }
  for (const H of HOUSES) {
    const d = defs[H.kind]; H.geo = d; H.g = d.grid; H.nav = d.grid.nav || (d.grid.nav = createNavGrid(d.grid)); H.fields = new Map();
    H.mesh = new THREE.Mesh(QUALITY[settings.quality].lowModel ? d.lo : d.hi, mat);
    H.mesh.position.set(H.x, H.y, H.z); H.mesh.rotation.y = H.yaw; scene.add(H.mesh);
  }
  // 구급상자: 흰 상자에 빨간 십자, 어둠 속에서도 보이게 은은히 빛남
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  x.fillStyle = '#e8e8e8'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#c81818'; x.fillRect(24, 10, 16, 44); x.fillRect(10, 24, 44, 16);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const medMat = new THREE.MeshLambertMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.45 });
  const medGeo = new THREE.BoxGeometry(0.5, 0.32, 0.32);
  for (const H of HOUSES) for (const [n, [hx, hz]] of [...H.g.heal, ...extraMedSpots(H)].entries()) {
    const [wx, wz] = toWorld(H, hx, hz), y = groundAt(wx, wz) + 0.45, extra = n >= H.g.heal.length;
    const m = new THREE.Mesh(medGeo, medMat); m.position.set(wx, y, wz); m.visible = !extra; scene.add(m);
    medkits.push({ mesh: m, y, taken: extra, extra });
  }
  // 선반: 앞면 +Z. 가운데 판(높이의 48%) 위에 샷건 탄약이 놓임
  const shelfMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  for (const H of HOUSES) for (const s of H.g.shelves) {
    const [wx, wz] = toWorld(H, s.x, s.z), yaw = H.yaw + s.yaw, y = H.y + s.y;
    const m = new THREE.Mesh(shelfGeo, shelfMat); m.scale.setScalar(SHELF.height); m.position.set(wx, y, wz); m.rotation.y = yaw; scene.add(m);
    const b = new THREE.Mesh(shellGeo, shellMat); b.scale.setScalar(0.3); b.position.set(wx, y + SHELF.height * 0.485, wz); b.rotation.y = yaw + 0.3; b.visible = false; scene.add(b);
    shelves.push({ mesh: b, x: wx, z: wz, y, n: 0 });
  }
}
const shelves = [];
function restockShelves() { // 웨이브마다 새로 뽑음
  for (const s of shelves) {
    const [a, b] = SHELF.shells;
    s.n = Math.random() < SHELF.chance ? ammoN(a + Math.floor(Math.random() * (b - a + 1))) : 0;
    s.mesh.visible = s.n > 0;
  }
}
// 탄약 줍기: 실제로 얻은 수 반환 (가득이면 0)
function gainAmmo(gun, n) {
  const A = G.ammo[gun], W = GUNS[gun], max = resMax(gun), got = Math.min(n, max - A.res);
  if (got <= 0) { if (!$('pickup').classList.contains('show')) pickupToast(`${W.name} 예비 탄약 가득 (최대 ${max})`); return 0; }
  A.res += got; pickupToast(`+${got} ${W.name} 탄약${A.res >= max ? ` (최대 ${max})` : ''}`); sfx.pickup(); return got;
}
// 아이템 줍기: 몸에 직접 닿아야 함. 수평 TOUCH(m) 안 + 아이템 높이가 발밑~머리 사이 (뛰거나 날아서 위로 지나가면 안 주워짐)
const TOUCH = 1.2;
const touching = (x, y, z) => { const p = player.pos; return Math.hypot(x - p.x, z - p.z) < TOUCH && y > p.y - 0.2 && y < p.y + HEAD + 0.2; };
function resetMedkits() { // 기본 자리부터 채우고, 배수가 1보다 크면 추가 자리까지 (같은 묶음 안에서는 무작위)
  const base = medkits.filter(k => !k.extra).length, n = Math.round(base * (SBX()?.healMul ?? 1));
  const order = medkits.map(k => [k, (k.extra ? 1 : 0) + Math.random()]).sort((a, b) => a[1] - b[1]);
  order.forEach(([k], i) => { k.taken = i >= n; k.mesh.visible = !k.taken; });
}
function updateHouses(dt) {
  const ind = underRoof(player.pos.x, player.pos.y, player.pos.z), cave = CAVE && Math.hypot(CAVE.cat.position.x - player.pos.x, CAVE.cat.position.z - player.pos.z) < 40 && player.pos.y < CAVE.y + 12; G.indoor = !!ind;
  houseLight.intensity += ((ind || cave ? 14 : 0) - houseLight.intensity) * Math.min(1, dt * 4);
  if (cave) houseLight.position.set(CAVE.lx, CAVE.y + 2.4, CAVE.lz); // 동굴 안 불빛
  else houseLight.position.set(player.pos.x, player.pos.y + 2.1, player.pos.z);
  if (windGain) windGain.gain.value += ((ind ? 0.025 : 0.08) - windGain.gain.value) * Math.min(1, dt * 3); // 집 안은 바람 소리 작게
  for (const s of shelves) if (s.n > 0 && touching(s.x, s.mesh.position.y, s.z) && !wallBetween(s)) {
    s.n -= gainAmmo('shotgun', s.n); s.mesh.visible = s.n > 0; // 다 못 담으면 남겨 둠
  }
  const max = pstat().hp, heal = SBX()?.healAmount ?? CFG.heal;
  for (const k of medkits) {
    if (k.taken) continue;
    k.mesh.rotation.y += dt * 1.5; k.mesh.position.y = k.y + Math.sin(G.time * 2.5) * 0.06;
    if (!touching(k.mesh.position.x, k.y, k.mesh.position.z)) continue;
    if (G.hp >= max) { if (!$('pickup').classList.contains('show')) pickupToast('체력 가득'); continue; }
    const got = Math.min(heal, max - G.hp); G.hp += got; k.taken = true; k.mesh.visible = false;
    pickupToast(`+${Math.round(got)} 체력`); sfx.click(1500, .3); sfx.click(2000, .2);
  }
}

// ───────────────────────── 이펙트 ─────────────────────────
const tracers = [];
const tracerMat = new THREE.LineBasicMaterial({ color: 0xffdd88, transparent: true, opacity: 0.8 });
function addTracer(a, b) {
  const g = new THREE.BufferGeometry().setFromPoints([a, b]);
  const l = new THREE.Line(g, tracerMat.clone()); scene.add(l); tracers.push({ l, t: 0.06 });
}
const sparks = [];
const sparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
function burst(p, color, n = 8, speed = 4) {
  const mat = new THREE.MeshBasicMaterial({ color });
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(sparkGeo, mat); m.position.copy(p); scene.add(m);
    sparks.push({ m, v: new THREE.Vector3((Math.random() - .5) * speed, Math.random() * speed, (Math.random() - .5) * speed), t: 0.4 + Math.random() * .3 });
  }
}

// ───────────────────────── 상태 ─────────────────────────
const $ = (id) => document.getElementById(id);
const ui = {
  hud: $('hud'), loading: $('loading'), fps: $('fps'),
  wave: $('wave'), enemies: $('enemies'), banner: $('banner'), hp: $('hpfill'), hpt: $('hptext'), st: $('stfill'), stt: $('sttext'),
  mag: $('mag'), reserve: $('reserve'), reloadtip: $('reloadtip'), score: $('score'), map: $('minimap'), bossbars: $('bossbars'), vig: $('vignette'),
  hit: $('hitmarker'), cross: $('crosshair'), touchEl: $('touch'), indoor: $('indoor'),
  slotSg: $('slot-shotgun'), slotSgAmmo: $('slot-sgammo'), keySg: $('key-shotgun'), slotGun: $('slot-gun'), slotKat: $('slot-katana'), slotAmmo: $('slot-ammo'), keyGun: $('key-gun'), keyKat: $('key-katana'), slotState: $('slot-state'),
};

let G; // 게임 상태
const player = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: 0, pitch: 0, onGround: true };
const enemies = [], pickups = [];

const D = () => DIFFICULTY[SBX()?.diff || G?.diff || settings.difficulty]; // 샌드박스는 자기 난이도를 따로 씀
const cleave = () => SBX()?.cleave ?? !!D().cleave; // 카타나 다중 타격 (기사 카타나도 같이)
// 샌드박스: G.sandbox면 settings.sandbox 값을 실시간으로 읽음 (게임 중 일시정지 → 샌드박스 조정으로 바로 바뀜)
const SBX = () => (G?.sandbox ? settings.sandbox : null);
function pstat() {
  const s = SBX();
  return s ? { hp: s.playerHP, sta: s.stamina, gun: s.gunDmg, kat: s.katanaDmg, speed: s.moveSpeed, jump: s.jump }
    : { hp: CFG.playerHP, sta: CFG.stamina, gun: CFG.dmg, kat: KATANA.dmg, speed: 1, jump: 1 };
}
// 탄약 배수: 난이도 × 샌드박스. 배수를 올리면 예비 탄약 한도도 같이 늘어남 (안 그러면 금방 가득 차서 소용없음)
const sbAmmo = () => SBX()?.ammoMul ?? 1;
const ammoN = (n, k = D().ammo) => { const m = k * sbAmmo(); return m > 0 ? Math.max(1, Math.round(n * m)) : 0; };
const resMax = gun => Math.round(GUNS[gun].max * Math.max(1, sbAmmo()));
const totalWaves = () => (SBX() ? Math.round(SBX().waves) : CFG.waves);
function bossCfg(kind) {
  const s = SBX();
  if (!s) return kind === 'final' ? CFG.bossFinal : CFG.bossMid;
  return kind === 'final' ? { size: s.midSize * s.finalSize, hp: s.finalHp, dmg: s.finalDmg, speed: s.finalSpeed }
    : { size: s.midSize, hp: s.midHp, dmg: s.midDmg, speed: s.midSpeed };
}
function clearWorld() {
  enemies.forEach(e => scene.remove(e.mesh)); enemies.length = 0;
  pickups.forEach(p => scene.remove(p.mesh)); pickups.length = 0;
  clearShocks(); removeAlly(); removeCave(); ending.remove();
}
function newGame(sandbox = false) {
  enemies.forEach(e => scene.remove(e.mesh)); enemies.length = 0;
  pickups.forEach(p => scene.remove(p.mesh)); pickups.length = 0;
  clearShocks(); removeAlly(); removeCave(); ending.remove();
  G = {
    state: 'intermission', wave: 0, timer: 3, toSpawn: 0, spawnCd: 0, stats: null,
    hp: CFG.playerHP, sta: CFG.stamina, staCd: 0, exhausted: false,
    ammo: Object.fromEntries(Object.entries(GUNS).map(([k, g]) => [k, { mag: g.mag, res: 0 }])), reloading: 0, fireCd: 0, ads: 0, diff: settings.difficulty,
    weapon: 'gun', switchT: 0, swingT: -1, swingHit: false,
    kills: 0, heads: 0, shots: 0, hits: 0, score: 0, time: 0,
    recoil: 0, shake: 0, hurtFlash: 0, beatCd: 0, bob: 0, paused: false, over: false, sandbox, bossLeft: 0, shockGap: 0, ally: null, talk: null, slide: 0, slideCd: 0, slideX: 0, slideZ: 0, slideAmt: 0,
  };
  G.hp = pstat().hp; G.sta = pstat().sta; resetDoors();
  for (const k in GUNS) G.ammo[k].res = Math.min(resMax(k), ammoN(GUNS[k].start));
  if (sandbox) G.wave = Math.min(Math.round(settings.sandbox.startWave), totalWaves()) - 1;
  player.pos.set(0, heightAt(0, 0), 0); player.vel.set(0, 0, 0); player.yaw = 0; player.pitch = 0;
  nextWave();
}

// 탄약 획득 알림은 웨이브 배너와 따로 표시 (배너를 덮어쓰지 않게)
function pickupToast(text) {
  const el = $('pickup'); el.textContent = text; el.classList.add('show');
  clearTimeout(pickupToast.t); pickupToast.t = setTimeout(() => el.classList.remove('show'), 1200);
}
function banner(html, dur = 2.5) {
  ui.banner.innerHTML = html; ui.banner.classList.add('show');
  clearTimeout(banner.t); banner.t = setTimeout(() => ui.banner.classList.remove('show'), dur * 1000);
}

function nextWave() {
  G.wave++;
  restockShelves();
  resetMedkits(); // 구급상자는 웨이브마다 다시 채워짐
  G.stats = waveStats(G.wave);
  const d = D(); G.stats.hp = Math.round(G.stats.hp * d.hp); G.stats.speed *= d.speed; G.stats.dmg *= d.dmg;
  const s = G.stats, sb = SBX();
  // 일반 귀신 값 (n*) / 보스는 배율 적용 전 웨이브 값(hp, dmg, speed)에 보스 배율을 곱함
  s.nHp = Math.max(1, Math.round(s.hp * (sb ? sb.hp : 1))); s.nDmg = s.dmg * (sb ? sb.dmg : 1); s.nSpeed = s.speed * (sb ? sb.speed : 1);
  if (sb) {
    s.count = Math.max(1, Math.round(s.count * sb.count)); s.maxAlive = Math.max(s.maxAlive, Math.min(60, Math.ceil(s.maxAlive * sb.count)));
    s.boss = G.wave === totalWaves() && sb.finalBoss ? 'final' : sb.midEvery > 0 && G.wave % Math.round(sb.midEvery) === 0 ? 'mid' : false;
  }
  G.bossLeft = s.boss ? (sb ? Math.round(sb.bossCount) : 1) : 0;
  G.toSpawn = s.count + G.bossLeft;
  G.state = 'intermission';
  G.timer = sb ? (G.wave === 1 ? Math.min(3, sb.breakTime) : sb.breakTime) : G.wave === 1 ? 3 : 7;
  const bossMsg = s.boss === 'final' ? '⚠ 최종보스 · 할로우 매트론' : s.boss ? '⚠ 중간보스 · 할로우 매트론' : '';
  banner(`WAVE ${G.wave}${bossMsg ? `<br><small>${bossMsg}</small>` : ''}<br><small>귀신 ${s.count}마리 · 체력 ${s.nHp} · 속도 ${s.nSpeed.toFixed(1)}</small>`, 4);
  sfx.wave();
  speak(s.boss === 'final' ? `마지막 웨이브. 할로우 매트론이 깨어난다` : s.boss ? `웨이브 ${G.wave}. 할로우 매트론이 나타난다` : `웨이브 ${G.wave}`);
}

function spawnEnemy(boss = false) {
  const s = G.stats, B = boss ? bossCfg(boss) : null;
  const mat = B
    ? new THREE.MeshStandardMaterial({ vertexColors: true, color: new THREE.Color(1.7, 1.7, 1.7), roughness: 0.9, metalness: 0, emissive: 0x000000, transparent: true, opacity: 1 }) // 밤에도 보이게 밝게
    : new THREE.MeshStandardMaterial({ color: 0xc9cbc6, roughness: 0.85, metalness: 0, emissive: 0x000000, transparent: true, opacity: 1 });
  const mesh = new THREE.Mesh(B ? matronGeo : momoGeo, mat);
  const scale = B ? CFG.normalScale * B.size : (1.15 + Math.random() * 0.15) * (SBX()?.size ?? 1);
  mesh.scale.setScalar(scale);
  if (B) { // 가슴의 눈이 어둠 속에서 빛남
    const eye = new THREE.Sprite(new THREE.SpriteMaterial({ map: eyeTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    eye.position.copy(MATRON_EYE); eye.scale.setScalar(0.22); mesh.add(eye); mesh.userData.eye = eye;
  }
  const R = bodyRadius(scale, !!B);
  let x, z;
  for (let i = 0; i < 60; i++) {
    const a = Math.random() * Math.PI * 2, r = 30 + Math.random() * 25;
    x = player.pos.x + Math.cos(a) * r; z = player.pos.z + Math.sin(a) * r;
    if (spotFree(x, z, R)) break;
  }
  mesh.position.set(x, groundAt(x, z), z);
  scene.add(mesh);
  const hp = Math.max(1, Math.round(B ? s.hp * B.hp : s.nHp));
  const e = {
    mesh, mat, boss, scale, R, hp, maxHp: hp, hb: B ? HITBOX_MATRON : HITBOX,
    speed: (B ? s.speed * B.speed : s.nSpeed) * (0.9 + Math.random() * 0.2),
    dmg: B ? s.dmg * B.dmg : s.nDmg, atkCd: 0, flash: 0, dying: 0, fadeIn: 1, phase: Math.random() * 10,
    blinkCd: 3 + Math.random() * 5, screamCd: 4 + Math.random() * 8, skillCd: 3 + Math.random() * 3, cast: 0, props: [], side: 0, sideT: 0, markT: 0, markX: 0, markZ: 0, stun: 0, backoff: 0,
  };
  enemies.push(e);
  if (Math.random() < 0.5 || boss) sfx.scream(mesh.position, boss ? 0.5 : 1);
}

// 귀신의 히트 판정 구 (모델 로컬 좌표, 스케일 1 기준; 모델은 +Z를 봄)
const HITBOX = [
  { o: new THREE.Vector3(0, 1.55, 0.72), r: 0.3, head: true },
  { o: new THREE.Vector3(0, 0.98, 0.42), r: 0.48, head: false },
  { o: new THREE.Vector3(0, 0.42, 0.05), r: 0.38, head: false },
];
// 할로우 매트론 (스케일 1 기준 높이 1.72, 폭 1.9, 정면 +Z): 머리(가면 셋) · 가슴 눈 · 골반 · 좌우 팔
const HITBOX_MATRON = [
  { o: new THREE.Vector3(0.1, 1.36, 0.18), r: 0.2, head: true },
  { o: new THREE.Vector3(0.1, 0.92, 0.08), r: 0.34, head: false },
  { o: new THREE.Vector3(0, 0.45, 0), r: 0.4, head: false },
  { o: new THREE.Vector3(-0.58, 1.0, 0.1), r: 0.3, head: false },
  { o: new THREE.Vector3(0.6, 0.95, 0.1), r: 0.3, head: false },
];
const MATRON_EYE = new THREE.Vector3(0.11, 0.89, 0.3);
const _v = new THREE.Vector3(), _c = new THREE.Vector3();
function raySphere(ro, rd, c, r) {
  _v.subVectors(ro, c); const b = _v.dot(rd), cc = _v.dot(_v) - r * r, h = b * b - cc;
  if (h < 0) return -1; const t = -b - Math.sqrt(h); return t > 0 ? t : -1;
}
function hitCenter(e, hb, out) {
  const cy = Math.cos(e.mesh.rotation.y), sy = Math.sin(e.mesh.rotation.y);
  const ox = hb.o.x * e.scale, oz = hb.o.z * e.scale;
  return out.set(e.mesh.position.x + ox * cy + oz * sy, e.mesh.position.y + hb.o.y * e.scale, e.mesh.position.z - ox * sy + oz * cy);
}
function terrainHit(ro, rd, maxD) {
  for (let t = 1; t < maxD; t += 0.8) {
    const x = ro.x + rd.x * t, y = ro.y + rd.y * t, z = ro.z + rd.z * t;
    if (y < heightAt(x, z)) return t;
  }
  return -1;
}

function shoot() {
  if (G.reloading > 0) return;
  const A = G.ammo[G.weapon], W = GUNS[G.weapon], sg = G.weapon === 'shotgun';
  if (A.mag <= 0) { sfx.empty(); G.fireCd = 0.25; if (A.res > 0) startReload(); return; }
  if (!SBX()?.infAmmo) A.mag--; G.shots++; G.fireCd = W.interval; if (sg) rumble(0.8, 0.6, 140); else rumble(0.15, 0.35, 50);
  if (sg) { sfx.blast(); setTimeout(() => { if (G && !G.over && !G.paused && G.weapon === 'shotgun') { sfx.click(500, .25); setTimeout(() => sfx.click(800, .25), 110); } }, 330); } // 펌프 소리
  else sfx.shot();
  (sg ? muzzleSg : muzzle).add(flash);
  flash.visible = true; flash.material.rotation = Math.random() * 6.28; flash.userData.t = 0.04; flashLight.intensity = 25;
  G.recoil = Math.min(G.recoil + (sg ? 4 : 1), 6);
  player.pitch += (sg ? 0.07 : 0.024) + Math.random() * 0.01; player.yaw += (Math.random() - .5) * 0.018; // 반동 강화
  G.shake = Math.max(G.shake, sg ? 0.16 : 0.06);
  if (sg) { blastPellets(); return; }

  const moving = Math.hypot(player.vel.x, player.vel.z) > 1;
  const spread = (G.ads > 0.5 ? 0.004 : 0.022) + (moving ? 0.012 : 0) + (player.onGround ? 0 : 0.03) + G.recoil * 0.004;
  const ro = camera.getWorldPosition(new THREE.Vector3());
  const rd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  rd.x += (Math.random() - .5) * spread; rd.y += (Math.random() - .5) * spread; rd.z += (Math.random() - .5) * spread; rd.normalize();

  const h = traceShot(ro, rd, CFG.range), end = ro.clone().addScaledVector(rd, h.d);
  addTracer(muzzle.getWorldPosition(new THREE.Vector3()), end);
  if (h.e) {
    G.hits++;
    h.e.hp -= pstat().gun * (h.head ? CFG.headMul : 1) * falloff('gun', h.d); h.e.flash = 0.08;
    burst(end, h.head ? 0xff2222 : 0x881111, h.head ? 10 : 6);
    hitMarker(h.head); sfx.hit(h.head);
    if (h.e.hp <= 0) killEnemy(h.e, h.head);
  } else if (h.surf) burst(end, SURF[h.surf], 5, 3);
}

const SURF = { ground: 0x6b5a40, wall: 0xb8ad98, rock: 0x8d8f8a };
// 총알이 바위(바닥 바위·산 바위)에 막히는지: 근처 바위만 골라 저폴리 모델의 앞면 삼각형과 검사
const _ray = new THREE.Ray(), _ta = new THREE.Vector3(), _tb = new THREE.Vector3(), _tc = new THREE.Vector3(), _tp = new THREE.Vector3();
function rockHit(ro, rd, maxD) {
  let best = maxD, found = false;
  for (const type of ['mossy', 'sentinels']) {
    const P = PROPS[type]; if (!P.lo) continue;
    const geo = P.lo.geometry, pos = geo.attributes.position, ix = geo.index;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    for (let i = 0; i < P.active; i++) {
      const it = P.list[i]; if (it.off) continue; const dx = it.x - ro.x, dz = it.z - ro.z, reach = it.sc * 2;
      if (dx * dx + dz * dz > (best + reach) ** 2) continue;
      if (!it.inv) { it.inv = it.m.clone().invert(); it.sph = geo.boundingSphere.clone().applyMatrix4(it.m); }
      const s = raySphere(ro, rd, it.sph.center, it.sph.radius), inside = ro.distanceToSquared(it.sph.center) < it.sph.radius ** 2;
      if (!inside && (s < 0 || s > best)) continue;
      _ray.origin.copy(ro).applyMatrix4(it.inv); _ray.direction.copy(rd).transformDirection(it.inv);
      for (let k = 0; k < ix.count; k += 3) {
        _ta.fromBufferAttribute(pos, ix.getX(k)); _tb.fromBufferAttribute(pos, ix.getX(k + 1)); _tc.fromBufferAttribute(pos, ix.getX(k + 2));
        if (!_ray.intersectTriangle(_ta, _tb, _tc, true, _tp)) continue;
        const d = _tp.applyMatrix4(it.m).distanceTo(ro); if (d > 0.2 && d < best) { best = d; found = true; }
      }
    }
  }
  return found ? best : -1;
}

// 광선이 처음 맞는 것: 지형 · 집 벽 · 바위 · 귀신
function traceShot(ro, rd, range) {
  let d = range, e = null, head = false, surf = null;
  const th = terrainHit(ro, rd, d); if (th > 0) { d = th; surf = 'ground'; }
  const hh = houseHit(ro, rd, d); if (hh > 0 && hh < d) { d = hh; surf = 'wall'; }
  const rk = rockHit(ro, rd, d); if (rk > 0) { d = rk; surf = 'rock'; }
  for (const o of enemies) {
    if (o.dying) continue;
    for (const hb of o.hb) { const t = raySphere(ro, rd, hitCenter(o, hb, _c), hb.r * o.scale); if (t > 0 && t < d) { d = t; e = o; head = hb.head; } }
  }
  return { d, e, head, surf };
}
function blastPellets() {
  const W = GUNS.shotgun, ro = camera.getWorldPosition(new THREE.Vector3()), mz = muzzleSg.getWorldPosition(new THREE.Vector3());
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const sp = W.spread + (W.adsSpread - W.spread) * G.ads, dmg = pstat().gun * W.dmgMul, taken = new Map(); let any = false, anyHead = false;
  for (let i = 0; i < W.pellets; i++) {
    const r = sp * Math.sqrt((i + Math.random()) / W.pellets), a = i * 2.4 + Math.random() * 0.8; // 원 안에 고르게
    const rd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
    const h = traceShot(ro, rd, W.range), end = ro.clone().addScaledVector(rd, h.d);
    addTracer(mz, end);
    if (h.e) {
      // 퍼져서 빗나가는 몫까지 합친 한 발 총합이 거리에 반비례하게: 이 거리에서 제대로 겨눴을 때 맞을 산탄 수(need)로 나눠 줌
      // 몸이 커서 더 많이 맞아도 한 마리가 받는 총합은 넘지 않음
      const need = Math.min(W.pellets, Math.max(1, W.pellets * (W.bodyR / (sp * h.d)) ** 2)), had = taken.get(h.e) || 0, part = Math.min(1, need - had);
      if (part > 0) { taken.set(h.e, had + part); h.e.hp -= dmg * part / need * (h.head ? CFG.headMul : 1) * falloff('shotgun', h.d); }
      h.e.flash = 0.08;
      any = true; anyHead ||= h.head; burst(end, h.head ? 0xff2222 : 0x881111, 3);
      if (h.e.hp <= 0) killEnemy(h.e, h.head); // 죽으면 남은 산탄은 뒤로 지나감
    } else if (h.surf) burst(end, SURF[h.surf], 2, 3);
  }
  if (any) { G.hits++; hitMarker(anyHead); sfx.hit(anyHead); }
}

function hitMarker(head) {
  ui.hit.classList.toggle('head', head);
  ui.hit.style.transition = 'none'; ui.hit.style.opacity = 1;
  requestAnimationFrame(() => { ui.hit.style.transition = 'opacity .25s'; ui.hit.style.opacity = 0; });
}

function killEnemy(e, head) {
  e.dying = 0.9; G.kills++; if (head) G.heads++;
  G.score += (e.boss ? 1000 : 100) * G.wave / 3 + (head ? 50 : 0);
  sfx.die(e.mesh.position);
  // 드롭
  const r = Math.random();
  // 체력 회복 아이템은 없음. 탄창만 떨어짐
  if (e.boss) { dropPickup(e.mesh.position, 'ammo', ammoN(60, 1)); dropPickup(e.mesh.position.clone().add(new THREE.Vector3(1.5, 0, 0)), 'ammo', ammoN(60, 1)); }
  else if (r < GUNS.gun.drop) dropPickup(e.mesh.position, 'ammo', ammoN(15 + G.wave * 3));
  // 샷건 탄약은 따로 뽑음: AK 탄창보다 확률도 양도 적음
  const side = e.mesh.position.clone().add(new THREE.Vector3(-0.8, 0, 0));
  if (e.boss) dropPickup(side, 'shell', ammoN(GUNS.shotgun.dropBoss, 1)); else if (Math.random() < GUNS.shotgun.drop) dropPickup(side, 'shell', ammoN(GUNS.shotgun.dropN[0] + Math.floor(Math.random() * (GUNS.shotgun.dropN[1] - GUNS.shotgun.dropN[0] + 1))));
}

// 탄창 픽업: 반투명 탄창 모델, 어두운 숲에서도 보이게 은은히 빛남
let magGeo = new THREE.BoxGeometry(0.2, 0.55, 0.1);
const magMat = new THREE.MeshStandardMaterial({ color: 0xffc860, emissive: 0x7a4a08, emissiveIntensity: 1.2, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.78, depthWrite: false });
const shellMat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x20307a, emissiveIntensity: 0.9 }); // 샷건 탄약: 푸르게 빛남
function dropPickup(pos, type, amount) {
  if (amount <= 0) return;
  const mesh = type === 'shell' ? new THREE.Mesh(shellGeo, shellMat) : new THREE.Mesh(magGeo, magMat);
  mesh.scale.setScalar(type === 'shell' ? 0.4 : 0.32); mesh.rotation.z = 0.25;
  let y = groundAt(pos.x, pos.z); // 바위 위에서 죽은 귀신의 탄약은 바위 위에
  for (const t of propsNear(pos.x, pos.z, 0)) if (t.type !== 'pines' && Math.hypot(pos.x - t.x, pos.z - t.z) < t.r) { const h = propTop(t, pos.x, pos.z); if (h <= pos.y + 0.5) y = Math.max(y, h); }
  mesh.position.set(pos.x, y + 0.6, pos.z);
  scene.add(mesh); pickups.push({ mesh, type, amount, y, life: 40 });
}

function startReload() {
  const A = G.ammo[G.weapon], W = GUNS[G.weapon]; if (!A || G.reloading > 0 || A.mag >= W.mag || A.res <= 0) return;
  G.reloading = W.reload; sfx.click(600, .3);
}

function hurt(dmg) {
  if (SBX()?.god) { G.hurtFlash = 0.25; return; } // 무적: 맞은 표시만
  G.hp -= dmg; G.hurtFlash = 1; G.shake = 0.35; sfx.hurt(); rumble(0.9, 0.6, 220);
  if (G.hp <= 0) { G.hp = 0; endGame(false); }
}

function endGame(win) {
  G.over = true; G.state = 'over';
  document.exitPointerLock?.();
  ui.hud.classList.add('hidden'); showTouch(false); showDialog(false);
  $('intro').classList.add('hidden'); $('over').classList.toggle('win', win);
  menu.show('over', { replace: true });
  $('overtitle').textContent = win ? '고양이를 찾았다' : '사망';
  if (!win) speak('사망'); setMusicMode('menu');
  $('overtitle').style.color = win ? '#4e6' : '#c11';
  const acc = G.shots ? Math.round(G.hits / G.shots * 100) : 0;
  $('overstats').innerHTML = `${G.sandbox ? '<small>샌드박스</small><br>' : ''}${win ? '고양이와 함께 집으로 돌아왔다.<br>' : ''}도달 웨이브 <b>${G.wave} / ${totalWaves()}</b><br>처치 <b>${G.kills}</b> · 헤드샷 <b>${G.heads}</b> · 명중률 <b>${acc}%</b><br>
    생존 시간 <b>${Math.floor(G.time / 60)}분 ${Math.floor(G.time % 60)}초</b><br>점수 <b>${Math.floor(G.score)}</b>`;
}

// ───────────────────────── 흐름 / 입력 ─────────────────────────
let mode = 'loading'; // loading | gate | intro | menu | play | ending
let inputGrace = 0; // 메뉴에서 누른 버튼이 게임 입력으로 새지 않게
let swallowClicksUntil = 0;
addEventListener('click', e => { if (performance.now() < swallowClicksUntil) { e.stopPropagation(); e.preventDefault(); } }, true);
initInput(renderer.domElement);
const lockable = () => !IS_TOUCH;
function lock() {
  if (!lockable()) return;
  try { const p = renderer.domElement.requestPointerLock(); p?.catch?.(() => {}); } catch { /* 거부 */ }
}
let wasLocked = false;
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === renderer.domElement;
  if (!locked && wasLocked && mode === 'play' && G && !G.over && !G.paused) pauseGame();
  wasLocked = locked;
});
renderer.domElement.addEventListener('click', () => { if (mode === 'play' && G && !G.paused && !G.over && !document.pointerLockElement) lock(); });

function pauseGame() {
  if (!G || G.over || G.paused) return;
  G.paused = true; clearInput(); showTouch(false);
  document.exitPointerLock?.();
  menu.show('pause', { replace: true });
}
function resumeGame() {
  menu.hideAll(); G.paused = false; clearInput(); inputGrace = 0.3;
  showTouch(IS_TOUCH); lock();
}
let lastSandbox = false;
function startGame(sandbox = false) {
  lastSandbox = sandbox;
  $('p-sandbox').classList.toggle('hidden', !sandbox);
  AC?.resume(); startWind(); initMusic(AC); setMusicMode('calm'); stopSpeech();
  if (menuMomo) scene.remove(menuMomo);
  applyGraphics();
  clearInput(); resetToggles();
  newGame(sandbox); mode = 'play'; inputGrace = 0.3;
  menu.hideAll(); ui.hud.classList.remove('hidden'); showTouch(IS_TOUCH);
  if (IS_TOUCH) document.documentElement.requestFullscreen?.().catch(() => {});
  lock();
}
function toMainMenu() {
  document.exitPointerLock?.();
  clearWorld(); showDialog(false); G = null; mode = 'menu'; setMusicMode('menu'); houseLight.intensity = 0; if (windGain) windGain.gain.value = 0.08;
  ui.hud.classList.add('hidden'); showTouch(false);
  if (menuMomo) scene.add(menuMomo);
  menu.show('menu', { replace: true });
}
$('m-start').onclick = () => menu.show('setup');
$('m-settings').onclick = () => menu.openSettings();
$('m-sandbox').onclick = () => menu.openSandbox(() => startGame(true));
$('p-sandbox').onclick = () => menu.openSandbox();
$('s-back').onclick = () => menu.back();
$('s-settings').onclick = () => menu.openSettings();
$('s-go').onclick = () => startGame(false);
$('p-resume').onclick = () => resumeGame();
$('p-settings').onclick = () => menu.openSettings();
$('p-quit').onclick = () => toMainMenu();
$('o-restart').onclick = () => startGame(lastSandbox);
$('o-menu').onclick = () => toMainMenu();
menu.onBack('pause', () => { if (G && G.paused) { resumeGame(); } });
menu.setOnChange(key => {
  if (['quality', 'fov', 'showFps'].includes(key)) applyGraphics();
  if (key === 'volume' && master) master.gain.value = settings.volume;
  if (key === 'music') setMusicVolume(settings.music);
  if (key === 'quality') menu.renderDevices();
  // 샌드박스 조정을 게임 중에 바꾸면: 최대 체력·스태미나는 바로 가득 채움
  if (G?.sandbox && key === 'sb.playerHP') G.hp = pstat().hp;
  if (G?.sandbox && key === 'sb.stamina') G.sta = pstat().sta;
  if (key === 'sb.fly') player.vel.set(0, 0, 0);
});
// 일시정지 화면에서 '설정'을 닫으면 일시정지로 돌아가도록 back()이 처리. 일시정지 자체를 닫으면 재개.

function toast(msg) { const t = $('padtoast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2500); }
setPadListener((on, id) => { toast(on ? `컨트롤러 연결됨: ${id.slice(0, 40)}` : '컨트롤러 연결 해제'); menu.renderDevices(); if (!on && mode === 'play') pauseGame(); });

// 그래픽 적용
function applyGraphics() {
  const q = QUALITY[settings.quality];
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, q.pr));
  renderer.setSize(innerWidth, innerHeight);
  scene.fog.density = q.fog;
  for (const P of Object.values(PROPS)) P.active = P.frac ? Math.floor(P.list.length * q[P.frac]) : P.list.length;
  updateProps(true);
  mist.visible = q.mist;
  if (momoGeoHi) momoGeo = q.lowModel ? momoGeoLow : momoGeoHi;
  if (matronGeoHi) matronGeo = q.lowModel ? matronGeoLow : matronGeoHi;
  for (const H of HOUSES) if (H.mesh) H.mesh.geometry = q.lowModel ? H.geo.lo : H.geo.hi;
  ui.fps.classList.toggle('hidden', !settings.showFps);
}

// 게이트(첫 입력)와 인트로
let introT = 0, introDone = false;
const introCurve = new THREE.CatmullRomCurve3([
  new THREE.Vector3(-230, 150, 260), new THREE.Vector3(-120, 90, 150), new THREE.Vector3(-40, 40, 70), new THREE.Vector3(-8, 8, 22), new THREE.Vector3(-2.5, 3.2, 7.5),
]);
const INTRO_TURN = 8.9; // 모모가 돌아보는 시각(초)
const introLines = [[0.6, 3.1, '깊은 산속, 새벽 3시 13분', '깊은 산속, 새벽 세 시 십삼 분'], [3.3, 6.2, '잃어버린 내 고양이를 찾으러 왔다', '잃어버린 내 고양이를 찾으러 왔다'], [6.4, 8.6, '그런데, 그것들이 내려온다', '그런데. 그것들이, 내려온다']];
let introSpoken = 0;
function enterIntro() {
  AC?.resume(); startWind(); initMusic(AC); setMusicMode('menu'); introSpoken = 0;
  mode = 'intro'; introT = 0; introDone = false;
  menu.hideAll(); $('intro').classList.remove('hidden');
}
function endIntro() {
  if (mode !== 'intro') return;
  $('intro').classList.add('hidden'); $('introtitle').classList.remove('show'); $('introtext').classList.remove('show');
  if (introT < INTRO_TURN) stopSpeech();
  mode = 'menu'; menu.show('menu', { replace: true });
}
function updateIntro(dt) {
  introT += dt;
  const T = INTRO_TURN + 3.3, p = Math.min(1, introT / (INTRO_TURN + 0.8));
  const e = 1 - Math.pow(1 - p, 3);
  camera.position.copy(introCurve.getPoint(e));
  camera.position.y = Math.max(camera.position.y, heightAt(camera.position.x, camera.position.z) + 2);
  camera.lookAt(0, heightAt(0, 0) + 1.6 + (1 - e) * 10, 0);
  camera.fov = 60; camera.updateProjectionMatrix();
  const line = introLines.find(l => introT >= l[0] && introT < l[1]);
  const tx = $('introtext');
  if (line) {
    if (tx.textContent !== line[2]) tx.textContent = line[2]; tx.classList.add('show');
    const idx = introLines.indexOf(line) + 1;
    if (introSpoken < idx) { introSpoken = idx; speak(line[3], { rate: 0.8, pitch: 0.5 }); } // 자막 읽기
  } else tx.classList.remove('show');
  if (menuMomo) { menuMomo.rotation.y = introT > INTRO_TURN ? 0 : Math.PI; } // 등지고 있다가 INTRO_TURN 초에 돌아봄
  if (introT > INTRO_TURN && !introDone) {
    introDone = true; sfx.scream(new THREE.Vector3(0, 2, 0), 0.85); G_shakeIntro = 0.6;
    $('introtitle').classList.add('show');
    setTimeout(() => { if (mode === 'intro') speak('모모. 산 속의 열여덟 웨이브', { rate: 0.75, pitch: 0.4, interrupt: false }); }, 700);
    const f = $('introflash'); f.style.transition = 'none'; f.style.opacity = 0.75;
    requestAnimationFrame(() => { f.style.transition = 'opacity 1.2s'; f.style.opacity = 0; });
  }
  if (G_shakeIntro > 0) { G_shakeIntro -= dt; camera.position.x += (Math.random() - .5) * G_shakeIntro * 0.3; camera.position.y += (Math.random() - .5) * G_shakeIntro * 0.3; }
  if (introT > T) endIntro();
}
let G_shakeIntro = 0;
const skipIntro = () => { if (mode === 'intro' && introT > 0.4) { swallowClicksUntil = performance.now() + 500; endIntro(); } };
addEventListener('keydown', skipIntro);
addEventListener('pointerdown', skipIntro);
const gateGo = () => { if (mode === 'gate') enterIntro(); };
$('gate').addEventListener('pointerdown', gateGo);
addEventListener('keydown', gateGo);

addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
let menuMomo = null;

// ───────────────────────── 업데이트 ─────────────────────────
const HIP = new THREE.Vector3(0.2, -0.2, -0.42), ADS = new THREE.Vector3(0, -0.092, -0.3);
const fwd = new THREE.Vector3(), right = new THREE.Vector3();

function updatePlayer(dt) {
  // 이동 입력
  fwd.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  right.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  player.yaw += input.lookX; player.pitch = Math.max(-1.5, Math.min(1.5, player.pitch + input.lookY));
  const wish = new THREE.Vector3().addScaledVector(fwd, input.moveY).addScaledVector(right, input.moveX);
  const moving = wish.lengthSq() > 0.01;
  const sb = SBX(), ps = pstat();
  if (sb && (input.sbGod || input.sbFly)) { // PC 단축키 G 무적 / F 날기
    if (input.sbGod) { sb.god = !sb.god; toast(`무적 ${sb.god ? '켜짐' : '꺼짐'}`); }
    if (input.sbFly) { sb.fly = !sb.fly; player.vel.set(0, 0, 0); toast(`날기 ${sb.fly ? '켜짐' : '꺼짐'}`); }
    saveSettings();
  }
  const flying = !!sb?.fly;

  // 스태미나
  // 슬라이딩: 움직이는 쪽(멈춰 있으면 보는 쪽)으로 낮게 미끄러짐. 도중에 점프하면 속도를 안고 뛰어오름
  if (G.slide > 0) { G.slide -= dt; if (G.slide <= 0 || flying) { G.slide = 0; G.slideCd = CFG.slide.cd; } }
  else if (G.slideCd > 0) G.slideCd -= dt;
  else if (input.slide && !flying && player.onGround && !G.exhausted && G.sta >= CFG.slide.sta) {
    const d = moving ? wish : fwd, l = Math.hypot(d.x, d.z);
    G.slide = CFG.slide.dur; G.slideX = d.x / l; G.slideZ = d.z / l; G.sta -= CFG.slide.sta; G.staCd = D().staDelay;
    sfx.slide(); rumble(0.3, 0.3, 150);
  }
  const sprinting = !flying && G.slide <= 0 && input.sprint && !input.fire && moving && input.moveY > 0.3 && !G.exhausted && G.sta > 0 && G.ads < 0.5;
  if (sprinting) { G.sta -= CFG.sprintDrain * dt; G.staCd = D().staDelay; }
  else if (G.staCd > 0) G.staCd -= dt;
  else G.sta += CFG.staRegen * D().sta * dt; // 난이도가 높을수록 느리게 회복
  if (G.sta <= 0) { G.sta = 0; G.exhausted = true; }
  if (G.exhausted && G.sta >= CFG.exhaustedUntil) G.exhausted = false;
  G.sta = Math.min(ps.sta, G.sta);
  if (sb?.infStamina) { G.sta = ps.sta; G.exhausted = false; }

  if (flying) {
    // 날기: 보는 방향(위아래 포함)으로 이동, 점프 = 위, Ctrl·C / 패드 B / 하강 버튼 = 아래. 중력·나무 충돌 없음, 집은 통과 못 함
    const fsp = sb.flySpeed * (input.sprint ? 2 : 1), cp = Math.cos(player.pitch);
    const look = new THREE.Vector3(-Math.sin(player.yaw) * cp, Math.sin(player.pitch), -Math.cos(player.yaw) * cp);
    const w3 = look.multiplyScalar(input.moveY).addScaledVector(right, input.moveX);
    w3.y += (input.jumpHeld ? 1 : 0) - (input.descend ? 1 : 0);
    if (w3.lengthSq() > 1) w3.normalize();
    player.vel.lerp(w3.multiplyScalar(fsp), Math.min(1, dt * 6));
    const fx = player.pos.x, fz = player.pos.z, fy = player.pos.y;
    player.pos.y = resolveY(fx, fz, fy, fy + player.vel.y * dt).y;
    player.pos.x += player.vel.x * dt; player.pos.z += player.vel.z * dt;
    const rr = Math.hypot(player.pos.x, player.pos.z);
    if (rr > CFG.arenaR) { player.pos.x *= CFG.arenaR / rr; player.pos.z *= CFG.arenaR / rr; }
    slideWalls(fx, fz, player.pos.y);
    const f = resolveY(player.pos.x, player.pos.z, player.pos.y, player.pos.y), fh = f.lo;
    player.pos.y = Math.min(fh + 300, f.y);
    player.onGround = player.pos.y - fh < 0.05;
  } else {
  let speed = (sprinting ? CFG.sprint : CFG.walk) * Math.min(1, wish.length()) * ps.speed;
  if (G.ads > 0.5) speed *= 0.6;
  if (G.exhausted) speed *= 0.75;
  if (G.slide > 0) {
    const v = (CFG.slide.v1 + (CFG.slide.v0 - CFG.slide.v1) * G.slide / CFG.slide.dur) * ps.speed;
    player.vel.x = G.slideX * v; player.vel.z = G.slideZ * v;
  } else {
    const accel = player.onGround ? 12 : 3;
    player.vel.x += (wish.x * speed - player.vel.x) * Math.min(1, accel * dt);
    player.vel.z += (wish.z * speed - player.vel.z) * Math.min(1, accel * dt);
  }

  if (input.jump && player.onGround && G.sta >= CFG.jumpCost && !G.exhausted) {
    player.vel.y = CFG.jumpV * ps.jump; player.onGround = false; G.sta -= CFG.jumpCost; G.staCd = D().staDelay;
    if (G.slide > 0) { G.slide = 0; G.slideCd = CFG.slide.cd; }
  }
  player.vel.y -= CFG.gravity * dt;

  // 경사가 너무 가파르면 올라가기 힘듦
  const nx = player.pos.x + player.vel.x * dt, nz = player.pos.z + player.vel.z * dt;
  const rise = heightAt(nx, nz) - heightAt(player.pos.x, player.pos.z);
  const horiz = Math.hypot(player.vel.x, player.vel.z) * dt;
  if (player.onGround && horiz > 0 && rise / horiz > 1.4) { player.vel.x *= 0.2; player.vel.z *= 0.2; }
  const px0 = player.pos.x, pz0 = player.pos.z;
  // 천장에 닿으면 멈춤. 남은 상승 속도는 평소 점프만큼만 남겨 실내에서도 파동을 피할 체공 시간이 나옴
  const up = resolveY(px0, pz0, player.pos.y, player.pos.y + player.vel.y * dt);
  const wasGround = player.onGround;
  if (up.hit) player.vel.y = Math.min(player.vel.y, CFG.jumpV);
  player.pos.y = up.y; player.pos.x += player.vel.x * dt; player.pos.z += player.vel.z * dt;

  // 나무·바위 충돌
  collideProps(px0, pz0, dt, wasGround);
  // 경계
  const r = Math.hypot(player.pos.x, player.pos.z);
  if (r > CFG.arenaR) { player.pos.x *= CFG.arenaR / r; player.pos.z *= CFG.arenaR / r; }
  slideWalls(px0, pz0, player.pos.y);

  const land = resolveY(player.pos.x, player.pos.z, player.pos.y, player.pos.y), gh = land.lo;
  if (land.perch || player.onGround) G.perch = land.perch;
  player.pos.y = land.y;
  if (player.pos.y <= gh) { player.pos.y = gh; player.vel.y = 0; player.onGround = true; }
  else if (player.pos.y - gh > 0.3) player.onGround = false;
  else if (player.vel.y <= 0) { player.pos.y = gh; player.onGround = true; }
  } // 날기 아님

  // 카메라
  const hs = Math.hypot(player.vel.x, player.vel.z);
  if (player.onGround && hs > 0.5) G.bob += dt * hs * 1.6;
  const bobY = Math.sin(G.bob * 2) * 0.04 * Math.min(1, hs / 5) * (1 - G.ads * 0.8);
  G.slideAmt += ((G.slide > 0 ? 1 : 0) - G.slideAmt) * Math.min(1, dt * 14);
  G.shake = Math.max(0, G.shake - dt);
  const sh = G.shake * 0.08;
  camera.position.set(player.pos.x + (Math.random() - .5) * sh, player.pos.y + CFG.eye - CFG.slide.drop * G.slideAmt + bobY, player.pos.z + (Math.random() - .5) * sh);
  G.recoil = Math.max(0, G.recoil - dt * 6);
  camera.rotation.set(player.pitch, player.yaw, 0.05 * G.slideAmt);

  // 조준 / 총 위치
  G.ads += ((input.aim && G.weapon !== 'katana' && G.switchT <= 0 && G.reloading <= 0 && !sprinting ? 1 : 0) - G.ads) * Math.min(1, dt * 12);
  const targetFov = settings.fov * (1 - 0.3 * G.ads) + 9 * G.slideAmt;
  if (Math.abs(camera.fov - targetFov) > 0.05) { camera.fov = targetFov; camera.updateProjectionMatrix(); }
  gunRoot.position.lerpVectors(HIP, ADS, G.ads);
  gunRoot.position.y += bobY * 0.5 + (sprinting ? -0.04 : 0);
  gunRoot.position.x += Math.cos(G.bob) * 0.012 * Math.min(1, hs / 5) * (1 - G.ads);
  gunRoot.rotation.set(sprinting ? -0.25 : 0, sprinting ? 0.5 : 0, 0);
  // 반동 / 재장전 애니메이션
  const k = G.fireCd > 0 ? Math.min(1, G.fireCd / GUNS[G.weapon]?.interval || 0) ** (G.weapon === 'shotgun' ? 3 : 1) * (G.weapon === 'shotgun' ? 1.8 : 1) : 0; // 샷건은 크게 튀고 빨리 돌아옴
  gunKick.position.set(0, 0, k * 0.11);
  gunKick.rotation.set(k * 0.14, 0, (Math.random() - .5) * k * 0.04);
  if (G.reloading > 0) {
    const p = 1 - G.reloading / GUNS[G.weapon].reload, a = Math.sin(p * Math.PI);
    gunKick.rotation.x -= a * 0.6; gunKick.rotation.z = a * 0.4; gunKick.position.y -= a * 0.12;
  } else gunKick.rotation.z = 0;
  // 무기 교체 중: 내렸다가 올림
  const sw = G.switchT > 0 ? Math.sin((G.switchT / SWITCH_T) * Math.PI) : 0;
  gunRoot.position.y -= sw * 0.35;
  gunRoot.visible = G.weapon !== 'katana'; akModel.visible = G.weapon === 'gun'; sgModel.visible = G.weapon === 'shotgun'; sgModel.position.z = -0.04 - 0.16 * G.ads; // 조준하면 개머리판이 눈앞을 가리지 않게 앞으로
  katanaRoot.visible = G.weapon === 'katana';
  katanaRoot.position.set(0.3 + Math.cos(G.bob) * 0.015 * Math.min(1, hs / 5), -0.34 + bobY * 0.6 - sw * 0.45 + (sprinting ? -0.05 : 0), -0.48);
  poseKatana(sprinting);

  mist.position.set(Math.round(player.pos.x / 40) * 40, player.pos.y, Math.round(player.pos.z / 40) * 40);
  if (AC) {
    const L = AC.listener; const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    if (L.positionX) { L.positionX.value = camera.position.x; L.positionY.value = camera.position.y; L.positionZ.value = camera.position.z;
      L.forwardX.value = f.x; L.forwardY.value = f.y; L.forwardZ.value = f.z; L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0; }
  }
}

// ── 카타나 ──
// range: 귀신 몸 중심까지 거리 = range + 귀신크기*rangeScale (귀신 공격 거리 약 1.8m보다 확실히 김)
const SWITCH_T = 0.35, KATANA = { dmg: 50, multi: 0.8, /* 두 마리 이상 벨 때 한 마리당 대미지 배율 */ range: 3.0, rangeScale: 0.5, arc: 0.9, dur: 0.42, slowDur: 0.7, sta: 10 };
const KEY = [ // [진행도, rotX, rotZ, posX] 베기 키프레임
  [0, -0.35, 0.25, 0], [0.22, 0.35, -0.95, 0.06], [0.5, -1.35, 1.45, -0.22], [0.62, -1.4, 1.55, -0.24], [1, -0.35, 0.25, 0],
];
function poseKatana(sprinting) {
  let rx = -0.35, rz = 0.25, px = 0;
  if (G.swingT >= 0) {
    const p = G.swingT;
    for (let i = 0; i < KEY.length - 1; i++) if (p >= KEY[i][0] && p <= KEY[i + 1][0]) {
      const a = KEY[i], b = KEY[i + 1], t0 = (p - a[0]) / (b[0] - a[0]), t = t0 * t0 * (3 - 2 * t0);
      rx = a[1] + (b[1] - a[1]) * t; rz = a[2] + (b[2] - a[2]) * t; px = a[3] + (b[3] - a[3]) * t;
    }
  } else if (sprinting) { rx = 0.3; rz = 0.9; }
  katanaSwing.rotation.set(rx, 0, rz); katanaSwing.position.x = px;
}
const owned = k => G.ally?.weapon !== k; // 기사에게 준 무기는 기사만 씀 (다른 무기로 바꿔 주면 돌아옴)
function switchWeapon(to, force) {
  if (!owned(to)) { pickupToast(`${WEAPON_NAME[to]}${to === 'katana' ? '는' : '은'} 기사가 쓰는 중`); return; }
  if (to === G.weapon || (G.switchT > 0 && !force)) return;
  G.weapon = to; G.switchT = SWITCH_T; G.swingT = -1; G.fireCd = 0; G.reloading = 0; G.ads = 0;
  sfx.click(to === 'katana' ? 2400 : 900, .2);
}
const _mf = new THREE.Vector3(), _mt = new THREE.Vector3();
function meleeHit() {
  // 쉬움·보통: 범위 안의 귀신을 모두 벰 / 어려움·악몽: 조준 방향에 가장 가까운 한 마리만
  const inArc = [];
  camera.getWorldDirection(_mf); _mf.y = 0; _mf.normalize();
  let best = null, bestScore = Infinity;
  for (const e of enemies) {
    if (e.dying) continue;
    hitCenter(e, e.hb[1], _mt);
    const dx = _mt.x - camera.position.x, dz = _mt.z - camera.position.z, d = Math.hypot(dx, dz);
    if (d > KATANA.range + e.scale * KATANA.rangeScale) continue;
    const ang = Math.acos(Math.max(-1, Math.min(1, (dx * _mf.x + dz * _mf.z) / (d || 1))));
    if (ang > KATANA.arc) continue;
    if (Math.abs(_mt.y - camera.position.y) > KATANA.range + e.scale * 0.5) continue; // 위아래로 멀면 못 벰
    if (wallBetween(e)) continue; // 벽 너머는 못 벰
    inArc.push(e);
    const score = ang * 3 + d * 0.2;
    if (score < bestScore) { bestScore = score; best = e; }
  }
  if (!best) return;
  const targets = cleave() ? inArc : [best], dmg = pstat().kat * (targets.length > 1 ? KATANA.multi : 1);
  for (const e of targets) {
    hitCenter(e, e.hb[1], _mt);
    e.hp -= dmg; e.flash = 0.12;
    if (!e.boss) { e.stun = 0.45; e.backoff = 5; } else { e.stun = 0.15; e.backoff = 1; } // 베이면 뒤로 밀려남
    burst(_mt, 0x881111, 10, 5);
    if (e.hp <= 0) killEnemy(e, false);
  }
  sfx.slash(); hitMarker(false); rumble(0.6, 0.4, 90); G.shake = Math.max(G.shake, 0.12); G.hits++;
}
function updateMelee(dt) {
  if (G.swingT >= 0) {
    const dur = G.swingSlow ? KATANA.slowDur : KATANA.dur;
    const prev = G.swingT; G.swingT += dt / dur;
    if (prev < 0.4 && G.swingT >= 0.4) meleeHit();
    if (G.swingT >= 1) G.swingT = -1;
  } else if (input.fire && G.switchT <= 0) {
    G.swingT = 0; G.shots++;
    G.swingSlow = G.sta < KATANA.sta || G.exhausted; // 스태미나 부족하면 느리게 벰
    if (!G.swingSlow) { G.sta -= KATANA.sta; G.staCd = D().staDelay; }
    sfx.swing();
  }
}

function updateWeapon(dt) {
  if (input.weapon) { const w = WEAPONS.filter(k => owned(k) || k === G.weapon); switchWeapon(w[(w.indexOf(G.weapon) + 1) % w.length]); }
  if (input.pick) switchWeapon(WEAPONS[input.pick - 1]);
  if (G.switchT > 0) G.switchT = Math.max(0, G.switchT - dt);
  if (G.weapon === 'katana') {
    if (flash.visible) flash.visible = false;
    flashLight.intensity = 0;
    if (G.switchT <= 0 || G.swingT >= 0) updateMelee(dt);
    return;
  }
  if (G.switchT > 0) return;
  if (G.fireCd > 0) G.fireCd -= dt;
  if (G.reloading > 0) {
    G.reloading -= dt;
    if (G.reloading <= 0) {
      const A = G.ammo[G.weapon], take = Math.min(GUNS[G.weapon].mag - A.mag, A.res);
      A.mag += take; A.res -= take; G.reloading = 0; sfx.click(1200, .3);
    }
  }
  const sprinting = gunRoot.rotation.y > 0.1;
  if (input.reload) startReload();
  if (input.fire && G.fireCd <= 0 && !sprinting) shoot();
  if (flash.visible) { flash.userData.t -= dt; if (flash.userData.t <= 0) flash.visible = false; }
  flashLight.intensity = Math.max(0, flashLight.intensity - dt * 400);
}

function updateEnemies(dt) {
  const s = G.stats;
  // 스폰
  if (G.state === 'fight' && G.toSpawn > 0) {
    G.spawnCd -= dt;
    const alive = enemies.filter(e => !e.dying).length;
    if (G.spawnCd <= 0 && alive < s.maxAlive) {
      // 보스는 일반 귀신이 절반쯤 나온 뒤부터 등장
      const bossNow = G.bossLeft > 0 && G.toSpawn - G.bossLeft <= Math.floor(s.count / 2) ? s.boss : false;
      if (bossNow) G.bossLeft--;
      spawnEnemy(bossNow); G.toSpawn--; G.spawnCd = Math.max(0.35, 1.6 - G.wave * 0.07);
    }
  }
  const pp = player.pos;
  G.shockGap -= dt;
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i], m = e.mesh;
    if (e.dying > 0) {
      e.dying -= dt;
      m.position.y -= dt * 1.5; m.scale.y = e.scale * Math.max(0.05, e.dying / 0.9); e.mat.opacity = Math.max(0, e.dying / 0.9);
      if (m.userData.eye) m.userData.eye.material.opacity = e.mat.opacity;
      e.mat.emissive.setRGB(0.6, 0, 0);
      if (e.dying <= 0) { scene.remove(m); e.mat.dispose(); m.userData.eye?.material.dispose(); enemies.splice(i, 1); }
      continue;
    }
    const dx = pp.x - m.position.x, dz = pp.z - m.position.z, dist = Math.hypot(dx, dz);
    // 순간이동: 멀리 있으면 모든 웨이브에서, 7웨이브부터는 22m 밖이면
    e.blinkCd -= dt;
    if (!e.boss && (SBX()?.teleport ?? true) && e.blinkCd <= 0 && (dist > 40 || (s.blink && dist > 22))) {
      const jump = Math.min(dist - 12, dist > 40 ? 14 + Math.random() * 10 : 8 + Math.random() * 6);
      e.blinkCd = 1; // 빈자리를 못 찾으면 1초 뒤 다시
      for (let k = 0; k < 8; k++) {
        const x = m.position.x + dx / dist * jump + (Math.random() - .5) * 6, z = m.position.z + dz / dist * jump + (Math.random() - .5) * 6;
        if (!spotFree(x, z, e.R)) continue; // 벽 속·집 안으로는 순간이동 안 함
        m.position.x = x; m.position.z = z; e.gy = undefined;
        e.fadeIn = 0; e.blinkCd = 4 + Math.random() * 6; sfx.whisper(m.position); break;
      }
    }
    e.screamCd -= dt;
    if (e.screamCd <= 0 && dist < 40) { if (Math.random() < 0.35) sfx.scream(m.position, e.boss ? 0.5 : 0.9 + Math.random() * .3); e.screamCd = 6 + Math.random() * 10; }

    // 보스 파동
    if (e.boss) {
      e.skillCd -= dt;
      if (e.cast > 0) {
        e.cast -= dt;
        if (e.cast <= 0) { e.cast = 0; e.skillCd = SHOCK.cd[0] + Math.random() * (SHOCK.cd[1] - SHOCK.cd[0]); releaseShock(e); }
      } else if (e.skillCd <= 0 && G.shockGap <= 0 && (SBX()?.shock ?? true) && dist < SHOCK.range[e.boss] * 0.8) {
        e.cast = SHOCK.windup; G.shockGap = SHOCK.gap; sfx.charge(m.position);
      }
    }

    // 추적 + 분리
    const st = avoidProps(e, steer(e), dist, dt), push = st.direct ? 1.5 : 0.5; // 문·복도에서는 서로 덜 밀어 막히지 않게
    let vx = st.x, vz = st.z;
    for (const o of enemies) {
      if (o === e || o.dying) continue;
      const ox = m.position.x - o.mesh.position.x, oz = m.position.z - o.mesh.position.z, od = Math.hypot(ox, oz), min = (e.scale + o.scale) * 0.55;
      if (od < min && od > 0.01) { vx += ox / od * (min - od) * push; vz += oz / od * (min - od) * push; }
    }
    { const l = Math.hypot(vx, vz); if (l > 1.4) { vx *= 1.4 / l; vz *= 1.4 / l; } } // 여럿이 겹쳐도 튕겨 나가지 않게
    const reach = 1.1 + e.scale * (e.boss ? 0.7 : 0.55); // 매트론은 팔이 넓음
    // 멀면 빠르게 몰려오고(따라잡기), 가까우면 덮치듯 가속
    const rush = dist > 45 ? 1.9 : dist > 25 ? 1.3 : dist < 10 ? 1.35 : 1;
    const walled = dist < reach + 1 && wallBetween(e);
    let sp = !st.hold && (dist > reach * 0.8 || walled) ? e.speed * rush : 0;
    // 때린 직후(또는 칼에 맞은 직후) 잠시 멈춰서 뒤로 물러났다가 다시 덮침
    if (e.stun > 0) { e.stun -= dt; sp = -e.backoff; }
    if (e.cast > 0) sp = 0; // 파동을 준비하는 동안은 제자리
    // 지그재그로 흔들리며 다가옴 (가까울수록 곧장)
    const wob = !st.direct ? 0 : Math.sin(G.time * 2.2 + e.phase) * 0.35 * Math.min(1, dist / 15);
    moveEnemy(e, (vx - vz * wob) * sp * dt, (vz + vx * wob) * sp * dt);
    const hover = Math.sin(G.time * 3 + e.phase) * 0.12 + 0.15;
    const cp = e.cast > 0 ? 1 - e.cast / SHOCK.windup : 0; // 천천히 떠올랐다가 마지막 15%에 내리침
    m.position.y = enemyGround(e, dt) + hover + (cp < 0.85 ? smooth(0, 0.85, cp) : 1 - (cp - 0.85) / 0.15) * e.scale * 0.45;
    if (m.userData.eye) m.userData.eye.scale.setScalar(0.22 + cp * 0.4);
    // 플레이어를 향해 회전 (모델 정면 +Z). 벽을 돌아가는 중이면 가는 쪽을 봄 (얼굴이 벽을 뚫고 나오지 않게)
    const targetYaw = st.direct || st.hold || (dist < reach && !walled) ? Math.atan2(dx, dz) : Math.atan2(st.x, st.z);
    let dy = targetYaw - m.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    m.rotation.y += dy * Math.min(1, dt * 6);
    m.rotation.z = Math.sin(G.time * 5 + e.phase) * 0.04;

    // 공격
    e.atkCd -= dt;
    if (e.cast <= 0 && dist < reach && !walled && Math.abs(pp.y - m.position.y) < 3 && e.atkCd <= 0) {
      hurt(e.dmg); e.atkCd = e.boss ? 1.4 : 1.0;
      e.stun = 0.8; e.backoff = 1.6; // 0.8초 멈칫 (살짝 물러남)
      if (G.over) return;
    }
    // 피격 / 등장 효과
    e.fadeIn = Math.min(1, e.fadeIn + dt * 3);
    e.mat.opacity = e.fadeIn;
    e.mat.transparent = e.fadeIn < 1;
    e.flash -= dt;
    if (e.flash > 0) e.mat.emissive.setRGB(0.9, 0.1, 0.1);
    else if (e.cast > 0) e.mat.emissive.setRGB(0.22 * cp, 0.06 * cp, 0.4 * cp);
    else { const pulse = 0.012 + 0.012 * Math.sin(G.time * 4 + e.phase); e.boss ? e.mat.emissive.setRGB(pulse * 0.25, pulse * 0.1, pulse * 0.3) : e.mat.emissive.setRGB(pulse, 0, 0); } // 매트론은 붉은 기 없이 보랏빛
  }
}

// ───────────────────────── 동료 기사 ─────────────────────────
function removeAlly() { if (knight) scene.remove(knight.group); showDialog(false); setPrompt(''); }
function spawnAlly() { // 무작위 집의 넓은 실내 바닥에
  if (!knight) return false;
  const H = HOUSES[Math.floor(Math.random() * HOUSES.length)], g = H.g, m = H.nav.mask(0.15), cells = [];
  for (let k = 3; k < g.nz - 3; k++) for (let i = 3; i < g.nx - 3; i++) {
    let ok = true; for (let a = -2; a <= 2 && ok; a++) for (let b = -2; b <= 2 && ok; b++) if (g.flags[(k + a) * g.nx + i + b] !== 2) ok = false;
    const x = g.x0 + (i + 0.5) * g.cell, z = g.z0 + (k + 0.5) * g.cell;
    if (ok && m[H.nav.cellAt(x, z)] && !g.heal.some(h => Math.hypot(h[0] - x, h[1] - z) < 1.2)) cells.push([x, z]);
  }
  if (!cells.length) return false;
  const [x, z] = toWorld(H, ...cells[Math.floor(Math.random() * cells.length)]);
  knight.group.position.set(x, groundAt(x, z), z); knight.group.rotation.y = Math.random() * 6.28; knight.setWeapon(null); scene.add(knight.group);
  G.ally = { mesh: knight.group, R: 0.15, scale: 1.2, props: [], side: 0, sideT: 0, markT: 0, markX: 0, markZ: 0, joined: false, weapon: null, cd: 0, scan: 0, target: null, follow: false, farT: 0, speed: 0, house: H };
  return true;
}
function turnTo(m, yaw, k) { const d = yaw - m.rotation.y; m.rotation.y += Math.atan2(Math.sin(d), Math.cos(d)) * Math.min(1, k); }
const _ao = new THREE.Vector3(), _at = new THREE.Vector3(), _ad = new THREE.Vector3();
function allySees(e) { // 가슴 높이에서 귀신 몸통까지 벽·바위·지형이 안 가리는지
  _ao.copy(G.ally.mesh.position); _ao.y += 1.5; hitCenter(e, e.hb[1], _at); _ad.subVectors(_at, _ao); const d = _ad.length(); _ad.divideScalar(d);
  return houseHit(_ao, _ad, d) < 0 && terrainHit(_ao, _ad, d - 0.5) < 0 && rockHit(_ao, _ad, d) < 0;
}
function allyCanWalk(a, p) { // 집 벽에 안 막히고 곧장 갈 수 있는지
  for (const H of new Set([navHouse(a.mesh.position.x, a.mesh.position.z), navHouse(p.x, p.z)]))
    if (H && !H.nav.lineFree(H.nav.mask(a.R), ...toLocal(H, a.mesh.position.x, a.mesh.position.z), ...toLocal(H, p.x, p.z))) return false;
  return true;
}
function hurtByAlly(e, dmg) { e.hp -= dmg; e.flash = 0.08; if (e.hp <= 0) killEnemy(e, false); }
function updateAlly(dt) {
  const a = G.ally; allyPrompt = ''; if (!a) return;
  const m = a.mesh.position, p = player.pos, dx = p.x - m.x, dz = p.z - m.z, dist = Math.hypot(dx, dz);
  // 대화 안내: 가까이서 기사를 볼 때
  const facing = (-Math.sin(player.yaw) * -dx - Math.cos(player.yaw) * -dz) / (dist || 1);
  const near = dist < 3 && facing > (a.joined ? 0.85 : 0.3) && Math.abs(p.y - m.y) < 1.5 && !wallBetween(a);
  const key = input.device === 'kb' ? `${keyName(settings.kb.talk)} · ` : input.device === 'pad' ? `${PAD_NAMES[settings.pad.talk]} · ` : '';
  allyPrompt = near ? key + (a.joined ? '무기 바꿔 주기' : '대화하기') : '';
  if (near && input.talk) { startTalk(); return; }
  if (!a.joined) { if (dist < 9) turnTo(a.mesh, Math.atan2(dx, dz), dt * 4); knight.update(dt, 0); return; }

  const W = ALLY[a.weapon], melee = a.weapon === 'katana';
  // 목표: 가장 가까운 귀신 (0.2초마다)
  a.scan -= dt;
  if (a.scan <= 0 || a.target?.dying) {
    a.scan = 0.2; a.target = null;
    const list = enemies.filter(e => !e.dying).map(e => ({ e, d: Math.hypot(e.mesh.position.x - m.x, e.mesh.position.z - m.z) - (melee ? e.scale * 0.5 : 0), pd: Math.hypot(e.mesh.position.x - p.x, e.mesh.position.z - p.z) }))
      .filter(o => melee ? o.pd < W.range : o.d < W.range).sort((u, w) => u.d - w.d).slice(0, 6);
    for (const { e } of list) if (melee ? allyCanWalk(a, e.mesh.position) : allySees(e)) { a.target = e; break; }
  }
  const T = a.target, tx = T ? T.mesh.position.x - m.x : 0, tz = T ? T.mesh.position.z - m.z : 0, td = Math.hypot(tx, tz) || 1, reach = T ? 1.7 + T.scale * 0.5 : 0;
  // 이동: 칼이면 귀신에게, 아니면 플레이어를 따라감 (4.5m 넘게 떨어지면 출발, 3m 안이면 멈춤)
  let st = null, sp = 0;
  if (melee && T && dist < 25) { if (td > reach * 0.85) { st = { x: tx / td, z: tz / td, direct: true, hold: false }; sp = ALLY.run; } a.follow = false; }
  else {
    a.follow = dist > (a.follow ? 3 : 4.5);
    if (a.follow) { st = steer(a); sp = dist > 14 ? ALLY.sprint : dist > 6 ? ALLY.run : ALLY.walk + 2; }
    else if (dist < 1.2 && dist > 0.01) { st = { x: -dx / dist, z: -dz / dist, direct: true, hold: false }; sp = ALLY.walk; } // 너무 붙으면 비켜 줌
  }
  const ox = m.x, oz = m.z;
  if (st) { st = avoidProps(a, st, T && melee ? td : Math.max(dist, 1), dt); if (!st.hold) moveEnemy(a, st.x * sp * dt, st.z * sp * dt); }
  // 너무 멀어진 채 2초면 플레이어 뒤쪽으로 옮겨 줌 (플레이어가 집 밖일 때)
  a.farT = dist > 40 ? a.farT + dt : 0;
  if (a.farT > 2) for (let i = 0; i < 12; i++) {
    const ang = player.yaw + (Math.random() - .5) * 2, x = p.x + Math.sin(ang) * 8, z = p.z + Math.cos(ang) * 8;
    if (spotFree(x, z, a.R)) { m.x = x; m.z = z; a.farT = 0; sfx.whisper(m); break; }
  }
  const moved = Math.min(ALLY.sprint, Math.hypot(m.x - ox, m.z - oz) / Math.max(dt, 1e-3)); a.speed += (moved - a.speed) * Math.min(1, dt * 10);
  m.y += (groundAt(m.x, m.z) - m.y) * Math.min(1, dt * 12);
  const yaw = T ? Math.atan2(tx, tz) : st && !st.hold ? Math.atan2(st.x, st.z) : null; if (yaw !== null) turnTo(a.mesh, yaw, dt * 9);

  // 공격
  a.cd -= dt; let pitch = 0;
  if (T) { hitCenter(T, T.hb[1], _at); pitch = Math.max(-0.7, Math.min(0.7, Math.atan2(_at.y - m.y - 1.5, td))); }
  const off = T ? Math.abs(Math.atan2(Math.sin(yaw - a.mesh.rotation.y), Math.cos(yaw - a.mesh.rotation.y))) : 9;
  if (T && a.cd <= 0 && off < 0.35 && (!melee || td < reach)) {
    a.cd = W.cd * (0.9 + Math.random() * 0.2);
    if (melee) { knight.swing(); sfx.whoosh(m); }
    else {
      knight.fire(); const mz = knight.muzzle(new THREE.Vector3()), sg = a.weapon === 'shotgun'; sg ? sfx.blast(m) : sfx.shot(m);
      const hit = Math.random() < W.acc, n = sg ? 6 : 1;
      for (let i = 0; i < n; i++) { const s = hit ? (sg ? 0.5 : 0.1) * T.scale : 1.6; addTracer(mz, _at.clone().add(new THREE.Vector3((Math.random() - .5) * s, (Math.random() - .5) * s, (Math.random() - .5) * s))); }
      if (hit) { burst(_at, 0x881111, 4); hurtByAlly(T, W.dmg * falloff(a.weapon, td)); }
    }
  }
  if (knight.update(dt, a.speed, pitch)) { // 칼이 닿는 순간: 쉬움·보통은 앞쪽 모두, 어려움·악몽은 한 마리
    const fx = Math.sin(a.mesh.rotation.y), fz = Math.cos(a.mesh.rotation.y);
    const inArc = enemies.filter(e => { const ex = e.mesh.position.x - m.x, ez = e.mesh.position.z - m.z, d = Math.hypot(ex, ez) || 1; return !e.dying && d < 2.2 + e.scale * 0.5 && (ex * fx + ez * fz) / d > 0.5 && allyCanWalk(a, e.mesh.position); });
    const hits = cleave() ? inArc : inArc.filter(e => e === a.target).slice(0, 1);
    for (const e of hits) { e.stun = e.boss ? 0.1 : 0.35; e.backoff = e.boss ? 0.5 : 4; burst(hitCenter(e, e.hb[1], _at), 0x881111, 8, 4); hurtByAlly(e, W.dmg * (hits.length > 1 ? KATANA.multi : 1)); }
    if (hits.length) sfx.slash(m);
  }
}

// ───────────────────────── 엔딩: 동굴과 고양이 ─────────────────────────
function reshapeTerrain(px, pz) { // 동굴 자리 근처 지형 정점만 다시 계산
  const pos = terrain.geometry.attributes.position, R = CAVE_DIM.pad + 14;
  for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), z = pos.getZ(i); if (Math.hypot(x - px, z - pz) < R) pos.setY(i, heightAt(x, z)); }
  pos.needsUpdate = true; terrain.geometry.computeVertexNormals();
}
function removeCave() {
  if (!CAVE) return; const { px, pz, mesh, cat, hidden } = CAVE; CAVE = null;
  scene.remove(mesh, cat); mesh.geometry.dispose(); hidden.forEach(it => { it.off = false; }); reshapeTerrain(px, pz); updateProps(true);
}
function placeCave() { // 플레이어 반대편 맵 끝. ±20° 안에서 가장 평평한 곳
  const p = player.pos, R = CFG.arenaR - 22, far = Math.hypot(p.x, p.z) > 5 ? Math.atan2(-p.z, -p.x) : Math.atan2(Math.cos(player.yaw), Math.sin(player.yaw)); let best = null;
  for (let k = -6; k <= 6; k++) {
    const a = far + k * 0.058, cx = Math.cos(a), cz = Math.sin(a); let lo = Infinity, hi = -Infinity;
    for (let u = -10; u <= 10; u += 5) for (let v = -8; v <= 16; v += 6) { const h = heightRaw(cx * (R + v) - cz * u, cz * (R + v) + cx * u); lo = Math.min(lo, h); hi = Math.max(hi, h); }
    const score = hi - lo + Math.abs(k) * 0.2; if (!best || score < best.score) best = { score, x: cx * R, z: cz * R };
  }
  const { x, z } = best, yaw = Math.atan2(x, z), C = { x, z, y: heightRaw(x, z), c: Math.cos(yaw), s: Math.sin(yaw), hidden: [], t: 0, meow: 1.5 };
  [C.px, C.pz] = toWorld(C, 0, CAVE_DIM.padZ); [C.lx, C.lz] = toWorld(C, 0.8, CAVE_DIM.cat - 1.5);
  for (const P of Object.values(PROPS)) for (const it of P.list) if (!it.off && Math.hypot(it.x - C.px, it.z - C.pz) < CAVE_DIM.pad + 3 + it.sc * 0.4) { it.off = true; C.hidden.push(it); }
  C.mesh = buildCave(vnoise); C.mesh.position.set(x, C.y, z); C.mesh.rotation.y = yaw;
  C.cat = new THREE.Mesh(catGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })); const [kx, kz] = toWorld(C, 0, CAVE_DIM.cat);
  C.cat.scale.setScalar(0.42); C.cat.position.set(kx, C.y, kz); C.cat.rotation.y = yaw + Math.PI;
  CAVE = C; scene.add(C.mesh, C.cat); reshapeTerrain(C.px, C.pz); updateProps(true);
}
function startFind() { // 마지막 웨이브를 깬 뒤
  clearShocks(); G.state = 'find'; G.score += 250 * G.wave; placeCave();
  banner(`마지막 웨이브 클리어<br><small>멀리서 고양이 울음소리가 들린다</small><br><small>지도의 분홍 점, 산 끝 동굴로 가자</small>`, 5);
  speak('멀리서, 고양이 울음소리가 들린다');
}
function animCat(dt) {
  const c = CAVE.cat, p = player.pos; CAVE.t += dt; c.scale.y = 0.42 * (1 + Math.sin(CAVE.t * 2.2) * 0.012);
  if (Math.hypot(p.x - c.position.x, p.z - c.position.z) < 9) turnTo(c, Math.atan2(p.x - c.position.x, p.z - c.position.z), dt * 3);
}
function updateFind(dt) {
  if (G.state !== 'find' || !CAVE) return;
  animCat(dt); const c = CAVE.cat.position, p = player.pos, dx = c.x - p.x, dz = c.z - p.z, d = Math.hypot(dx, dz);
  CAVE.meow -= dt;
  if (CAVE.meow <= 0) { CAVE.meow = 4 + Math.random() * 3; const k = Math.min(1, 14 / (d || 1)); sfx.meow(new THREE.Vector3(p.x + dx * k, p.y + 1, p.z + dz * k), 0.8); } // 멀어도 방향은 들리게
  if (d < 2.6 && Math.abs(p.y - c.y) < 2) startCatTalk();
}
const CAT_TALK = [['나', '여기 있었구나! 얼마나 찾았는지 알아?'], ['고양이', '야옹.'], ['나', '많이 무서웠지. 이제 집에 가자.']];
const CAT_TALK_KNIGHT = ['기사', '……찾던 것이 이 아이였나. 가라. 이 산은 다시 내가 지키마.'];
function startCatTalk() {
  G.talk = { lines: G.ally?.joined ? [...CAT_TALK.slice(0, 2), CAT_TALK_KNIGHT, CAT_TALK[2]] : CAT_TALK, gift: false, i: 0, sel: 0, wait: 0.5, fire: true, moveY: 0 };
  setPrompt(''); showDialog(true); renderTalk(true);
}

// ── 대화: 진행되는 동안 게임은 멈춤 ──
const TALK = [
  ['기사', '……살아 있는 인간이라니. 여섯 번의 습격을 버틴 게 너였나.'],
  ['나', '당신은 누구죠? 저것들과 한패인가요?'],
  ['기사', '한때 이 산을 지키던 기사였다. 저것들에게 검을 빼앗기고, 죽지도 못하는 몸이 되었지.'],
  ['나', '잃어버린 고양이를 찾으러 왔어요. 혼자서는 끝까지 못 버텨요. 같이 싸워 주세요.'],
  ['기사', '고양이라……. 저것들이 다 사라져야 울음소리라도 들리겠지. 좋다, 손에 쥘 것을 다오. 무엇을 주겠나?'],
];
const TALK_AGAIN = [['기사', '다른 무기를 주겠나?']];
const GIFTS = [['gun', 'AK-47', '멀리서 꾸준히 쏨'], ['shotgun', '샷건', '가까이서 크게 한 방'], ['katana', '카타나', '달려들어 벰']];
let promptText = '';
function setPrompt(text) { if (text === promptText) return; promptText = text; $('prompt').textContent = text; $('prompt').classList.toggle('show', !!text); ui.touchEl.classList.toggle('cantalk', !!text); }
function showDialog(on) { $('dialog').classList.toggle('hidden', !on); }
function startTalk() {
  G.talk = { lines: G.ally.joined ? TALK_AGAIN : TALK, gift: true, i: 0, sel: Math.max(0, GIFTS.findIndex(g => g[0] === G.ally.weapon)), wait: 0.3, fire: true, moveY: 0 };
  setPrompt(''); showDialog(true); renderTalk(true);
}
function renderTalk(voice) {
  const t = G.talk, [who, text] = t.lines[t.i], last = t.gift && t.i === t.lines.length - 1;
  $('dlg-name').textContent = who; $('dlg-name').classList.toggle('me', who === '나'); $('dlg-text').textContent = text;
  $('dlg-choices').innerHTML = last ? GIFTS.map((g, i) => `<button data-gift="${i}" class="${i === t.sel ? 'sel' : ''}"><i>${i + 1}</i><b>${g[1]}</b><small>${owned(g[0]) ? g[2] : '기사가 쓰는 중 · 그대로 두기'}</small></button>`).join('') : '';
  $('dlg-hint').textContent = last ? (input.device === 'touch' ? '줄 무기를 누르세요' : input.device === 'pad' ? '↑↓ 고르기 · A 주기' : '숫자 1~3으로 주기') : input.device === 'touch' ? '눌러서 계속' : input.device === 'pad' ? 'A 계속' : `${keyName(settings.kb.talk)} / 클릭으로 계속`;
  if (who === '고양이') sfx.meow(CAVE.cat.position, 1);
  if (voice && who === '기사') speak(text, { rate: 0.8, pitch: 0.3 });
}
function advanceTalk(gift) {
  const t = G?.talk; if (!t || t.wait > 0) return;
  if (t.i < t.lines.length - 1) { t.i++; t.wait = 0.25; renderTalk(true); return; }
  if (!t.gift) { G.talk = null; showDialog(false); startEnding(); return; } // 고양이와의 대화가 끝나면 엔딩
  if (gift === undefined) return;
  const a = G.ally, first = !a.joined, [k, name] = GIFTS[gift], back = a.weapon !== k && a.weapon;
  a.joined = true; a.weapon = k; a.cd = 0.5; knight.setWeapon(k);
  if (!owned(G.weapon)) switchWeapon(back || WEAPONS.find(owned), true); // 들고 있던 걸 줬으면 돌려받은 무기나 남은 무기로
  G.talk = null; showDialog(false); clearInput(); inputGrace = 0.3; sfx.pickup();
  pickupToast(first ? `기사가 ${name}${k === 'katana' ? '를' : '을'} 들고 합류했다` : back ? `기사에게 ${name}${k === 'katana' ? '를' : '을'} 주고 ${WEAPON_NAME[back]}${back === 'katana' ? '를' : '을'} 돌려받았다` : `기사가 ${name}${k === 'katana' ? '를' : '을'} 계속 쓴다`);
  if (first) speak('네 뒤는 내가 맡지', { rate: 0.8, pitch: 0.3 });
}
function updateTalk(dt, pad) {
  const t = G.talk, a = G.ally, last = t.gift && t.i === t.lines.length - 1; t.wait -= dt;
  const m = (t.gift ? a.mesh : CAVE.cat).position, eyeY = t.gift ? 1.55 : 0.25;
  if (a) { turnTo(a.mesh, Math.atan2(player.pos.x - a.mesh.position.x, player.pos.z - a.mesh.position.z), dt * 5); knight.update(dt, 0); }
  if (!t.gift) animCat(dt);
  // 카메라가 상대 얼굴을 보게
  const ex = m.x - camera.position.x, ez = m.z - camera.position.z, k = Math.min(1, dt * 5), d = Math.atan2(-ex, -ez) - player.yaw;
  player.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * k; player.pitch += (Math.atan2(m.y + eyeY - camera.position.y, Math.hypot(ex, ez)) - player.pitch) * k; camera.rotation.set(player.pitch, player.yaw, 0);
  const fire = input.fire && !t.fire; t.fire = input.fire;
  const my = Math.abs(input.moveY) > 0.5 ? Math.sign(input.moveY) : 0, step = pad.down || pad.right ? 1 : pad.up || pad.left ? -1 : input.device === 'kb' && my && my !== t.moveY ? -my : 0; t.moveY = my;
  if (last && step) { t.sel = (t.sel + step + GIFTS.length) % GIFTS.length; renderTalk(false); }
  if (last && input.pick) advanceTalk(input.pick - 1);
  else if (input.talk || pad.a || fire || (input.jump && input.device === 'kb')) advanceTalk(last ? t.sel : undefined);
}
// ── 엔딩: 고양이를 찾은 뒤 집에서 고양이와 함께 앉아 있는 장면 (ending.js) ──
const ending = createEnding({
  THREE, scene, camera, smooth, subtitle: t => { $('introtext').textContent = t || $('introtext').textContent; $('introtext').classList.toggle('show', !!t); },
  speak, meow: () => sfx.meow(null, 0.5), geo: () => ({ ...endGeo, cat: catGeo }),
  setHome(h) { // 집터를 고르고, 돌려받을 때는 원래 지형으로
    const p = h || HOME; if (!h) HOME.hidden.forEach(it => { it.off = false; });
    HOME = h;
    if (h) { h.y = heightRaw(h.x, h.z); h.hidden = []; for (const P of Object.values(PROPS)) for (const it of P.list) if (!it.off && h.clear(it.x, it.z, it.sc)) { it.off = true; h.hidden.push(it); } mist.position.set(h.x, h.y, h.z); }
    reshapeTerrain(p.x, p.z); updateProps(true);
  },
  onEnd: () => endGame(true),
});
function startEnding() {
  G.over = true; G.state = 'over'; mode = 'ending'; // 게임은 멈추고 기록만 남김
  document.exitPointerLock?.(); clearInput(); showDialog(false); showTouch(false); ui.hud.classList.add('hidden');
  clearWorld(); houseLight.intensity = 0; setMusicMode('menu');
  $('intro').classList.remove('hidden'); $('introtitle').classList.remove('show'); $('introtext').classList.remove('show');
  ending.start();
}
const skipEnding = () => { if (mode === 'ending' && ending.skippable()) { swallowClicksUntil = performance.now() + 500; stopSpeech(); ending.skip(); } };
addEventListener('keydown', skipEnding);
addEventListener('pointerdown', skipEnding);

$('dialog').addEventListener('click', e => { const b = e.target.closest('[data-gift]'); advanceTalk(b ? +b.dataset.gift : undefined); });

// ── 보스 파동: 지형을 따라 퍼지는 빛나는 고리. 벽은 통과함 (집 안에 숨어도 점프로 피해야 함) ──
const shocks = [], SHOCK_SEG = 96;
function clearShocks() { for (const w of shocks) { scene.remove(w.mesh); w.mesh.geometry.dispose(); w.mesh.material.dispose(); } shocks.length = 0; }
function releaseShock(e) {
  const p = e.mesh.position, g = new THREE.BufferGeometry(), n = SHOCK_SEG + 1, col = new Float32Array(n * 9), idx = [];
  for (let i = 0; i < n; i++) { // 안쪽(투명) → 마루(밝음) → 바깥 바닥
    col.set([0, 0, 0, 0.85, 0.5, 1, 0.35, 0.08, 0.6], i * 9);
    if (i < SHOCK_SEG) for (let k = 0; k < 2; k++) { const a = i * 3 + k, b = a + 3; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 9), 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(idx);
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  mesh.frustumCulled = false; scene.add(mesh);
  const w = { mesh, x: p.x, z: p.z, r: 0.1, max: SHOCK.range[e.boss], dmg: e.dmg * SHOCK.dmg, passed: false };
  shocks.push(w); shapeShock(w);
  sfx.slam(p); G.shake = Math.max(G.shake, 0.3); rumble(0.7, 0.3, 180);
}
function shapeShock(w) {
  const A = w.mesh.geometry.attributes.position, rin = Math.max(0, w.r - 2);
  for (let i = 0; i <= SHOCK_SEG; i++) {
    const a = i / SHOCK_SEG * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    const x = w.x + c * w.r, z = w.z + s * w.r, y = groundAt(x, z), xi = w.x + c * rin, zi = w.z + s * rin;
    A.setXYZ(i * 3, xi, groundAt(xi, zi) + 0.08, zi); A.setXYZ(i * 3 + 1, x, y + 0.55, z);
    A.setXYZ(i * 3 + 2, x + c * 0.35, y + 0.05, z + s * 0.35);
  }
  A.needsUpdate = true;
  w.mesh.material.opacity = Math.min(1, (w.max - w.r) / 6);
}
function updateShocks(dt) {
  for (let i = shocks.length - 1; i >= 0; i--) {
    const w = shocks[i], p = player.pos; w.r += SHOCK.speed * dt;
    if (!w.passed && w.r >= Math.hypot(p.x - w.x, p.z - w.z)) { // 고리가 지금 플레이어를 지나감: 한 번만 판정
      w.passed = true;
      if (p.y - groundAt(p.x, p.z) <= SHOCK.clear) { hurt(w.dmg); if (G.over) return; }
    }
    if (w.r >= w.max) { scene.remove(w.mesh); w.mesh.geometry.dispose(); w.mesh.material.dispose(); shocks.splice(i, 1); } else shapeShock(w);
  }
}

function updatePickups(dt) {
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i]; p.life -= dt;
    p.mesh.rotation.y += dt * 2; p.mesh.position.y = p.y + 0.6 + Math.sin(G.time * 3 + i) * 0.1;
    p.mesh.visible = p.life > 6 || Math.sin(G.time * 20) > 0;
    const q = p.mesh.position;
    // 예비 탄약이 최대면 줍지 않고, 일부만 담으면 나머지는 바닥에 남겨둠
    if (p.life > 0 && touching(q.x, p.y + 0.6, q.z)) p.amount -= gainAmmo(p.type === 'shell' ? 'shotgun' : 'gun', p.amount);
    if (p.amount <= 0 || p.life <= 0) { scene.remove(p.mesh); pickups.splice(i, 1); }
  }
}

function updateWaves(dt) {
  if (G.state === 'intermission') {
    G.timer -= dt;
    if (G.timer <= 0) { G.state = 'fight'; G.spawnCd = 0; }
  } else if (G.state === 'fight') {
    if (G.toSpawn <= 0 && enemies.length === 0) {
      if (G.wave >= totalWaves()) { startFind(); return; }
      const ammo = ammoN(50 + G.wave * 6), got = ammo ? `<br><small>+${ammo} AK-47 탄약</small>` : '';
      G.ammo.gun.res = Math.max(G.ammo.gun.res, Math.min(resMax('gun'), G.ammo.gun.res + ammo));
      G.score += 250 * G.wave;
      banner(`WAVE ${G.wave} 클리어${got}`, 2.5);
      if (G.wave >= ALLY.wave && !G.ally) spawnAlly(); // 안내 없이 나타남 (미니맵 초록 점)
      speak(`웨이브 ${G.wave} 클리어`);
      setTimeout(() => { if (!G.over && G.state === 'cleared') nextWave(); }, 2600);
      G.state = 'cleared';
    }
  }
}

// ── 원형 미니맵: 플레이어가 가운데, 보는 방향이 위 ──
const MAP = { px: 320, range: 90 };
const mapCtx = ui.map.getContext('2d'), housePlans = {};
function housePlan(H) { // 집 평면도 (벽·실내) 를 한 번만 그려 둠
  if (housePlans[H.kind]) return housePlans[H.kind];
  const g = H.g, c = document.createElement('canvas'); c.width = g.nx; c.height = g.nz;
  const x = c.getContext('2d'), im = x.createImageData(g.nx, g.nz);
  for (let i = 0; i < g.flags.length; i++) { const f = g.flags[i]; if (f) im.data.set(f & 1 ? [255, 222, 170, 255] : f & 4 ? [255, 140, 30, 255] : [120, 88, 52, 220], i * 4); }
  x.putImageData(im, 0, 0); return (housePlans[H.kind] = c);
}
function drawMinimap() {
  const c = mapCtx, S = MAP.px, C = S / 2, k = C / MAP.range, p = player.pos, cy = Math.cos(player.yaw), sy = Math.sin(player.yaw);
  const at = (x, z) => { const dx = x - p.x, dz = z - p.z; return [(dx * cy - dz * sy) * k, (dx * sy + dz * cy) * k]; }; // 월드 → 지도 (가운데 기준)
  const dot = (x, z, r, color, edge) => { // edge: 범위 밖이면 테두리에 흐리게 표시
    let [mx, mz] = at(x, z); const d = Math.hypot(mx, mz), lim = C - 12; let a = 1;
    if (d > lim) { if (!edge) return; mx *= lim / d; mz *= lim / d; a = 0.5; }
    c.globalAlpha = a; c.fillStyle = color; c.beginPath(); c.arc(mx, mz, r, 0, 7); c.fill(); c.globalAlpha = 1;
  };
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, S, S);
  c.save(); c.beginPath(); c.arc(C, C, C - 3, 0, 7); c.clip();
  c.fillStyle = 'rgba(12,18,14,.72)'; c.fillRect(0, 0, S, S);
  c.translate(C, C);
  c.strokeStyle = 'rgba(255,255,255,.12)'; c.lineWidth = 2; c.beginPath(); c.arc(0, 0, C / 2, 0, 7); c.stroke();
  { const [mx, mz] = at(0, 0); c.strokeStyle = 'rgba(255,90,70,.6)'; c.lineWidth = 4; c.beginPath(); c.arc(mx, mz, CFG.arenaR * k, 0, 7); c.stroke(); } // 맵 끝
  for (const H of HOUSES) {
    const [mx, mz] = at(H.x, H.z);
    if (Math.hypot(mx, mz) > C + H.r * k) { dot(H.x, H.z, 7, '#ffdeaa', true); continue; }
    const g = H.g; c.save(); c.translate(mx, mz); c.rotate(player.yaw - H.yaw); c.scale(k, k);
    c.drawImage(housePlan(H), g.x0, g.z0, g.nx * g.cell, g.nz * g.cell); c.restore();
  }
  if (CAVE) dot(CAVE.cat.position.x, CAVE.cat.position.z, 11, '#ff8ad0', true);
  if (G.ally) dot(G.ally.mesh.position.x, G.ally.mesh.position.z, 9, '#46e88a', true);
  for (const w of shocks) { const [mx, mz] = at(w.x, w.z); c.strokeStyle = 'rgba(200,120,255,.9)'; c.lineWidth = 4; c.beginPath(); c.arc(mx, mz, w.r * k, 0, 7); c.stroke(); }
  for (const q of pickups) dot(q.mesh.position.x, q.mesh.position.z, 5, q.type === 'shell' ? '#5a8cff' : '#ffc83c');
  for (const e of enemies) if (!e.dying) dot(e.mesh.position.x, e.mesh.position.z, e.boss ? 13 : 7, e.boss ? '#c05cff' : '#ff4038', true);
  c.fillStyle = '#fff'; c.beginPath(); c.moveTo(0, -13); c.lineTo(9, 10); c.lineTo(0, 5); c.lineTo(-9, 10); c.fill(); // 나
  c.restore();
  c.strokeStyle = 'rgba(255,255,255,.4)'; c.lineWidth = 4; c.beginPath(); c.arc(C, C, C - 3, 0, 7); c.stroke();
}

// 화면 맨 위 보스 체력바 (샌드박스에서 보스가 여럿이면 3개까지)
function updateBossBars() {
  const bs = enemies.filter(e => e.boss && !e.dying).slice(0, 3), el = ui.bossbars;
  while (el.children.length < bs.length) { const d = document.createElement('div'); d.className = 'bossbar'; d.innerHTML = '<div class="bfill"></div><span></span>'; el.append(d); }
  while (el.children.length > bs.length) el.lastChild.remove();
  document.body.style.setProperty('--boss', bs.length);
  bs.forEach((e, i) => {
    const [fill, txt] = el.children[i].children, hp = Math.max(0, Math.ceil(e.hp));
    fill.style.width = `${hp / e.maxHp * 100}%`; txt.textContent = `${e.boss === 'final' ? '최종보스' : '중간보스'} · 할로우 매트론  ${hp} / ${e.maxHp}`;
  });
}

function updateHUD(dt) {
  updateBossBars();
  const sbx = SBX();
  ui.wave.textContent = `WAVE ${G.wave} / ${totalWaves()}` + (sbx ? ` · 샌드박스${sbx.god ? ' · 무적' : ''}${sbx.fly ? ' · 날기' : ''}` : '');
  ui.touchEl.classList.toggle('flying', !!sbx?.fly);
  const left = G.toSpawn + enemies.filter(e => !e.dying).length;
  ui.enemies.textContent = G.state === 'find' ? `고양이를 찾으세요 · 지도의 분홍 점 (${Math.round(Math.hypot(CAVE.cat.position.x - player.pos.x, CAVE.cat.position.z - player.pos.z))}m)` : G.state === 'intermission' ? `다음 웨이브까지 ${Math.ceil(G.timer)}초` : `남은 귀신 ${left}`;
  const ps = pstat();
  ui.hp.style.width = `${Math.min(100, G.hp / ps.hp * 100)}%`; ui.hpt.textContent = Math.ceil(G.hp);
  ui.st.style.width = `${Math.min(100, G.sta / ps.sta * 100)}%`; ui.stt.textContent = Math.floor(G.sta); ui.st.classList.toggle('tired', G.exhausted);
  const melee = G.weapon === 'katana', A = G.ammo[G.weapon], W = GUNS[G.weapon], ak = G.ammo.gun, sg = G.ammo.shotgun;
  $('ammo').classList.toggle('melee', melee);
  // 무기 슬롯: 들고 있는 무기 강조 + 교체 키 표시
  ui.slotGun.classList.toggle('sel', G.weapon === 'gun'); ui.slotSg.classList.toggle('sel', G.weapon === 'shotgun'); ui.slotKat.classList.toggle('sel', melee);
  ui.slotAmmo.textContent = `${ak.mag} / ${ak.res}`; ui.slotAmmo.classList.toggle('low', ak.mag <= GUNS.gun.low);
  ui.slotSgAmmo.textContent = `${sg.mag} / ${sg.res}`; ui.slotSgAmmo.classList.toggle('low', sg.mag <= GUNS.shotgun.low);
  for (const [k, el] of [['gun', ui.slotGun], ['katana', ui.slotKat], ['shotgun', ui.slotSg]]) el.classList.toggle('given', !owned(k));
  if (!owned('gun')) ui.slotAmmo.textContent = '기사가 사용 중'; if (!owned('shotgun')) ui.slotSgAmmo.textContent = '기사가 사용 중';
  $('slot-katam').textContent = owned('katana') ? '근접' : '기사가 사용 중';
  const kb = input.device === 'kb', pad = input.device === 'pad';
  ui.keyGun.textContent = kb ? '1' : pad ? 'Y' : ''; ui.keyKat.textContent = kb ? '2' : pad ? 'Y' : ''; ui.keySg.textContent = kb ? '3' : pad ? 'Y' : '';
  ui.slotState.textContent = G.switchT > 0 ? '교체 중…' : `들고 있음: ${WEAPON_NAME[G.weapon]}`;
  ui.mag.textContent = melee ? '카타나' : A.mag; ui.mag.classList.toggle('low', !melee && A.mag <= W.low); ui.reserve.textContent = melee ? '' : A.res;
  ui.reloadtip.textContent = melee ? '' : G.reloading > 0 ? '재장전 중…' : A.mag === 0 ? (A.res > 0 ? 'R 재장전' : '탄약 없음!') : A.mag <= W.low && A.res > 0 ? 'R 재장전' : '';
  ui.score.textContent = Math.floor(G.score);
  drawMinimap();
  ui.indoor.classList.toggle('hidden', !G.indoor);
  ui.cross.style.opacity = 1 - G.ads;
  const gap = 1 + G.recoil * 0.25 + Math.min(1, Math.hypot(player.vel.x, player.vel.z) / 6) * 0.6;
  ui.cross.style.transform = `scale(${gap})`;
  G.hurtFlash = Math.max(0, G.hurtFlash - dt * 1.5);
  const low = G.hp / pstat().hp < 0.3 ? 0.35 + 0.15 * Math.sin(G.time * 6) : 0;
  ui.vig.style.opacity = Math.max(G.hurtFlash, low);
  if (G.hp / pstat().hp < 0.3) { G.beatCd -= dt; if (G.beatCd <= 0) { sfx.heartbeat(); G.beatCd = 0.9; } }
}

function updateFx(dt) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    const t = tracers[i]; t.t -= dt; t.l.material.opacity = Math.max(0, t.t / 0.06) * 0.8;
    if (t.t <= 0) { scene.remove(t.l); t.l.geometry.dispose(); t.l.material.dispose(); tracers.splice(i, 1); }
  }
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i]; s.t -= dt; s.v.y -= 12 * dt; s.m.position.addScaledVector(s.v, dt);
    if (s.t <= 0) { scene.remove(s.m); sparks.splice(i, 1); }
  }
}

// ───────────────────────── 루프 ─────────────────────────
const clock = new THREE.Clock();
let menuAngle = 0;
let fpsAcc = 0, fpsN = 0;
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05);
  fpsAcc += dt; fpsN++; if (fpsAcc > 0.5) { ui.fps.textContent = `${Math.round(fpsN / fpsAcc)} FPS`; fpsAcc = 0; fpsN = 0; }
  const padEdges = menu.menuPadTick(dt);
  if (mode === 'gate' && padEdges.any) enterIntro();
  else if (mode === 'intro') { if (padEdges.any && introT > 0.4) endIntro(); else updateIntro(dt); }
  if (mode === 'play' && G) {
    if (G.paused) { if (padEdges.start && menu.current() === 'pause') resumeGame(); }
    else if (!G.over) {
      pollInput(dt, G.ads);
      if (inputGrace > 0) { inputGrace -= dt; input.jump = input.slide = input.talk = input.reload = input.pause = input.fire = false; }
      if (input.pause) { pauseGame(); }
      else {
        if (G.talk) { updateTalk(dt, padEdges); updateHUD(dt); }
        else {
        G.time += dt;
        updateAimAssist();
        updatePlayer(dt); updateWeapon(dt); updateWaves(dt);
        if (!G.over) updateEnemies(dt);
        if (!G.over) updateShocks(dt);
        if (!G.over) updateHouses(dt);
        if (!G.over) updateAlly(dt);
        if (!G.over) updateDoors(dt);
        if (!G.over) updateFind(dt);
        updatePickups(dt); updateHUD(dt);
        }
      }
    }
  }
  if (mode === 'menu' || mode === 'gate' || mode === 'loading') {
    // 메뉴 배경: 모모 주변을 천천히 도는 카메라
    menuAngle += dt * 0.05;
    const r = 9, a = menuAngle + 1.2;
    camera.position.set(Math.cos(a) * r, heightAt(Math.cos(a) * r, Math.sin(a) * r) + 2.4, Math.sin(a) * r);
    camera.lookAt(0, heightAt(0, 0) + 1.6, 0);
    if (camera.fov !== 60) { camera.fov = 60; camera.updateProjectionMatrix(); }
    if (menuMomo) menuMomo.rotation.y = Math.atan2(camera.position.x, camera.position.z);
  }
  if (mode === 'ending') { if (padEdges.any) skipEnding(); ending.update(dt); }
  if (mode !== 'play') { gunRoot.visible = false; katanaRoot.visible = false; }
  if (mode === 'play' && G && !G.over) {
    let near = 0; for (const e of enemies) if (!e.dying) near = Math.max(near, 1 - Math.min(1, e.mesh.position.distanceTo(player.pos) / 40));
    setMusicMode(G.state === 'fight' ? 'fight' : 'calm'); updateMusic(dt, Math.min(1, 0.25 + near * 0.75));
  } else updateMusic(dt, 0);
  updateProps();
  updateFx(dt);
  skyRoot.position.copy(camera.position);
  renderer.render(scene, camera);
}

// 조준 보정: 조준선 근처에 귀신이 있으면 컨트롤러/터치 시점 속도를 늦춤
const _fw = new THREE.Vector3(), _to = new THREE.Vector3();
function updateAimAssist() {
  input.aimAssistOn = false;
  if (input.device === 'kb') { ui.cross.classList.remove('assist'); return; }
  camera.getWorldDirection(_fw);
  for (const e of enemies) {
    if (e.dying) continue;
    hitCenter(e, e.hb[1], _to).sub(camera.position);
    const d = _to.length(); if (d > 90) continue;
    const ang = Math.acos(Math.min(1, _to.dot(_fw) / d));
    if (ang < Math.atan2(1.0 * e.scale, d) + 0.02) { input.aimAssistOn = true; break; }
  }
  ui.cross.classList.toggle('assist', input.aimAssistOn);
}

applyGraphics();
menu.show('gate');
loadAssets().then(() => {
  applyGraphics();
  document.getElementById('loadfill').style.width = '100%';
  ui.loading.textContent = '준비 완료';
  $('gatehint').classList.remove('hidden');
  $('menufoot').textContent = IS_TOUCH ? '휴대폰: 가로 화면 권장' : getPad() ? '컨트롤러 연결됨' : 'PC · 휴대폰 · Xbox 컨트롤러 지원';
  // 메뉴/인트로 배경의 모모
  menuMomo = new THREE.Mesh(momoGeoHi, new THREE.MeshStandardMaterial({ color: 0xc9cbc6, roughness: 0.85 }));
  menuMomo.scale.setScalar(1.2); menuMomo.position.set(0, heightAt(0, 0) + 0.15, 0); scene.add(menuMomo);
  mode = 'gate';
}).catch(err => { ui.loading.textContent = '모델 로드 실패: ' + err.message + ' (로컬 서버로 실행했는지 확인)'; console.error(err); });
frame();

// 테스트용 훅
window.__game = { startEnding, ending, startCatTalk, skyRoot, doors, setDoor, updateDoors, get prompt() { return promptText; }, propTop, treeGrid, placeCave, startFind, updateFind, get CAVE() { return CAVE; }, rockHit, spawnAlly, updateAlly, updateTalk, startTalk, advanceTalk, allySees, traceShot, updateWaves, get knight() { return knight; }, falloff, GUNS, medkits, resolveY, resMax, underRoof, houseHit, propsNear, propRadius, updateBossBars, switchWeapon, shoot, startReload, updateWeapon, updateHouses, updatePickups, killEnemy, shelves, pickups, restockShelves, dropPickup, get G() { return G; }, get mode() { return mode; }, enemies, player, camera, heightAt, props: PROPS, spawnEnemy, nextWave, input, settings, startGame, pauseGame, HOUSES, toLocal, toWorld, indoorAt, updateEnemies, updatePlayer, updateShocks, meleeHit, shocks, groundAt };
