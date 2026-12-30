"""집 모델 굽기: 미터 단위 변환 + 정점 색(재질별 + AO) + 게임용 충돌/실내 그리드(JSON)
usage: python3 tools/bake_house.py <경량화된 glb> villa|apt <out.glb> <out.json> [debug.png]
경량화: node tools/simplify.mjs <Meshy 원본> <경량화.glb> 40000 0.0001  (바닥 y=0으로 맞춰짐)"""
import json, sys, os
import numpy as np
from scipy import ndimage
sys.path.insert(0, os.path.dirname(__file__))
from glbio import load, save, samples

src, kind, out_glb, out_json = sys.argv[1:5]
dbg = sys.argv[5] if len(sys.argv) > 5 else None
P, I = load(src)
rng = np.random.default_rng(7)

if kind == 'villa':
    SCALE = 6.0     # 1층 높이 약 3m
    # 옆문 뚫기 (원본 좌표, simplify 후 바닥 y=0): 정면(+Z) 벽 z≈0.71, 계단 앞 x≈0.035, 실내 바닥 y≈0.057
    C = P[I].mean(1)
    door = (C[:, 0] > -0.07) & (C[:, 0] < 0.14) & (C[:, 2] > 0.66) & (C[:, 2] < 0.76) & (C[:, 1] > 0.06) & (C[:, 1] < 0.43)
    # 정문(-Z): 넓은 계단 위 큰 문 x -0.43~-0.03, 높이 0.065~0.37
    door |= (C[:, 0] > -0.43) & (C[:, 0] < -0.03) & (C[:, 2] < -0.5) & (C[:, 1] > 0.065) & (C[:, 1] < 0.37)
    I = I[~door]; print('door tris removed', door.sum())
else:
    SCALE = 18.0    # 벽 높이 약 2.7m
    # 평면도 바깥의 글자 같은 잡조각 제거: 연결 요소 중 작은 것
    n = len(P); parent = np.arange(n)
    def find(a):
        while parent[a] != a: parent[a] = parent[parent[a]]; a = parent[a]
        return a
    # 벡터화 union-find (반복 압축)
    lab = np.arange(n)
    e = np.concatenate([I[:, [0, 1]], I[:, [1, 2]]])
    for _ in range(200):
        m = np.minimum(lab[e[:, 0]], lab[e[:, 1]])
        old = lab.copy(); np.minimum.at(lab, e[:, 0], m); np.minimum.at(lab, e[:, 1], m); lab = lab[lab]
        if (lab == old).all(): break
    tl = lab[I[:, 0]]; u, cnt = np.unique(tl, return_counts=True)
    big = u[cnt > len(I) * 0.002]
    # 큰 요소 바닥판 bbox 밖에 있는 작은 요소는 버림
    keep = np.isin(tl, big)
    main = I[keep]; mp = P[np.unique(main)]; lo, hi = mp.min(0), mp.max(0)
    C = P[I].mean(1)
    inbox = (C[:, 0] > lo[0]) & (C[:, 0] < hi[0]) & (C[:, 2] > lo[2]) & (C[:, 2] < hi[2])
    keepT = keep | inbox
    # 바닥판 아래로 떨어진 글자(평면도 밖)는 inbox 로도 못 거르니 바닥판 기준으로 다시 확인
    print('junk tris removed', (~keepT).sum()); I = I[keepT]

# 미터 단위, 중심 정렬 (x,z는 바닥 외곽 중심, y는 0 = 바닥)
used = np.unique(I); remap = -np.ones(len(P), int); remap[used] = np.arange(len(used)); P = P[used] * SCALE; I = remap[I]
P[:, 1] -= P[:, 1].min()
cx, cz = (P[:, 0].min() + P[:, 0].max()) / 2, (P[:, 2].min() + P[:, 2].max()) / 2
P[:, 0] -= cx; P[:, 2] -= cz
H = P[:, 1].max(); print(kind, 'size m', P.max(0) - P.min(0))

# 정점 법선
T = P[I]; fn = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
N = np.zeros_like(P); [np.add.at(N, I[:, k], fn) for k in range(3)]
N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)

# ── 그리드 ──
CELL = 0.25
pts, _ = samples(P, I, 0.08)
PAD = 3.0  # 문틈을 닫는 계산이 격자 끝에 막히지 않게 여백
x0, z0 = P[:, 0].min() - PAD, P[:, 2].min() - PAD
nx = int(np.ceil((P[:, 0].max() + PAD - x0) / CELL)); nz = int(np.ceil((P[:, 2].max() + PAD - z0) / CELL))
gi = ((pts[:, 0] - x0) / CELL).astype(int); gk = ((pts[:, 2] - z0) / CELL).astype(int)
lowm = pts[:, 1] < 0.9
floor = np.full((nz, nx), -1.0); np.maximum.at(floor, (gk[lowm], gi[lowm]), pts[lowm, 1])
top = np.full((nz, nx), -1.0); np.maximum.at(top, (gk, gi), pts[:, 1])
band = (pts[:, 1] > 0.6) & (pts[:, 1] < 2.0)
wall = np.zeros((nz, nx), bool); wall[gk[band], gi[band]] = True
# 실내: 벽을 닫아(문틈 메움) 바깥에서 채운 뒤 남은 곳
RC = 11  # 유클리드 닫기 반경(칸) → 짧은 벽 사이 3m 남짓한 문틈까지 메움
dil = ndimage.distance_transform_edt(~wall) <= RC
closed = (ndimage.distance_transform_edt(dil) > RC) | wall
outside = ~closed; lab_o, _ = ndimage.label(outside)
border = set(np.unique(np.concatenate([lab_o[0], lab_o[-1], lab_o[:, 0], lab_o[:, -1]]))) - {0}
outside = np.isin(lab_o, list(border))
inside = ~outside & ~wall & (floor >= 0)
if kind == 'villa':  # 빌라는 지붕 아래만 실내
    roof = np.zeros((nz, nx), bool); m = pts[:, 1] > 2.5; roof[gk[m], gi[m]] = True
    inside &= ndimage.binary_erosion(roof, iterations=1)
# 건물 본체 = 실내 + 벽 (2m 여유). 그 밖에 떨어진 조각(평면도 글자 등)은 지움
bl, nb_ = ndimage.label(ndimage.binary_dilation(inside | wall, iterations=2))
bl_big = np.argmax(np.bincount(bl.ravel())[1:]) + 1  # 가장 큰 덩어리 = 건물
body = ndimage.binary_dilation(ndimage.binary_fill_holes(bl == bl_big), iterations=8 if kind == 'villa' else 2)  # 빌라는 바깥 계단 보존
wall &= body
tc = P[I].mean(1); ti = ((tc[:, 0] - x0) / CELL).astype(int).clip(0, nx - 1); tk = ((tc[:, 2] - z0) / CELL).astype(int).clip(0, nz - 1)
far = ~body[tk, ti]; print('far fragments removed', far.sum()); I = I[~far]
floor[~body] = -1; top[~body] = -1
# 바닥 샘플이 빠진 칸(가구 밑 등)은 이웃 바닥 높이로 채움 → 집 안에서 땅으로 빠지지 않게
foot = ndimage.binary_fill_holes(inside | wall)
for _ in range(20):
    hole = foot & (floor < 0)
    if not hole.any(): break
    nb = ndimage.maximum_filter(floor, size=3); floor[hole] = nb[hole]
print('cells', nx, nz, 'inside', inside.sum(), 'wall', wall.sum())

# 입구 찾기: 바깥(닫기 전)과 실내가 맞닿는 곳
open_out = ~wall; lab2, _ = ndimage.label(open_out)
b2 = set(np.unique(np.concatenate([lab2[0], lab2[-1], lab2[:, 0], lab2[:, -1]]))) - {0}
reach = np.isin(lab2, list(b2))
entry = reach & inside
print('inside reachable from outside (entry cells):', entry.sum())

# 힐템 자리: 벽에서 먼 실내 칸 중 서로 멀리 떨어진 곳
dist = ndimage.distance_transform_edt(inside & reach)
heal = []
cand = np.argwhere(dist >= 3)
if len(cand):
    k0 = cand[np.argmax(dist[cand[:, 0], cand[:, 1]])]; heal.append(k0)
    nheal = 3 if kind == 'apt' else 2
    while len(heal) < nheal:
        d = np.min([np.hypot(*(cand - h).T) for h in heal], axis=0)
        heal.append(cand[np.argmax(d)])
heal = [[round(x0 + (k[1] + .5) * CELL, 2), round(z0 + (k[0] + .5) * CELL, 2)] for k in heal]
print('heal spots', heal)

# ── 채색 ──
def noise(p, f):  # 위치 기반 부드러운 잡음 0.85~1.15
    return 1 + 0.15 * np.sin(p[:, 0] * f + np.sin(p[:, 2] * f * 0.7) * 2) * np.sin(p[:, 2] * f * 1.3 + p[:, 1] * f)
vi = ((P[:, 0] - x0) / CELL).astype(int).clip(0, nx - 1); vk = ((P[:, 2] - z0) / CELL).astype(int).clip(0, nz - 1)
ny_ = N[:, 1]; y = P[:, 1]; Cc = np.zeros_like(P)
if kind == 'villa':
    wallc = np.array([0.80, 0.74, 0.62]); roofc = np.array([0.20, 0.21, 0.25]); trim = np.array([0.88, 0.87, 0.84])
    stone = np.array([0.45, 0.44, 0.42]); wood = np.array([0.42, 0.27, 0.16])
    Cc[:] = wallc
    Cc[(ny_ < -0.4) & (y > 2.0)] = trim
    Cc[(ny_ > 0.3) & (y > 2.4)] = roofc
    Cc[(y < 0.45) & (np.abs(ny_) < 0.6)] = stone
    lowflat = (ny_ > 0.7) & (y < 0.45)
    Cc[lowflat] = stone
    Cc[lowflat & inside[vk, vi]] = wood
    Cc *= noise(P, 2.2)[:, None]
else:
    rooms, nroom = ndimage.label(inside)
    floors = np.array([[0.52, 0.37, 0.23], [0.40, 0.27, 0.17], [0.62, 0.60, 0.56], [0.58, 0.50, 0.40], [0.35, 0.36, 0.38]])
    furn = np.array([[0.30, 0.31, 0.34], [0.72, 0.64, 0.52], [0.45, 0.30, 0.20], [0.20, 0.20, 0.22], [0.26, 0.38, 0.40], [0.55, 0.22, 0.20], [0.80, 0.78, 0.74]])
    wallc = np.array([0.86, 0.85, 0.81]); concrete = np.array([0.46, 0.46, 0.45])
    Cc[:] = wallc
    tall = top[vk, vi] > 2.0
    fl = (ny_ > 0.7) & (y < 0.4)
    rid = rooms[vk, vi]
    Cc[fl] = floors[rid[fl] % len(floors)]
    # 가구: 키 큰 벽 칸이 아니고 바닥보다 높은 곳 → 덩어리마다 다른 색
    fcell = (top > 0.35) & (top <= 2.0); flab, _ = ndimage.label(fcell)
    fm = ~tall & ~fl & (y > 0.25)
    Cc[fm] = furn[(flab[vk, vi][fm] * 7) % len(furn)]
    Cc[tall & (ny_ > 0.7)] = np.array([0.30, 0.30, 0.30])  # 벽 윗면
    Cc[(y < 0.25) & (np.abs(ny_) < 0.6) & ~inside[vk, vi]] = concrete
    Cc *= noise(P, 3.0)[:, None]

# AO: 법선 방향 반구로 짧은 광선을 쏴서 가려진 정도만큼 어둡게 (창틀·문틀·구석 표현)
VOX = 0.12; vo = P.min(0) - 1
occ = np.zeros(tuple(((P.max(0) - vo) / VOX).astype(int) + 3), bool)
q = ((pts - vo) / VOX).astype(int); occ[q[:, 0], q[:, 1], q[:, 2]] = True
dirs = rng.normal(size=(10, 3)); dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
hits = np.zeros(len(P))
for d in dirs:
    dd = np.where((N @ d)[:, None] < 0, -d, d)  # 반구로 뒤집기
    hit = np.zeros(len(P), bool)
    for t in (0.25, 0.45, 0.7, 1.0):
        qq = ((P + N * 0.15 + dd * t - vo) / VOX).astype(int)
        qq = np.clip(qq, 0, np.array(occ.shape) - 1); hit |= occ[qq[:, 0], qq[:, 1], qq[:, 2]]
    hits += hit
ao = hits / len(dirs); Cc *= (1 - 0.55 * ao)[:, None]

# ── 아파트 지붕: 실내+벽 칸을 행 단위로 묶어 상자 슬래브 ──
if kind == 'apt':
    wallTop = float(np.percentile(top[wall], 90)); roofm = ndimage.binary_dilation(inside | wall, iterations=1) & ~outside | (inside | wall)
    RP, RI, RC = [], [], []
    def box(xa, xb, za, zb, ya, yb):
        V = [[xx, yy, zz] for xx in (xa, xb) for yy in (ya, yb) for zz in (za, zb)]  # idx = ix*4 + iy*2 + iz
        f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
        for q4 in f:  # 면마다 정점을 따로 둬서 평평하게 보이게
            b = len(RP); RP.extend(V[k] for k in q4); RI.extend([[b, b + 1, b + 2], [b, b + 2, b + 3]])
    for k in range(nz):
        row = roofm[k]; i = 0
        while i < nx:
            if row[i]:
                j = i
                while j < nx and row[j]: j += 1
                box(x0 + i * CELL, x0 + j * CELL, z0 + k * CELL, z0 + (k + 1) * CELL, wallTop, wallTop + 0.22); i = j
            else: i += 1
    RP = np.array(RP); RI = np.array(RI)
    RC = np.where((RP[:, 1] > wallTop + 0.1)[:, None], np.array([0.33, 0.33, 0.34]), np.array([0.80, 0.80, 0.78]))
    I = np.concatenate([I, RI + len(P)]); P = np.concatenate([P, RP]); Cc = np.concatenate([Cc, RC])
    top[roofm] = np.maximum(top[roofm], wallTop + 0.22)
    print('roof boxes', len(RI) // 12, 'wallTop', round(wallTop, 2))

def ceil_grid(P, I, top, floor, x0, z0):
    """칸마다 지붕 밑면 높이 (없으면 -1). 문틀이 낮아도 서서 지나가고 조금 뛸 수 있게 바닥 + 2.15m 이상"""
    p, _ = samples(P, I, 0.05); p = p[p[:, 1] > 1.95]; lo = np.full(top.shape, 99.0)
    np.minimum.at(lo, (((p[:, 2] - z0) / CELL).astype(int), ((p[:, 0] - x0) / CELL).astype(int)), p[:, 1])
    lo = np.where(lo > 90, top - 0.22, lo)  # 큰 판 가운데라 샘플이 빠진 칸 = 아파트 지붕 슬래브(두께 0.22)
    return np.where(top > 2, np.minimum(np.maximum(lo, np.maximum(floor, 0) + 2.15), top), -1)
ceil = ceil_grid(P, I, top, floor, x0, z0)
save(out_glb, P, I, np.clip(Cc, 0, 1) ** 2.2)
flags = wall.astype(np.uint8) | (inside.astype(np.uint8) << 1)
json.dump({'cell': CELL, 'nx': nx, 'nz': nz, 'x0': round(float(x0), 3), 'z0': round(float(z0), 3), 'h': round(float(H), 2),
           'floor': np.round(floor * 100).astype(int).ravel().tolist(), 'top': np.round(top * 100).astype(int).ravel().tolist(),
           'ceil': np.round(ceil * 100).astype(int).ravel().tolist(),
           'flags': flags.ravel().tolist(), 'heal': heal}, open(out_json, 'w'), separators=(',', ':'))
print(out_glb, os.path.getsize(out_glb) // 1024, 'KB', out_json, os.path.getsize(out_json) // 1024, 'KB')
if dbg:
    from PIL import Image
    im = np.zeros((nz, nx, 3), np.uint8); im[floor >= 0] = [60, 60, 60]; im[inside] = [40, 110, 40]; im[entry] = [40, 200, 40]; im[wall] = [230, 230, 230]
    for hx, hz in heal: im[int((hz - z0) / CELL), int((hx - x0) / CELL)] = [255, 0, 0]
    Image.fromarray(im).resize((nx * 4, nz * 4), Image.NEAREST).save(dbg)
