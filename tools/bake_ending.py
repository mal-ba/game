"""달 · 엔딩 집 · 엔딩 캐릭터: Meshy 원본(형상만)에 색을 칠하고 색 경계를 지키며 단순화
usage: NODE_PATH=<meshoptimizer 설치 위치> python3 tools/bake_ending.py moon|home|hero 원본.glb models/<이름>.glb [삼각형 수]"""
import sys, os, subprocess, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from glbio import load, save
kind, src, dst = sys.argv[1:4]
target = int(sys.argv[4]) if len(sys.argv) > 4 else {'moon': 20000, 'home': 44000, 'hero': 14000}[kind]
P, I = load(src); P = P.astype(np.float64)
rgb = lambda h: np.array([(h >> 16) / 255, (h >> 8 & 255) / 255, (h & 255) / 255])
def weld(P, I, eps=1e-4):
    _, first, w = np.unique(np.round(P / eps).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    I = w.ravel()[I]; I = I[(I[:, 0] != I[:, 1]) & (I[:, 1] != I[:, 2]) & (I[:, 0] != I[:, 2])]
    return P[first], I
def cut(P, I, ax, v, near=None):  # 평면 ax=v 에 걸친 삼각형을 잘라 색 경계를 곧게 함
    d = P[:, ax] - v; d[np.abs(d) < 1e-6] = 0; sg = np.sign(d)[I]; hit = (sg.min(1) < 0) & (sg.max(1) > 0)
    if near is not None: hit &= near(P[I])
    new, mid, out = [], {}, []
    def at(a, b):
        e = (min(a, b), max(a, b))
        if e not in mid: mid[e] = len(P) + len(new); new.append(P[a] + (P[b] - P[a]) * (d[a] / (d[a] - d[b])))
        return mid[e]
    for t in I[hit]:
        poly = {1: [], -1: []}
        for i in range(3):
            a, b = int(t[i]), int(t[(i + 1) % 3]); sa, sb = np.sign(d[a]), np.sign(d[b])
            for s in (1, -1):
                if sa == 0 or sa == s: poly[s].append(a)
            if sa * sb < 0: m = at(a, b); poly[1].append(m); poly[-1].append(m)
        for q in poly.values(): out += [(q[0], q[i], q[i + 1]) for i in range(1, len(q) - 1)]
    return (np.vstack([P, new]), np.vstack([I[~hit], out])) if out else (P, I)
def components(n, I):
    l = np.arange(n)
    while True:
        m = l[I].min(1); k = l.copy()
        for c in range(3): np.minimum.at(k, I[:, c], m)
        k = k[k]
        if (k == l).all(): return l
        l = k
P, I = weld(P, I)
if kind == 'home':  # 거실 앞쪽에 떠 있는 발 조각(본체와 안 붙은 조각)은 캐릭터 자리를 막아서 뺌. 뒤쪽 것은 남김
    l = components(len(P), I); main = np.bincount(l).argmax(); zmin = np.full(len(P), 9.); np.minimum.at(zmin, l, P[:, 2])
    I = I[(l[I[:, 0]] == main) | (zmin[l[I[:, 0]]] < 0)]
x, y, z = P.T
C = np.zeros((len(P), 3))
def paint(w, h): C[:] = C + (rgb(h) - C) * np.clip(np.asarray(w, float), 0, 1)[:, None]

if kind == 'moon':
    P /= np.linalg.norm(P, axis=1).mean(); D = P / np.linalg.norm(P, axis=1)[:, None]
    rng = np.random.default_rng(7)
    def noise(f, k=14):  # 방향이 제각각인 사인파 합
        out = np.zeros(len(P))
        for _ in range(k):
            d = rng.normal(size=3); d /= np.linalg.norm(d); out += np.sin(D @ d * f * rng.uniform(.6, 1.5) + rng.uniform(0, 7))
        return out / np.sqrt(k / 2)
    paint(np.ones(len(P)), 0xe9e6dc)
    paint(np.clip((noise(3.2) + .35 * noise(11) - .15) * 1.3, 0, 1) * .62, 0x8d8f96)  # 바다(어두운 평원)
    C *= (1 + .035 * noise(26))[:, None]
    for _ in range(90):  # 크레이터: 어두운 바닥 + 밝은 테
        d = rng.normal(size=3); d /= np.linalg.norm(d); r = .035 + .13 * rng.random() ** 3; a = np.arccos(np.clip(D @ d, -1, 1)) / r
        C *= (1 - .16 * np.clip((.85 - a) * 5, 0, 1) + .13 * np.exp(-((a - 1) / .16) ** 2))[:, None]
elif kind == 'hero':
    r = np.linalg.norm(P - [0, .28, 0], axis=1); head = y > -.36
    paint(np.ones(len(P)), 0x5f86b8)                       # 옷
    paint(head, 0xf6dcc0)                                  # 얼굴
    side = np.abs(x); foot = (y < -.52) & (z > .30) & (side > .27)
    paint(foot, 0xf2ece2); paint((1.05 - np.hypot((side - .43) / .10, (y + .73) / .12)) * 6 * foot * (z > .3), 0xf0a9a0)  # 발, 발바닥
    paint((y < -.47) & (y > -.86) & (z > .33) & (side < .265) & ~foot, 0xf6dcc0)  # 손
    paint((.12 - np.hypot(side - .47, (y + .02) * 1.25)) / .05 * (z > .2) * head * .7, 0xf29a8e)  # 볼
    paint((z < -.35) & (y < -.64) & (side < .12), 0xf2ece2)  # 꼬리
    paint((np.linalg.norm(np.c_[side - .315, y - .125, z - .66], axis=1) < .1) & ((r > .705) | (np.hypot(side - .315, y - .125) < .06)), 0x17120f)  # 눈
P[:, 1] -= P[:, 1].min() if kind != 'moon' else 0; C = np.clip(C, 0, 1)
if kind == 'home':  # 단순화하기 전에 면마다 재질을 정하고 재질 경계에서 정점을 나눔 (색이 번지지 않고 경계선도 지켜짐)
    wall = lambda T: (T[:, :, 0].min(1) > .27) & (T[:, :, 0].max(1) < .285)  # 액자가 걸린 오른쪽 벽
    P[:, 1] -= .4935
    for ax, v in ((0, -.3028), (0, .2783), (1, -.255), (1, -.41)): P, I = cut(P, I, ax, v)
    for ax, v in ((1, -.12), (1, .10), (2, -.215), (2, .125)): P, I = cut(P, I, ax, v, wall)
    P[(P[:, 2] > .18) & (P[:, 2] < .41) & (P[:, 0] > -.2) & (P[:, 0] < .2) & (P[:, 1] > -.2685) & (P[:, 1] < -.2), 1] = -.2685  # 뺀 발의 밑동을 눌러 없앰
    P[:, 1] += .4935
    V = P[I]; n = np.cross(V[:, 1] - V[:, 0], V[:, 2] - V[:, 0]); n /= np.linalg.norm(n, axis=1)[:, None] + 1e-12
    c = V.mean(1); x, z = c[:, 0], c[:, 2]; y = c[:, 1] - .4935; lo = V[:, :, 0].min(1); hi = V[:, :, 0].max(1); ax = np.abs(n)
    pal = [0xd9d2c4, 0x4a4540, 0x5b5650, 0xf0e2c8, 0x9a6638, 0xa87443, 0xc96f4a, 0xe0b25c, 0x35506b]; k = np.zeros(len(I), int)
    k[(y > .33) & (n[:, 1] > .5)] = 1; k[V[:, :, 1].max(1) < .4935 - .4099] = 2                   # 지붕, 기단
    room = (lo > -.3029) & ((hi < .2784) | (wall(V) & (ax[:, 0] > .8))) & (y > -.4101) & (y < .345); k[room] = 3  # 거실 벽·천장
    k[room & ((hi < -.215) | ((z < -.15) & (np.abs(x) < .2) & (y < .31))) & (y > -.255)] = 4       # 나무 발
    k[room & (y < -.255)] = 5                                                             # 마루
    k[room & (np.abs(z) < .17) & (y > -.255) & (y < -.02) & (np.abs(x + .01) < .17)] = 6
    k[(k == 6) & (np.abs(x + .01) < .08)] = 7                                             # 쿠션
    k[room & (lo > .27) & (z > -.215) & (z < .125) & (y > -.12) & (y < .10)] = 8           # 벽 액자
    f = np.unique(I[(k == 5) & (n[:, 1] > .8) & (np.abs(y + .2685) < .012)]); P[f, 1] = .4935 - .2685  # 울퉁불퉁한 마루를 폄
    _, first, w = np.unique(I.ravel() * 16 + np.repeat(k, 3), return_index=True, return_inverse=True)
    P = P[I.ravel()[first]]; C = np.array([rgb(h) for h in pal])[np.repeat(k, 3)[first]]; I = w.reshape(-1, 3)
with tempfile.TemporaryDirectory() as d:
    P.astype(np.float32).tofile(d + '/p'); I.astype(np.uint32).tofile(d + '/i'); C.astype(np.float32).tofile(d + '/c')
    js = """const {MeshoptSimplifier:M}=require('meshoptimizer'),f=require('fs'),d=process.argv[1],r=(n,C)=>{const b=f.readFileSync(d+n);return new C(b.buffer.slice(b.byteOffset,b.byteOffset+b.length))};
M.ready.then(()=>{const [t,e]=M.simplifyWithAttributes(r('/i',Uint32Array),r('/p',Float32Array),3,r('/c',Float32Array),3,[.12,.12,.12],null,+process.argv[2]*3,1,[]);f.writeFileSync(d+'/o',Buffer.from(t.buffer,t.byteOffset,t.byteLength));console.log('err',e)})"""
    subprocess.run(['node', '-e', js, d, str(target)], check=True); T = np.fromfile(d + '/o', np.uint32)
u, T = np.unique(T, return_inverse=True)
save(dst, P[u], T.reshape(-1, 3), C[u] ** 2.2); print(dst, len(u), 'verts', len(T) // 3, 'tris', os.path.getsize(dst) // 1024, 'KB')
