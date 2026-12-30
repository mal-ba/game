"""뼈대 있는 기사 GLB → 게임용: 대검 제거, 망토·고리는 몸통 뼈에 고정, 정점 색 칠하기, 단순화 (애니메이션 유지)
usage: NODE_PATH=<meshoptimizer 설치 위치> python3 tools/bake_knight.py 원본.glb models/knight.glb [삼각형 수]"""
import json, struct, subprocess, sys, tempfile, os
import numpy as np
src, dst = sys.argv[1:3]; target = int(sys.argv[3]) if len(sys.argv) > 3 else 26000
b = open(src, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); o0 = 28 + n
DT = {5126: np.float32, 5125: np.uint32, 5121: np.uint8, 5123: np.uint16}; NC = {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]; o = o0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0); k = NC[a['type']]
    return np.frombuffer(b, DT[a['componentType']], a['count'] * k, o).reshape(-1, k)
p = j['meshes'][0]['primitives'][0]; at = p['attributes']
P0 = acc(at['POSITION']); J0 = acc(at['JOINTS_0']); W0 = acc(at['WEIGHTS_0']); I = acc(p['indices']).reshape(-1, 3)
_, first, inv = np.unique(np.round(P0 / 1e-4).astype(int), axis=0, return_index=True, return_inverse=True)
P = P0[first].astype(np.float64); J = J0[first].copy(); W = W0[first].copy(); T = inv.ravel()[I]
T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])]
bone = {j['nodes'][x].get('name', '').replace('mixamorig:', ''): i for i, x in enumerate(j['skins'][0]['joints'])}
x, y, z = P.T
# 대검: 손 아래 칼날 + 손 위 손잡이 (주먹은 남김)
sword = ((x < -.125) & (y < 1.105) & (z > .1)) | ((x < -.25) & (y > 1.2) & (z > .24) & (y < 1.55))
ring = ((x < -.44) & (y < .72) & (y > .35) & (z > .29)) | ((x > .5) & (y > .6) & (y < .95)) | ((y > 1.7) & (z > .28))
T = T[~sword[T].any(1) | ring[T].all(1)]
def bind(sel, names, w): J[sel] = 0; W[sel] = 0; J[sel, 0] = bone[names[0]]; J[sel, 1] = bone[names[1]]; W[sel, 0] = w; W[sel, 1] = 1 - w
bind(ring, ('Spine2', 'Hips'), 1.0)
cape = ((z < .035 + .05 * np.clip((y - .6) / .45, 0, 1)) | ((np.abs(x - .1) > .19) & (z < .125) & (x < .36))) & (y < 1.2) & ~ring; bind(cape, ('Spine2', 'Hips'), np.clip((y[cape] - .7) / .5, 0, 1))
# 색: 어두운 강철 + 볼록한 모서리 밝게, 망토·두건은 짙은 보라, 뿔은 뼈색, 고리는 빛나는 보라
fn = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]); N = np.zeros_like(P)
for k in range(3): np.add.at(N, T[:, k], fn)
N /= np.maximum(np.linalg.norm(N, axis=1), 1e-12)[:, None]
def nb(v):
    s = np.zeros((len(P),) + v.shape[1:]); c = np.zeros(len(P))
    for a, d in ((0, 1), (1, 2), (2, 0)):
        np.add.at(s, T[:, a], v[T[:, d]]); np.add.at(s, T[:, d], v[T[:, a]]); np.add.at(c, T[:, a], 1); np.add.at(c, T[:, d], 1)
    return s / np.maximum(c, 1).reshape((-1,) + (1,) * (v.ndim - 1))
S = P
for _ in range(6): S = nb(S)
cv = np.clip(((P - S) * N).sum(1) / .006, -1, 1)
rgb = lambda h: np.array([(h >> 16) / 255, (h >> 8 & 255) / 255, (h & 255) / 255])
C = np.tile(rgb(0x4a5264), (len(P), 1)); edge = np.clip((cv - .45) / .55, 0, 1)[:, None]; C = C * (1 - edge * .7) + rgb(0xc9b27a) * edge * .7
cloth = lambda sel, h: C.__setitem__(sel, rgb(h) * (1 + .3 * cv[sel])[:, None])
cx = np.abs(x - .1); head = (y > 1.28) & (cx < .16) & (z > .09) & (y < 1.63); cloth(head, 0x32224a); cloth(cape, 0x38204f)
horn = (y > 1.25) & (z < .13) & ~head & ~((cx > .1) & (cx < .3) & (y < 1.36) & (z > .1)); C[horn] = rgb(0xb8ab92) * (1 + .25 * cv[horn])[:, None]
face = head & (cx < .062) & (y > 1.38) & (y < 1.53) & (z > .22); C[face] = rgb(0x0b0810)
C[ring] = rgb(0xa45cff); C = np.clip(C * (1 + .25 * np.clip(cv, -1, 0))[:, None], 0, 1) ** 2.2
# 단순화
with tempfile.TemporaryDirectory() as d:
    P.astype(np.float32).tofile(d + '/p'); T.astype(np.uint32).tofile(d + '/i')
    js = """const {MeshoptSimplifier:M}=require('meshoptimizer'),f=require('fs'),d=process.argv[1],r=(n,C)=>{const b=f.readFileSync(d+n);return new C(b.buffer.slice(b.byteOffset,b.byteOffset+b.length))};
M.ready.then(()=>{const [t,e]=M.simplify(r('/i',Uint32Array),r('/p',Float32Array),3,+process.argv[2]*3,1,[]);f.writeFileSync(d+'/o',Buffer.from(t.buffer,t.byteOffset,t.byteLength));console.log('err',e)})"""
    subprocess.run(['node', '-e', js, d, str(target)], check=True, env=os.environ); T = np.fromfile(d + '/o', np.uint32)
u, T = np.unique(T, return_inverse=True)
# 저장: 메시만 새로 쓰고 뼈대·애니메이션은 그대로 옮김
out = bytearray(); bvs = []; accs = []
def put(a, ct, ty, mm=False):
    while len(out) % 4: out.append(0)
    bvs.append({'buffer': 0, 'byteOffset': len(out), 'byteLength': a.nbytes}); out.extend(a.tobytes()); c = {'bufferView': len(bvs) - 1, 'componentType': ct, 'count': a.size // NC[ty], 'type': ty}
    if mm: r = a.reshape(-1, NC[ty]); c['min'] = r.min(0).tolist(); c['max'] = r.max(0).tolist()
    accs.append(c); return len(accs) - 1
memo = {}
def keep(i, mm=False):
    if i not in memo: a = j['accessors'][i]; memo[i] = put(acc(i), a['componentType'], a['type'], mm)
    return memo[i]
attrs = {'POSITION': put(P[u].astype(np.float32), 5126, 'VEC3', True), 'COLOR_0': put(C[u].astype(np.float32), 5126, 'VEC3'),
         'JOINTS_0': put(J[u].astype(np.uint8), 5121, 'VEC4'), 'WEIGHTS_0': put(W[u].astype(np.float32), 5126, 'VEC4')}
g = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': j['scenes'], 'nodes': j['nodes'], 'meshes': [{'primitives': [{'attributes': attrs, 'indices': put(T.astype(np.uint32), 5125, 'SCALAR')}]}]}
sk = dict(j['skins'][0]); sk['inverseBindMatrices'] = keep(sk['inverseBindMatrices']); g['skins'] = [sk]
g['animations'] = [{'name': a['name'], 'channels': a['channels'], 'samplers': [{**s, 'input': keep(s['input'], True), 'output': keep(s['output'])} for s in a['samplers']]} for a in j['animations']]
while len(out) % 4: out.append(0)
g['buffers'] = [{'byteLength': len(out)}]; g['bufferViews'] = bvs; g['accessors'] = accs
h = json.dumps(g, separators=(',', ':')).encode(); h += b' ' * (-len(h) % 4)
open(dst, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(h) + len(out)) + struct.pack('<II', len(h), 0x4E4F534A) + h + struct.pack('<II', len(out), 0x004E4942) + out)
print(dst, len(u), 'verts', len(T) // 3, 'tris', os.path.getsize(dst) // 1024, 'KB')
