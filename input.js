// 통합 입력: 키보드/마우스, Xbox 컨트롤러(Gamepad API), 휴대폰 터치
import { settings } from './settings.js';

export const input = {
  moveX: 0, moveY: 0,       // -1..1 (y+ = 앞)
  lookX: 0, lookY: 0,       // 이번 프레임 회전량 (라디안)
  fire: false, aim: false, sprint: false,
  jump: false, slide: false, talk: false, reload: false, pause: false, weapon: false, pick: 0, // 이번 프레임에 눌림 (엣지), pick: 1=AK 2=칼 3=샷건
  jumpHeld: false, descend: false, // 누르고 있는 중 (샌드박스 날기: 위로 / 아래로)
  sbGod: false, sbFly: false,      // 샌드박스 PC 단축키 G / F (엣지)
  device: 'kb',             // 마지막으로 사용한 장치: kb | pad | touch
  aimAssistOn: false,
};

const down = new Set();     // 키보드 코드 + 'Mouse0' 등
let mouseDX = 0, mouseDY = 0, wheelSwap = false;
let capture = null;         // 키 재설정 대기
let canvas;
let aimToggled = false, sprintToggled = false;
const prev = {};

// ── 키보드 / 마우스 ──
function onKey(e, isDown) {
  if (capture && isDown) {
    e.preventDefault();
    const c = capture; capture = null;
    if (c.device === 'kb') c.cb(e.code === 'Escape' ? null : e.code);
    else c.cb(null);
    return;
  }
  if (isDown) { down.add(e.code); input.device = 'kb'; } else down.delete(e.code);
  if (['Space', 'Tab'].includes(e.code) && document.pointerLockElement) e.preventDefault();
}
function onMouse(e, isDown) {
  const code = 'Mouse' + e.button;
  if (capture && isDown && capture.device === 'kb') {
    const c = capture; capture = null; e.preventDefault();
    // 이 클릭이 메뉴 버튼을 다시 누르지 않도록 삼킴
    addEventListener('click', ev => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true });
    c.cb(code); return;
  }
  if (!document.pointerLockElement) { if (!isDown) down.delete(code); return; }
  if (isDown) { down.add(code); input.device = 'kb'; } else down.delete(code);
}

export function captureNext(device, cb) { capture = { device, cb }; }
export function cancelCapture() { capture = null; }
export function isCapturing() { return !!capture; }
export function clearInput() { down.clear(); touch.reset(); aimToggled = sprintToggled = false; }

// ── 게임패드 ──
let padIndex = null;
const padPrev = [];
export function getPad() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  if (padIndex !== null && pads[padIndex]) return pads[padIndex];
  for (const p of pads) if (p && p.connected) { padIndex = p.index; return p; }
  return null;
}
addEventListener('gamepadconnected', e => { padIndex = e.gamepad.index; onPadChange?.(true, e.gamepad.id); });
addEventListener('gamepaddisconnected', e => { if (padIndex === e.gamepad.index) padIndex = null; onPadChange?.(false, e.gamepad.id); });
let onPadChange = null;
export function setPadListener(fn) { onPadChange = fn; }

const btn = (p, i) => !!p && !!p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.4);
function dz(v) {
  const d = settings.padDeadzone; const a = Math.abs(v);
  return a < d ? 0 : Math.sign(v) * (a - d) / (1 - d);
}
export function rumble(strong, weak, ms) {
  if (!settings.padVibration || input.device !== 'pad') return;
  const p = getPad(); const va = p?.vibrationActuator;
  try { va?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }); } catch { /* 미지원 */ }
}

// 메뉴용 게임패드 엣지 (위/아래/좌/우/A/B/Start)
const menuPrev = {};
let repeatT = 0;
export function padMenuEdges(dt) {
  const p = getPad(); const out = {};
  if (!p) return out;
  const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
  const cur = {
    up: btn(p, 12) || ay < -0.6, down: btn(p, 13) || ay > 0.6,
    left: btn(p, 14) || ax < -0.6, right: btn(p, 15) || ax > 0.6,
    a: btn(p, 0), b: btn(p, 1), start: btn(p, 9), any: p.buttons.some(b => b.pressed),
  };
  repeatT -= dt;
  for (const k in cur) {
    const dir = ['up', 'down', 'left', 'right'].includes(k);
    if (cur[k] && !menuPrev[k]) { out[k] = true; if (dir) repeatT = 0.4; }
    else if (cur[k] && dir && repeatT <= 0) { out[k] = true; repeatT = 0.12; }
    menuPrev[k] = cur[k];
  }
  if (out.any) input.device = 'pad';
  // 키 재설정 대기 중이면 버튼 하나 잡기
  let took = false;
  if (capture && capture.device === 'pad') {
    p.buttons.forEach((b, i) => { if (b.pressed && !padPrev[i] && capture) { const c = capture; capture = null; took = true; c.cb(i === 8 ? null : i); } });
  }
  p.buttons.forEach((b, i) => padPrev[i] = b.pressed);
  return took ? {} : out;
}

// ── 터치 ──
const touch = {
  el: null, stick: null, knob: null, moveId: null, lookId: null, sx: 0, sy: 0, mx: 0, my: 0, lx: 0, ly: 0, ldx: 0, ldy: 0,
  buttons: {}, edges: {}, active: false,
  reset() { this.moveId = this.lookId = null; this.mx = this.my = this.over = 0; this.buttons = {}; this.edges = {}; if (this.knob) this.knob.style.transform = ''; },
};
export function touchActive() { return touch.active; }

function setupTouch() {
  const el = document.getElementById('touch'); touch.el = el;
  touch.stick = el.querySelector('.stick'); touch.knob = el.querySelector('.knob');
  const R = () => 55 * settings.touchSize;
  el.addEventListener('touchstart', e => {
    input.device = 'touch';
    for (const t of e.changedTouches) {
      const b = t.target.closest('[data-btn]');
      if (b) {
        const a = b.dataset.btn; touch.buttons[a] = t.identifier; touch.edges[a] = true; b.classList.add('on');
        if (a === 'fire' && touch.lookId === null) { touch.lookId = t.identifier; touch.lx = t.clientX; touch.ly = t.clientY; }
        continue;
      }
      const leftSide = (t.clientX < innerWidth / 2) !== settings.touchLeft;
      if (leftSide && touch.moveId === null) {
        touch.moveId = t.identifier; touch.sx = t.clientX; touch.sy = t.clientY;
        touch.stick.style.left = t.clientX + 'px'; touch.stick.style.top = t.clientY + 'px'; touch.stick.classList.add('on');
      } else if (touch.lookId === null) {
        touch.lookId = t.identifier; touch.lx = t.clientX; touch.ly = t.clientY;
      }
    }
    e.preventDefault();
  }, { passive: false });
  el.addEventListener('touchmove', e => {
    for (const t of e.changedTouches) {
      if (t.identifier === touch.moveId) {
        let dx = t.clientX - touch.sx, dy = t.clientY - touch.sy; const d = Math.hypot(dx, dy), r = R();
        touch.over = -(t.clientY - touch.sy) / r; // 스틱 반지름 대비 앞으로 민 거리 (자르기 전)
        if (d > r) { dx *= r / d; dy *= r / d; }
        touch.mx = dx / r; touch.my = -dy / r; touch.knob.style.transform = `translate(${dx}px,${dy}px)`;
      } else if (t.identifier === touch.lookId) {
        touch.ldx += t.clientX - touch.lx; touch.ldy += t.clientY - touch.ly; touch.lx = t.clientX; touch.ly = t.clientY;
      }
    }
    e.preventDefault();
  }, { passive: false });
  const end = e => {
    for (const t of e.changedTouches) {
      if (t.identifier === touch.moveId) { touch.moveId = null; touch.mx = touch.my = touch.over = 0; touch.knob.style.transform = ''; touch.stick.classList.remove('on'); }
      if (t.identifier === touch.lookId) touch.lookId = null;
      for (const a in touch.buttons) if (touch.buttons[a] === t.identifier) {
        delete touch.buttons[a]; el.querySelector(`[data-btn="${a}"]`)?.classList.remove('on');
      }
    }
  };
  el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
}
export function layoutTouch() {
  const el = touch.el; if (!el) return;
  el.style.setProperty('--ts', settings.touchSize);
  el.style.setProperty('--to', settings.touchOpacity);
  el.classList.toggle('lefty', settings.touchLeft);
}
export function showTouch(on) { touch.active = on; touch.el?.classList.toggle('hidden', !on); if (!on) touch.reset(); }

export function initInput(cv) {
  canvas = cv;
  addEventListener('keydown', e => onKey(e, true));
  addEventListener('keyup', e => onKey(e, false));
  addEventListener('mousedown', e => onMouse(e, true));
  addEventListener('mouseup', e => onMouse(e, false));
  addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('mousemove', e => {
    if (document.pointerLockElement !== canvas) return;
    mouseDX += e.movementX; mouseDY += e.movementY;
    if (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) input.device = 'kb';
  });
  addEventListener('wheel', e => { if (document.pointerLockElement === canvas && Math.abs(e.deltaY) > 20) wheelSwap = true; }, { passive: true });
  addEventListener('blur', () => down.clear());
  setupTouch(); layoutTouch();
}

// ── 매 프레임 ──
export function pollInput(dt, adsAmount) {
  const kb = settings.kb, s = settings;
  const k = c => down.has(c);
  let mx = 0, my = 0, lx = 0, ly = 0, fire = false, aimHeld = false, sprintHeld = false, jump = false, slide = false, talk = false, reload = false, pause = false, weapon = false;
  let descend = k('ControlLeft') || k('KeyC');

  // 키보드/마우스
  if (k(kb.forward)) my += 1; if (k(kb.back)) my -= 1;
  if (k(kb.right)) mx += 1; if (k(kb.left)) mx -= 1;
  const ms = 0.0022 * s.mouseSens * (adsAmount > 0.5 ? 0.6 : 1);
  lx -= mouseDX * ms; ly -= mouseDY * ms * (s.mouseInvertY ? -1 : 1);
  mouseDX = mouseDY = 0;
  fire ||= k(kb.fire); jump ||= k(kb.jump); slide ||= k(kb.slide); talk ||= k(kb.talk); reload ||= k(kb.reload); pause ||= k(kb.pause); weapon ||= k(kb.weapon);
  const pick1 = k('Digit1'), pick2 = k('Digit2'), pick3 = k('Digit3');
  const kbAim = k(kb.aim), kbSprint = k(kb.sprint);

  // 게임패드
  const p = getPad();
  let padAim = false, padSprint = false;
  if (p) {
    const [a0, a1, a2, a3] = [0, 1, 2, 3].map(i => dz(p.axes[i] || 0));
    const [mvx, mvy, lkx, lky] = s.padSwap ? [a2, a3, a0, a1] : [a0, a1, a2, a3];
    if (Math.abs(mvx) + Math.abs(mvy) + Math.abs(lkx) + Math.abs(lky) > 0.05) input.device = 'pad';
    mx += mvx; my -= mvy;
    const curve = v => Math.sign(v) * v * v;
    let rate = 3.0 * s.padSens * (adsAmount > 0.5 ? 0.5 : 1) * (input.aimAssistOn && s.padAimAssist ? 0.55 : 1);
    lx -= curve(lkx) * rate * dt; ly -= curve(lky) * rate * dt * 0.8 * (s.padInvertY ? -1 : 1);
    const P = s.pad;
    if (btn(p, P.fire)) { fire = true; input.device = 'pad'; }
    padAim = btn(p, P.aim); padSprint = btn(p, P.sprint);
    descend ||= btn(p, 1); // B
    jump ||= btn(p, P.jump); slide ||= btn(p, P.slide); talk ||= btn(p, P.talk); reload ||= btn(p, P.reload); pause ||= btn(p, P.pause); weapon ||= btn(p, P.weapon);
    if (p.buttons.some(b => b.pressed)) input.device = 'pad';
  }

  // 터치
  if (touch.active) {
    mx += touch.mx; my += touch.my;
    const ts = 0.0045 * s.touchSens * (adsAmount > 0.5 ? 0.55 : 1) * (input.aimAssistOn && s.touchAimAssist ? 0.6 : 1);
    lx -= touch.ldx * ts; ly -= touch.ldy * ts; touch.ldx = touch.ldy = 0;
    const B = touch.buttons, E = touch.edges;
    descend ||= 'descend' in B; jump ||= 'jump' in B;
    fire ||= 'fire' in B; jump ||= !!E.jump; slide ||= !!E.slide; talk ||= !!E.talk; reload ||= !!E.reload; pause ||= !!E.pause; weapon ||= !!E.weapon;
    if (E.aim) aimToggled = !aimToggled;     // 터치 조준은 토글
    if (E.sprint) sprintToggled = !sprintToggled;
    touch.edges = {};
    // 자동 달리기(설정에서 켰을 때만): 손가락을 스틱 바깥으로 반지름의 1.6배 넘게 앞으로 끌어야 달림
    // (예전엔 스틱을 끝까지만 밀어도 켜져서, 그냥 걸어도 혼자 달림)
    if (s.touchSprintMode === 'auto' && touch.over > 1.6 && touch.my > 0.8) sprintHeld = true;
  }

  // 조준/달리기 모드 (누르고 있기 / 토글)
  const edge = (name, v) => { const e = v && !prev[name]; prev[name] = v; return e; };
  const kbAimEdge = edge('kbAim', kbAim), padAimEdge = edge('padAim', padAim), kbSprEdge = edge('kbSpr', kbSprint);
  if (s.aimMode === 'toggle') { if (kbAimEdge) aimToggled = !aimToggled; } else aimHeld ||= kbAim;
  if (s.padAimMode === 'toggle') { if (padAimEdge) aimToggled = !aimToggled; } else aimHeld ||= padAim;
  if (s.sprintMode === 'toggle') { if (kbSprEdge) sprintToggled = !sprintToggled; } else sprintHeld ||= kbSprint;
  if (padSprint && edge('padSpr', true)) sprintToggled = !sprintToggled; else if (!padSprint) prev.padSpr = false; // 패드 달리기는 L3 토글
  if (Math.hypot(mx, my) < 0.2) sprintToggled = false; // 멈추면 달리기 해제

  const len = Math.hypot(mx, my); if (len > 1) { mx /= len; my /= len; }
  input.moveX = mx; input.moveY = my; input.lookX = lx; input.lookY = ly;
  input.fire = fire; input.aim = aimHeld || aimToggled; input.sprint = sprintHeld || sprintToggled;
  input.jumpHeld = jump; input.descend = descend;
  input.sbGod = edge('sbGod', k('KeyG')); input.sbFly = edge('sbFly', k('KeyF'));
  input.jump = edge('jump', jump); input.slide = edge('slide', slide); input.talk = edge('talk', talk); input.reload = edge('reload', reload); input.pause = edge('pause', pause);
  input.weapon = edge('weapon', weapon) || wheelSwap; wheelSwap = false;
  input.pick = edge('pick1', pick1) ? 1 : edge('pick2', pick2) ? 2 : edge('pick3', pick3) ? 3 : 0;
}
export function resetToggles() { aimToggled = sprintToggled = false; }
