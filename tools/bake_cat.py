"""고양이 GLB(형상만) → 치즈 고양이 색을 칠하고 색 경계를 지키며 단순화
usage: NODE_PATH=<meshoptimizer 설치 위치> python3 tools/bake_cat.py 원본.glb models/cat.glb [삼각형 수]"""
import sys, os, subprocess, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from glbio import load, save
src, dst = sys.argv[1:3]; target = int(sys.argv[3]) if len(sys.argv) > 3 else 12000
P, I = load(src); P = P.astype(np.float64); x, y, z = P.T
rgb = lambda h: np.array([(h >> 16) / 255, (h >> 8 & 255) / 255, (h & 255) / 255])
n = lambda *k: sum(np.sin(x * a + y * b + z * c + d) for a, b, c, d in k) / len(k)
C = np.tile(rgb(0xd98a45), (len(P), 1)) * (1 + .06 * n((23, 9, 17, 0), (11, 31, 5, 2)))[:, None]
body = z < .35; phase = np.where(body, z * 26 + y * 5, y * 30 + np.abs(x - .3) * 14) + 1.2 * n((7, 5, 3, 1), (3, 9, 6, 4))  # 줄무늬
s = np.clip((np.sin(phase) - .35) * 3, 0, 1) * np.where(body, np.clip((y + .55) / .4, 0, 1), np.clip((y - .52) / .08, 0, 1)); C += (rgb(0x9c521d) - C) * (s * .8)[:, None]
def paint(w, h): C[:] = C + (rgb(h) - C) * np.clip(w, 0, 1)[:, None]
paint((.1 - np.hypot(x - .305, (y - .36) * 1.1)) / .03 * (z > .6), 0xf6efe4)  # 주둥이
paint((z - .52) / .12 * (y < .28) * np.clip((y + .5) / .2, 0, 1), 0xf4ece0)  # 가슴
paint((-.66 - y) / .05, 0xf4ece0)  # 발
front = z > .6
paint((.021 - np.hypot(x - .305, (y - .408) * 1.3)) / .008 * front, 0xd97f7f)  # 코
for ex, ey in ((.188, .492), (.41, .502)):
    d = np.hypot(x - ex, (y - ey) * 1.15); paint((.050 - d) / .006 * front, 0x2a1a10); paint((.043 - d) / .006 * front, 0x9fd84a); paint((1 - np.hypot((x - ex) / .015, (y - ey) / .034)) * 3 * front, 0x0a0a08)
P[:, 1] -= y.min(); C = np.clip(C, 0, 1)
with tempfile.TemporaryDirectory() as d:
    P.astype(np.float32).tofile(d + '/p'); I.astype(np.uint32).tofile(d + '/i'); C.astype(np.float32).tofile(d + '/c')
    js = """const {MeshoptSimplifier:M}=require('meshoptimizer'),f=require('fs'),d=process.argv[1],r=(n,C)=>{const b=f.readFileSync(d+n);return new C(b.buffer.slice(b.byteOffset,b.byteOffset+b.length))};
M.ready.then(()=>{const [t,e]=M.simplifyWithAttributes(r('/i',Uint32Array),r('/p',Float32Array),3,r('/c',Float32Array),3,[.12,.12,.12],null,+process.argv[2]*3,1,[]);f.writeFileSync(d+'/o',Buffer.from(t.buffer,t.byteOffset,t.byteLength));console.log('err',e)})"""
    subprocess.run(['node', '-e', js, d, str(target)], check=True); T = np.fromfile(d + '/o', np.uint32)
u, T = np.unique(T, return_inverse=True)
save(dst, P[u], T.reshape(-1, 3), C[u] ** 2.2); print(dst, len(u), 'verts', len(T) // 3, 'tris', os.path.getsize(dst) // 1024, 'KB')
