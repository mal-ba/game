"""문 모델(Meshy, 색 없음, 사람 뼈대와 걷기 동작이 잘못 붙어 있음) → 형상만 꺼내 문짝 / 문틀로 나누고 정점 색을 칠함
usage: NODE_PATH=<meshoptimizer 설치 폴더> python3 tools/bake_door.py 원본.glb models/door_leaf.glb models/door_frame.glb
문짝: 경첩이 x=0, 손잡이 쪽이 -x, 두께 방향 z. 문틀: 가운데가 x=0. 높이는 둘 다 원본 그대로(전체 1.9m)"""
import json, os, struct, subprocess, sys, tempfile
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glbio import load, save
src, out_leaf, out_frame = sys.argv[1:4]
IN, TOP = 0.358, 1.83  # 문틀 안쪽 반폭, 문짝 위 끝
b = open(src, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); o = 28 + n
def acc(i):
    a = j['accessors'][i]; dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a['componentType']]; c = {'VEC3': 3, 'SCALAR': 1}[a['type']]
    return np.frombuffer(b, dt, a['count'] * c, o + j['bufferViews'][a['bufferView']].get('byteOffset', 0) + a.get('byteOffset', 0)).copy()
pr = j['meshes'][0]['primitives'][0]; P = acc(pr['attributes']['POSITION']).reshape(-1, 3); I = acc(pr['indices']).astype(np.uint32).reshape(-1, 3)
C = P[I].mean(1); frame = (np.abs(C[:, 0]) > IN) | (C[:, 1] > TOP)
def reduce(tri, target):
    used = np.unique(tri); r = np.zeros(len(P), np.uint32); r[used] = np.arange(len(used)); y0 = P[used][:, 1].min()
    with tempfile.TemporaryDirectory() as t:
        save(t + '/a.glb', P[used], r[tri]); subprocess.run(['node', os.path.dirname(os.path.abspath(__file__)) + '/simplify.mjs', t + '/a.glb', t + '/b.glb', str(target), '0.0005'], check=True)
        Q, K = load(t + '/b.glb')
    Q[:, 1] += y0; return Q, K
def box(Q, K, lo, hi):  # 잘라낸 단면을 막는 상자
    V = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])], np.float32)
    F = [(0, 1, 3), (0, 3, 2), (4, 6, 7), (4, 7, 5), (0, 4, 5), (0, 5, 1), (2, 3, 7), (2, 7, 6), (0, 2, 6), (0, 6, 4), (1, 5, 7), (1, 7, 3)]
    return np.concatenate([Q, V]), np.concatenate([K, np.array(F) + len(Q)])
def shade(Q, base):
    return np.tile(np.array(base, np.float32), (len(Q), 1)) * (0.94 + 0.06 * np.sin(Q[:, 1:2] * 9 + Q[:, :1] * 31))
Q, K = reduce(I[~frame], 2600)
Q, K = box(Q, K, (-0.352, 0.02, -0.010), (0.352, TOP - 0.008, 0.010)); 
for s in (-1, 1): Q, K = box(Q, K, (min(s * .30, s * .354), 0.02, -0.027), (max(s * .30, s * .354), TOP - 0.006, 0.027))
col = shade(Q, (0.66, 0.55, 0.40)); metal = (np.abs(Q[:, 2]) > 0.0345) & (np.abs(Q[:, 1] - 0.83) < 0.09) & (Q[:, 0] < -0.15); col[metal] = (0.30, 0.25, 0.17)
Q[:, 0] -= 0.355; save(out_leaf, Q, K, col ** 2.2); print(out_leaf, len(K), 'tris', Q.min(0), Q.max(0), 'metal', metal.sum())
Q, K = reduce(I[frame], 700)
for s in (-1, 1): Q, K = box(Q, K, (min(s * .360, s * .40), 0, -0.085), (max(s * .360, s * .40), 1.88, 0.085))
Q, K = box(Q, K, (-0.40, TOP + 0.004, -0.085), (0.40, 1.88, 0.085))
save(out_frame, Q, K, shade(Q, (0.78, 0.70, 0.56)) ** 2.2); print(out_frame, len(K), 'tris', Q.min(0), Q.max(0))
