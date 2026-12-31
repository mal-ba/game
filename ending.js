// 엔딩 장면: 동굴에서 고양이를 찾은 뒤 집(models/home.glb) 거실에 캐릭터(models/hero.glb)와 고양이가 나란히 앉아 있음.
// 카메라가 달이 뜬 집 전경에서 둘에게 다가간 뒤 결과 화면으로 넘어감
const HOME_S = 5.2, FLOOR = 0.2255 * HOME_S, HERO_S = 0.62, CAT_S = 0.42;
const LEN = 15, CLOSE = 11.5; // 장면 길이, 카메라가 다가가는 데 걸리는 시간(초)
const YAW = Math.atan2(0.72, 0.43); // 정면이 달 반대쪽 → 집 뒤로 달이 보임
const LINES = [[1.2, 4.6, '고양이와 함께, 집으로 돌아왔다'], [8.6, 13.2, '이제 다시는 혼자 두지 않을게']];

export function createEnding({ THREE, scene, camera, smooth, subtitle, speak, meow, geo, setHome, onEnd }) {
  let S = null; // 진행 중인 장면
  const fade = document.getElementById('endfade');
  function start() {
    remove();
    const s = Math.sin(YAW), c = Math.cos(YAW);
    const home = { x: 0, z: 0, y: 0, r: 13, clear: (x, z, sc) => { // 집과 카메라가 지나는 길의 나무·바위를 치움
      const front = x * s + z * c, side = Math.abs(x * c - z * s); return Math.hypot(x, z) < 11 + sc * 0.5 || (front > 0 && front < 34 && side < 7 + sc * 0.5);
    } };
    setHome(home);
    const g = new THREE.Group(), G = geo(); g.position.set(home.x, home.y - 0.05, home.z); g.rotation.y = YAW;
    const add = (geometry, scale, x, y, z, ry, flat) => {
      if (!geometry.attributes.normal) geometry.computeVertexNormals();
      const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: flat, side: flat ? THREE.DoubleSide : THREE.FrontSide }));
      m.scale.setScalar(scale); m.position.set(x, y, z); m.rotation.y = ry; g.add(m); return m;
    };
    add(G.home, HOME_S, 0, 0, 0, 0, true);
    const hero = add(G.hero, HERO_S, -0.5, FLOOR, 1.6, 0.22), cat = add(G.cat, CAT_S, 0.5, FLOOR, 1.6, -0.3);
    for (const [x, y, z, i, d] of [[0, 2.7, 0.5, 16, 12], [0.4, 2.1, 3.6, 7, 9]]) { const l = new THREE.PointLight(0xffc68a, i, d, 1.6); l.position.set(x, y + 0.4, z); g.add(l); }
    scene.add(g); S = { g, hero, cat, home, t: 0, line: null, meow: 0, done: false }; place(0);
  }
  function remove() {
    if (!S) return; scene.remove(S.g); S.g.traverse(o => o.material?.dispose()); // 형상은 다음 엔딩에서 다시 씀
    S = null; fade.style.opacity = 0; subtitle(''); setHome(null);
  }
  const pos = new THREE.Vector3(), look = new THREE.Vector3();
  function place(t) {
    const k = smooth(0, CLOSE, t), portrait = camera.aspect < 1, w = smooth(LEN - 2.5, LEN + 1, t); // w: 결과 글이 놓일 자리를 비움
    const near = portrait ? 6.2 : 4.4;
    pos.set(5 * (1 - k) + 0.25 + Math.sin(t * 0.25) * 0.12, 1.9 + (1 - k) * 0.5, 1.6 + near + (26 - near) * (1 - k));
    look.set(0.05 + (portrait ? 0 : 1.35 * w), 1.75 + (1 - k) * 6.8 - (portrait ? 0.9 * w : 0), 1.2);
    camera.position.copy(S.g.localToWorld(pos)); camera.lookAt(S.g.localToWorld(look));
    camera.fov = 60 - 12 * k; camera.updateProjectionMatrix(); // 처음엔 달까지 한 화면에
  }
  function finish() { S.done = true; subtitle(''); onEnd(); }
  return {
    start, remove,
    skippable: () => !!S && !S.done && S.t > 1,
    skip() { S.t = Math.max(S.t, LEN); fade.style.opacity = 0; finish(); },
    update(dt) {
      if (!S) return; S.t += dt; const t = S.t; S.g.updateMatrixWorld(); place(t);
      if (!S.done) fade.style.opacity = 1 - smooth(0, 1.6, t);
      // 숨쉬기, 서로에게 기대듯 살짝 기울임
      S.hero.scale.y = HERO_S * (1 + Math.sin(t * 1.8) * 0.01); S.hero.rotation.z = -0.05 * smooth(7, 9, t) + Math.sin(t * 0.9) * 0.012;
      S.hero.rotation.y = 0.22 + 0.3 * smooth(6.5, 8.5, t); S.cat.scale.y = CAT_S * (1 + Math.sin(t * 2.2) * 0.012); S.cat.rotation.y = -0.3 - 0.35 * smooth(5.5, 7, t);
      if (S.done) return;
      const line = LINES.find(l => t >= l[0] && t < l[1]) || null;
      if (line !== S.line) { S.line = line; subtitle(line ? line[2] : ''); if (line) speak(line[2], { rate: 0.85 }); }
      if (S.meow < 1 && t > 6) { S.meow = 1; meow(); }
      if (t >= LEN) finish();
    },
  };
}
