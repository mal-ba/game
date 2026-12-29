"""GLB 정점 클러스터링 디시메이션 (Momo는 받침대 제거).
usage: python3 tools/decimate_momo.py in.glb out.glb [cell] [--keep-base]"""
import json, struct, sys
import numpy as np

src, dst = sys.argv[1], sys.argv[2]
cell = float(sys.argv[3]) if len(sys.argv) > 3 else 0.012
keep_base = '--keep-base' in sys.argv
b = open(src, 'rb').read()
jl = struct.unpack('<I', b[12:16])[0]
j = json.loads(b[20:20 + jl])
bin0 = 20 + jl + 8
prim = j['meshes'][0]['primitives'][0]

def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]
    off = bin0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a['componentType']]
    n = {'SCALAR': 1, 'VEC3': 3}[a['type']]
    return np.frombuffer(b, dt, a['count'] * n, off).reshape(-1, n) if n > 1 else np.frombuffer(b, dt, a['count'], off)

P = acc(prim['attributes']['POSITION']).astype(np.float64)
I = acc(prim['indices']).astype(np.int64).reshape(-1, 3)

# 받침대(바닥 원판) 제거: 세 정점 모두 y < -0.78 인 삼각형
if not keep_base:
    I = I[~(P[I][:, :, 1] < -0.78).all(axis=1)]

q = np.floor(P / cell).astype(np.int64)
_, inv = np.unique(q, axis=0, return_inverse=True)
inv = inv.ravel()
n = inv.max() + 1
NP = np.zeros((n, 3)); cnt = np.zeros(n)
np.add.at(NP, inv, P); np.add.at(cnt, inv, 1)
NP /= np.maximum(cnt, 1)[:, None]
T = inv[I]
T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])]
used, T = np.unique(T, return_inverse=True)
T = T.reshape(-1, 3)
NP = NP[used].astype(np.float32)
# 바닥을 y=0으로 정렬
NP[:, 1] -= NP[:, 1].min()
idx = T.astype(np.uint32)

pos_b = NP.tobytes(); idx_b = idx.tobytes()
bin_data = pos_b + idx_b
bin_data += b'\0' * ((4 - len(bin_data) % 4) % 4)
gl = {
    'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}],
    'nodes': [{'mesh': 0, 'name': 'momo'}],
    'meshes': [{'primitives': [{'attributes': {'POSITION': 0}, 'indices': 1}]}],
    'buffers': [{'byteLength': len(bin_data)}],
    'bufferViews': [{'buffer': 0, 'byteOffset': 0, 'byteLength': len(pos_b), 'target': 34962},
                    {'buffer': 0, 'byteOffset': len(pos_b), 'byteLength': len(idx_b), 'target': 34963}],
    'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': len(NP), 'type': 'VEC3',
                   'min': NP.min(0).tolist(), 'max': NP.max(0).tolist()},
                  {'bufferView': 1, 'componentType': 5125, 'count': idx.size, 'type': 'SCALAR'}],
}
js = json.dumps(gl).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(bin_data))
out += struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(bin_data), 0x004E4942) + bin_data
open(dst, 'wb').write(out)
print(f'verts {len(P)} -> {len(NP)}, tris {len(I)} -> {len(T)}, {len(out)/1e6:.2f} MB')
