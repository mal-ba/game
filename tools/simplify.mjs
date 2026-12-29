// GLB(POSITION+indices) 단순화: 바닥을 y=0으로 맞추고 목표 삼각형 수로 줄여 저장
// usage: node tools/simplify.mjs in.glb out.glb targetTris [weld=0.002]
// meshoptimizer 필요: npm i meshoptimizer (프로젝트 밖 아무 곳에 설치 후 NODE_PATH 지정)
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH + '/' : import.meta.url);
const { MeshoptSimplifier } = require('meshoptimizer');

const [, , src, dst, targetArg, weldArg] = process.argv;
const target = +targetArg, weld = +(weldArg || 0.002);
const b = fs.readFileSync(src);
const jl = b.readUInt32LE(12);
const j = JSON.parse(b.subarray(20, 20 + jl).toString());
const bin0 = 20 + jl + 8;
const prim = j.meshes[0].primitives[0];
function acc(i) {
  const a = j.accessors[i], bv = j.bufferViews[a.bufferView];
  const off = bin0 + (bv.byteOffset || 0) + (a.byteOffset || 0);
  const n = a.count * (a.type === 'VEC3' ? 3 : 1);
  const C = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[a.componentType];
  return new C(b.buffer.slice(b.byteOffset + off, b.byteOffset + off + n * C.BYTES_PER_ELEMENT));
}
let P = acc(prim.attributes.POSITION), I = Uint32Array.from(acc(prim.indices));

// 근접 정점 용접 (Meshy 메시는 이음새가 끊겨 있어 단순화가 잘 안 됨)
const map = new Map(), remap = new Uint32Array(P.length / 3), NP = [];
for (let i = 0; i < P.length / 3; i++) {
  const k = `${Math.round(P[i * 3] / weld)},${Math.round(P[i * 3 + 1] / weld)},${Math.round(P[i * 3 + 2] / weld)}`;
  let id = map.get(k);
  if (id === undefined) { id = NP.length / 3; map.set(k, id); NP.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); }
  remap[i] = id;
}
P = Float32Array.from(NP);
I = I.map(v => remap[v]);

await MeshoptSimplifier.ready;
let T, err;
for (const lim of [0.05, 0.15, 0.4, 1]) {
  [T, err] = MeshoptSimplifier.simplify(I, P, 3, Math.min(I.length, target * 3), lim, []);
  if (T.length / 3 <= target * 1.3) break;
}

// 사용 정점만 남기기
const used = new Map(), FP = [];
const FI = new Uint32Array(T.length);
for (let i = 0; i < T.length; i++) {
  let id = used.get(T[i]);
  if (id === undefined) { id = FP.length / 3; used.set(T[i], id); FP.push(P[T[i] * 3], P[T[i] * 3 + 1], P[T[i] * 3 + 2]); }
  FI[i] = id;
}
const pos = Float32Array.from(FP);
let minY = Infinity; for (let i = 1; i < pos.length; i += 3) minY = Math.min(minY, pos[i]);
for (let i = 1; i < pos.length; i += 3) pos[i] -= minY;
const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < pos.length; i++) { mn[i % 3] = Math.min(mn[i % 3], pos[i]); mx[i % 3] = Math.max(mx[i % 3], pos[i]); }

const pb = Buffer.from(pos.buffer), ib = Buffer.from(FI.buffer);
let bin = Buffer.concat([pb, ib]); if (bin.length % 4) bin = Buffer.concat([bin, Buffer.alloc(4 - bin.length % 4)]);
const gl = {
  asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], buffers: [{ byteLength: bin.length }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pb.length, target: 34962 }, { buffer: 0, byteOffset: pb.length, byteLength: ib.length, target: 34963 }],
  accessors: [{ bufferView: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3', min: mn, max: mx },
    { bufferView: 1, componentType: 5125, count: FI.length, type: 'SCALAR' }],
};
let js = Buffer.from(JSON.stringify(gl)); if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - js.length % 4, 0x20)]);
const head = Buffer.alloc(12); head.writeUInt32LE(0x46546C67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
const ch = (len, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(len, 0); h.writeUInt32LE(type, 4); return h; };
fs.writeFileSync(dst, Buffer.concat([head, ch(js.length, 0x4E4F534A), js, ch(bin.length, 0x004E4942), bin]));
console.log(`${src.split('/').pop()} -> ${dst.split('/').pop()}: tris ${I.length / 3} -> ${FI.length / 3}, verts ${pos.length / 3}, size ${(fs.statSync(dst).size / 1024).toFixed(0)} KB, height ${(mx[1]).toFixed(2)}, err ${err?.toFixed?.(4)}`);
