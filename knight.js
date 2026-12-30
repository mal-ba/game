// 동료 기사: 모델·걷기/달리기 혼합·무기 쥔 팔 자세. (어디로 가고 누구를 때릴지는 main.js 의 updateAlly)
// 좌표: group 은 정면 +Z, 오른손이 -X. 팔은 애니메이션 위에 방향을 직접 덮어써서 무기를 겨눔
import * as THREE from 'three';

const SCALE = 1.2, SWING = 0.5;
const v = (x, y, z) => new THREE.Vector3(x, y, z).normalize();
const POSE = {
  gun: { ru: v(-0.3, -0.8, 0.35), rf: v(0.25, 0.25, 0.9), lu: v(-0.15, -0.55, 0.7), lf: v(-0.75, 0.2, 0.75) },
  sword: { ru: v(-0.35, -0.85, 0.25), rf: v(-0.1, 0.05, 0.95) },
  swingA: { ru: v(-0.6, 0.55, 0.15), rf: v(-0.1, 0.9, -0.1) }, // 치켜듦
  swingB: { ru: v(0.25, -0.45, 0.85), rf: v(0.45, -0.35, 0.8) }, // 내려벰
};
export function createKnight(gltf, weapons) {
  const group = new THREE.Group(), inner = gltf.scene, bones = {};
  inner.scale.setScalar(SCALE); inner.position.set(-0.1 * SCALE, 0, -0.17 * SCALE); group.add(inner);
  inner.traverse(o => {
    if (o.isBone) bones[o.name.replace('mixamorig', '')] = o;
    if (o.isMesh) { o.frustumCulled = false; o.geometry.computeVertexNormals(); o.material = new THREE.MeshStandardMaterial({ vertexColors: true, color: new THREE.Color(2.6, 2.5, 2.5), roughness: 0.6, metalness: 0.15, side: THREE.DoubleSide }); }
  });
  // 두건 속 빛나는 눈
  group.updateMatrixWorld(true);
  const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d'), gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, '#fff'); gr.addColorStop(0.3, 'rgba(190,120,255,.9)'); gr.addColorStop(1, 'rgba(90,0,160,0)'); x.fillStyle = gr; x.fillRect(0, 0, 32, 32);
  const eyeMat = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), blending: THREE.AdditiveBlending, depthWrite: false });
  for (const s of [-1, 1]) { const e = new THREE.Sprite(eyeMat); e.scale.setScalar(0.07); e.position.set(s * 0.032 * SCALE, 1.475 * SCALE, 0.115 * SCALE); group.add(e); e.updateMatrixWorld(true); bones.Head.attach(e); }

  const mixer = new THREE.AnimationMixer(inner), act = {};
  for (const n of ['Walking', 'Running']) { act[n] = mixer.clipAction(gltf.animations.find(a => a.name === n)); act[n].play(); act[n].setEffectiveWeight(0); }

  // 무기: 손 위치를 따라다니는 holder. 총은 +Z, 칼은 세운 상태가 기본
  const holder = new THREE.Group(), models = {}, muzzle = new THREE.Object3D(); group.add(holder); holder.add(muzzle);
  const add = (k, src, fn) => { const m = new THREE.Mesh(src.geometry, src.material.clone()); m.material.fog = true; fn(m); m.visible = false; holder.add(m); models[k] = m; };
  add('gun', weapons.gun, m => { m.rotation.y = Math.PI / 2; m.scale.setScalar(0.48); m.position.set(0, 0.07, 0.12); });
  add('shotgun', weapons.shotgun, m => { m.rotation.y = Math.PI / 2; m.scale.setScalar(0.95); m.position.set(0, -0.08, 0.06); });
  add('katana', weapons.katana, m => { m.rotation.z = -Math.PI / 2; m.scale.setScalar(0.8); m.position.y = 0.65 * 0.8; });
  const MUZZLE = { gun: [0, 0.12, 0.6], shotgun: [0, 0.13, 0.55] };

  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), q = new THREE.Quaternion(), w = new THREE.Quaternion(), gq = new THREE.Quaternion();
  function aim(bone, child, dir) { // bone → child 방향을 dir(group 좌표)로
    bone.getWorldPosition(a); child.getWorldPosition(b); b.sub(a).normalize();
    q.setFromUnitVectors(b, d.copy(dir).applyQuaternion(gq)); bone.getWorldQuaternion(w); q.multiply(w);
    bone.parent.getWorldQuaternion(w); bone.quaternion.copy(w.invert().multiply(q)); bone.updateMatrixWorld(true);
  }
  const ru = new THREE.Vector3(), rf = new THREE.Vector3(), X = new THREE.Vector3(1, 0, 0);
  let weapon = null, swing = -1, kick = 0, wW = 0, wR = 0, t = 0;
  return {
    group,
    setWeapon(k) { weapon = k; swing = -1; for (const n in models) models[n].visible = n === k; if (MUZZLE[k]) muzzle.position.set(...MUZZLE[k]); },
    fire() { kick = 1; },
    swing() { swing = 0; },
    muzzle: (out) => muzzle.getWorldPosition(out),
    // speed: 실제 이동 속도(m/s), pitch: 겨누는 위아래 각도. 칼이 닿는 순간이면 true
    update(dt, speed, pitch = 0) {
      const run = Math.min(1, Math.max(0, (speed - 2.5) / 3)), go = Math.min(1, speed / 0.8), k = Math.min(1, dt * 8);
      wW += (go * (1 - run) - wW) * k; wR += (go * run - wR) * k;
      act.Walking.setEffectiveWeight(wW); act.Running.setEffectiveWeight(wR);
      act.Walking.setEffectiveTimeScale(Math.max(0.6, speed / 1.9)); act.Running.setEffectiveTimeScale(Math.max(0.7, speed / 7));
      mixer.update(dt); t += dt; kick = Math.max(0, kick - dt * 8);
      group.updateMatrixWorld(true); group.getWorldQuaternion(gq);
      if (!weapon) return false;
      let hit = false, tilt = 0.55, roll = 0;
      if (weapon === 'katana') {
        ru.copy(POSE.sword.ru); rf.copy(POSE.sword.rf); rf.y += Math.sin(t * 1.6) * 0.03;
        if (swing >= 0) {
          const p0 = swing; swing += dt / SWING; hit = p0 < 0.5 && swing >= 0.5;
          const up = Math.min(1, swing / 0.35), dn = Math.min(1, Math.max(0, (swing - 0.35) / 0.25)), back = Math.min(1, Math.max(0, (swing - 0.7) / 0.3));
          ru.lerp(POSE.swingA.ru, up).lerp(POSE.swingB.ru, dn).lerp(POSE.sword.ru, back); rf.lerp(POSE.swingA.rf, up).lerp(POSE.swingB.rf, dn).lerp(POSE.sword.rf, back);
          tilt = 0.55 + (-0.9 - 0.55) * up; tilt += (2.0 - tilt) * dn; tilt += (0.55 - tilt) * back; roll = 0.7 * dn * (1 - back);
          if (swing >= 1) swing = -1;
        }
      } else { ru.copy(POSE.gun.ru); rf.copy(POSE.gun.rf).applyAxisAngle(X, -pitch); rf.z -= kick * 0.15; }
      aim(bones.RightArm, bones.RightForeArm, ru.normalize()); aim(bones.RightForeArm, bones.RightHand, rf.normalize());
      if (weapon !== 'katana') { aim(bones.LeftArm, bones.LeftForeArm, POSE.gun.lu); aim(bones.LeftForeArm, bones.LeftHand, POSE.gun.lf); }
      bones.RightHand.getWorldPosition(a); bones.RightForeArm.getWorldPosition(b); a.addScaledVector(b.subVectors(a, b).normalize(), 0.09); // 손목 → 주먹 가운데
      holder.position.copy(group.worldToLocal(a));
      if (weapon === 'katana') holder.rotation.set(tilt, 0, roll); else holder.rotation.set(-pitch - kick * 0.12, 0, 0);
      holder.updateMatrixWorld(true);
      return hit;
    },
  };
}
