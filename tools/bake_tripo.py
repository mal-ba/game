"""텍스처가 있는 GLB(Tripo) → 단순화한 GLB에 원본 텍스처 색을 정점 색으로 옮김
usage: python3 tools/bake_tripo.py 원본.glb 단순화.glb 출력.glb [--muzzle-x] [--split-y 높이]   (--muzzle-x: 총구 +Z → -X 로 돌림)"""
import sys, os, io, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image
from glbio import load, save
src, low, dst = sys.argv[1:4]
b = open(src, 'rb').read(); jl = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + jl]); bin0 = 20 + jl + 8
def view(i, extra=0): bv = j['bufferViews'][i]; o = bin0 + bv.get('byteOffset', 0); return b[o + extra:o + bv['byteLength']]
def acc(i, n):
    a = j['accessors'][i]; assert 'byteStride' not in j['bufferViews'][a['bufferView']]
    return np.frombuffer(view(a['bufferView'], a.get('byteOffset', 0)), np.float32, a['count'] * n).reshape(-1, n)
pr = j['meshes'][0]['primitives'][0]; P = acc(pr['attributes']['POSITION'], 3).copy(); UV = acc(pr['attributes']['TEXCOORD_0'], 2)
P[:, 1] -= P[:, 1].min()
tex = j['textures'][j['materials'][0]['pbrMetallicRoughness']['baseColorTexture']['index']]
si = tex.get('source', next(iter(tex.get('extensions', {}).values()), {}).get('source'))
im = np.asarray(Image.open(io.BytesIO(view(j['images'][si]['bufferView']))).convert('RGB'), np.float32) / 255
h, w = im.shape[:2]; px = im[(UV[:, 1] % 1 * h).astype(int).clip(0, h - 1), (UV[:, 0] % 1 * w).astype(int).clip(0, w - 1)]
Q, I = load(low); C = np.zeros((len(Q), 3), np.float32)
for s in range(0, len(Q), 200):  # 가장 가까운 원본 정점 8개의 평균 색
    d = ((Q[s:s + 200, None] - P[None]) ** 2).sum(2); k = np.argpartition(d, 8, axis=1)[:, :8]; C[s:s + 200] = np.median(px[k], axis=1)
if '--split-y' in sys.argv:  # 이 높이에서 면을 잘라 위/아래를 각각 한 가지 색으로 (탄약: 황동 머리 / 파란 몸통)
    Y = float(sys.argv[sys.argv.index('--split-y') + 1]); col = [np.median(px[P[:, 1] < Y - .02], axis=0), np.median(px[P[:, 1] > Y + .02], axis=0)]
    ids, NQ, NC, NI = {}, [], [], []
    def vid(key, p, side):
        if (key, side) not in ids: ids[key, side] = len(NQ); NQ.append(p); NC.append(col[side])
        return ids[key, side]
    for tri in I:
        for side in (0, 1):  # 한쪽 반평면으로 자르기
            poly = []
            for a, c in zip(tri, np.roll(tri, -1)):
                ia, ic = (Q[a, 1] > Y) == side, (Q[c, 1] > Y) == side
                if ia: poly.append(vid(int(a), Q[a], side))
                if ia != ic: f = (Y - Q[a, 1]) / (Q[c, 1] - Q[a, 1]); poly.append(vid((min(a, c), max(a, c)), Q[a] + (Q[c] - Q[a]) * f, side))
            for k in range(1, len(poly) - 1): NI.append([poly[0], poly[k], poly[k + 1]])
    Q, C, I = np.array(NQ, np.float32), np.array(NC, np.float32), np.array(NI)
if '--muzzle-x' in sys.argv: Q = np.stack([-Q[:, 2], Q[:, 1], Q[:, 0]], 1)
save(dst, Q, I, C ** 2.2); print(dst, len(Q), 'verts', len(I), 'tris', os.path.getsize(dst) // 1024, 'KB')
