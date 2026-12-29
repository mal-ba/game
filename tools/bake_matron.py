# 참고 이미지를 정면(+Z) 투영해 정점 색(COLOR_0)을 굽는다
import json, struct, sys
import numpy as np
from PIL import Image
src, img, dst = sys.argv[1], sys.argv[2], sys.argv[3]
b = open(src, 'rb').read(); jl = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + jl]); bin0 = 20 + jl + 8
def acc(i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]; off = bin0 + bv.get('byteOffset', 0)
    dt = {5126: np.float32, 5125: np.uint32}[a['componentType']]; n = 3 if a['type'] == 'VEC3' else 1
    return np.frombuffer(b, dt, a['count'] * n, off).reshape(-1, n) if n > 1 else np.frombuffer(b, dt, a['count'], off)
pr = j['meshes'][0]['primitives'][0]; P = acc(pr['attributes']['POSITION']).copy(); I = acc(pr['indices']).copy()
im = np.asarray(Image.open(img).convert('RGB')).astype(np.float32) / 255; H, W = im.shape[:2]
lum = im.mean(2); mask = lum < 0.80
ys, xs = np.nonzero(mask)
# 바닥 그림자 행 제외: 마스크 아래쪽 경계는 발 끝
print('img bbox', xs.min(), xs.max(), ys.min(), ys.max())
x0, x1 = P[:, 0].min(), P[:, 0].max(); y0, y1 = P[:, 1].min(), P[:, 1].max()
def proj(s, ox, oy):  # 모델 (x,y) → 이미지 (u,v)
    return P[:, 0] * s + ox, (y1 - P[:, 1]) * s + oy
def iou(s, ox, oy):
    u, v = proj(s, ox, oy); u = np.clip(u.astype(int), 0, W - 1); v = np.clip(v.astype(int), 0, H - 1)
    m = np.zeros((H, W), bool); m[v, u] = True
    from scipy.ndimage import binary_dilation
    m = binary_dilation(m, iterations=2)
    return (m & mask).sum() / (m | mask).sum()
s0 = (ys.max() - ys.min()) / (y1 - y0); ox0 = xs.min() - x0 * s0; oy0 = ys.min()
best = (iou(s0, ox0, oy0), s0, ox0, oy0); print('init', best)
for it in range(3):
    _, s, ox, oy = best; st = [0.04, 0.015, 0.005][it]; dp = [24, 8, 3][it]
    for ds in (-st, 0, st):
        for dx in (-dp, 0, dp):
            for dy in (-dp, 0, dp):
                r = iou(s * (1 + ds), ox + dx, oy + dy)
                if r > best[0]: best = (r, s * (1 + ds), ox + dx, oy + dy)
    print('iter', it, best)
_, s, ox, oy = best
u, v = proj(s, ox, oy)
ui = np.clip(np.round(u).astype(int), 0, W - 1); vi = np.clip(np.round(v).astype(int), 0, H - 1)
# 가림 판정: 3px 셀 z-버퍼
cs = 3; gu, gv = ui // cs, vi // cs; zb = np.full((H // cs + 1, W // cs + 1), -9.0)
np.maximum.at(zb, (gv, gu), P[:, 2])
from scipy.ndimage import maximum_filter
zb = maximum_filter(zb, size=3)
depth = zb[gv, gu] - P[:, 2]  # 0이면 정면에서 보임
# 이미지 색 (배경 흰색은 근처 어두운 색으로 대체: 모델이 이미지 실루엣 밖으로 삐져나온 곳)
from scipy.ndimage import distance_transform_edt
_, (iy, ix) = distance_transform_edt(~mask, return_indices=True)
C = im[iy[vi, ui], ix[vi, ui]].copy()
# 가려진/뒤쪽 정점: 어둡게, 보랏빛 검정 쪽으로
occl = np.clip((depth - 0.03) / 0.12, 0, 1)[:, None]
dark = np.array([0.10, 0.08, 0.10])
C = C * (1 - 0.65 * occl) + dark * 0.65 * occl
C = np.clip(C, 0, 1)
# 어두운 밤 조명용으로 대비 유지하며 약간 밝게, sRGB → linear
C = np.clip(C * 1.08, 0, 1); C = C ** 2.2
Cb = C.astype(np.float32).tobytes()
# GLB 다시 쓰기 (POSITION, COLOR_0, indices)
pb = P.astype(np.float32).tobytes(); ib = I.astype(np.uint32).tobytes()
binb = pb + Cb + ib; binb += b'\0' * (-len(binb) % 4)
g = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0}],
     'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'COLOR_0': 1}, 'indices': 2}]}], 'buffers': [{'byteLength': len(binb)}],
     'bufferViews': [{'buffer': 0, 'byteOffset': 0, 'byteLength': len(pb), 'target': 34962}, {'buffer': 0, 'byteOffset': len(pb), 'byteLength': len(Cb), 'target': 34962},
                     {'buffer': 0, 'byteOffset': len(pb) + len(Cb), 'byteLength': len(ib), 'target': 34963}],
     'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': len(P), 'type': 'VEC3', 'min': P.min(0).tolist(), 'max': P.max(0).tolist()},
                   {'bufferView': 1, 'componentType': 5126, 'count': len(P), 'type': 'VEC3'},
                   {'bufferView': 2, 'componentType': 5125, 'count': len(I), 'type': 'SCALAR'}]}
js = json.dumps(g).encode(); js += b' ' * (-len(js) % 4)
out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binb)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(binb), 0x004E4942) + binb
open(dst, 'wb').write(out); print(dst, len(out) // 1024, 'KB', 'visible frac', (depth < 0.03).mean())
# 디버그: 투영 실루엣 겹침
dbg = (im * 255).astype(np.uint8).copy(); dbg[vi, ui] = [255, 0, 0]; Image.fromarray(dbg).save(dst + '.align.png')
