// 메뉴 화면, 설정 UI, 컨트롤러/키보드 메뉴 탐색
import { settings, saveSettings, resetSection, DEFAULTS, DIFFICULTY, QUALITY, ACTIONS, PAD_NAMES, keyName } from './settings.js';
import { captureNext, cancelCapture, isCapturing, padMenuEdges, getPad, layoutTouch, stickOnLeft, mirrorTouch, startTouchEdit, resetTouchEdit, saveTouchEdit, endTouchEdit, touchRects } from './input.js';

const $ = id => document.getElementById(id);
const SCREENS = ['gate', 'menu', 'setup', 'settings', 'pause', 'over', 'tedit'];
const stack = [];
let onChange = () => {};
export function setOnChange(fn) { onChange = fn; }

export function current() { return stack[stack.length - 1] || null; }
export function show(name, { replace = false } = {}) {
  if (replace) stack.length = 0;
  if (name) stack.push(name);
  render();
}
export function back() {
  if (isCapturing()) { cancelCapture(); renderTab(); return; }
  const cur = stack.pop();
  backHooks[cur]?.();
  render();
}
export function hideAll() { stack.length = 0; render(); }
const backHooks = {};
export function onBack(name, fn) { backHooks[name] = fn; }

function render() {
  const cur = current();
  SCREENS.forEach(s => $(s).classList.toggle('hidden', s !== cur));
  if (cur === 'setup') renderSetup();
  if (cur === 'settings') renderTab();
  focusIdx = 0; updateFocus();
}

// ── 게임 시작 전 설정 ──
export function renderSetup() {
  $('diffcards').innerHTML = Object.entries(DIFFICULTY).map(([k, d]) =>
    `<button class="card nav ${settings.difficulty === k ? 'sel' : ''}" data-diff="${k}"><b>${d.label}</b><small>${d.desc}</small></button>`).join('');
  $('qualcards').innerHTML = Object.entries(QUALITY).map(([k, q]) =>
    `<button class="card nav ${settings.quality === k ? 'sel' : ''}" data-qual="${k}"><b>${q.label}</b><small>${q.desc}</small></button>`).join('');
  renderDevices();
}
export function renderDevices() {
  const el = $('devinfo'); if (!el) return;
  const pad = getPad();
  const touchy = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  el.innerHTML = `
    <div class="dev"><b>PC</b> <span class="ok">사용 가능</span><br>키보드 + 마우스</div>
    <div class="dev"><b>휴대폰</b> <span class="${touchy ? 'ok' : 'no'}">${touchy ? '터치 감지됨' : '터치 없음'}</span><br>가상 스틱 + 버튼</div>
    <div class="dev"><b>Xbox 컨트롤러</b> <span class="${pad ? 'ok' : 'no'}">${pad ? '연결됨' : '연결 안 됨'}</span><br>${pad ? escapeHTML(pad.id.slice(0, 40)) : '연결 후 아무 버튼을 누르세요'}</div>`;
}
const escapeHTML = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

document.addEventListener('click', e => {
  const d = e.target.closest('[data-diff]'), q = e.target.closest('[data-qual]');
  if (d) { settings.difficulty = d.dataset.diff; saveSettings(); renderSetupKeepFocus(); }
  if (q) { settings.quality = q.dataset.qual; saveSettings(); onChange('quality'); renderSetupKeepFocus(); }
});
function renderSetupKeepFocus() { const f = focusIdx; renderSetup(); focusIdx = f; updateFocus(); }

// ── 설정 탭 ──
const yn = [[true, '켜짐'], [false, '꺼짐']];
const holdToggle = [['hold', '누르고 있기'], ['toggle', '한 번 누르기(토글)']];
const TABS = [
  { id: 'pc', label: 'PC 조작', reset: ['kb', 'mouseSens', 'mouseInvertY', 'aimMode', 'sprintMode'], rows: () => [
    { sect: '키 설정 (클릭 후 원하는 키/마우스 버튼 입력, Esc 취소)' },
    ...Object.keys(settings.kb).map(a => ({ bind: 'kb', action: a })),
    { sect: '마우스' },
    { range: 'mouseSens', label: '마우스 감도', min: 0.2, max: 3, step: 0.05 },
    { choice: 'mouseInvertY', label: '상하 반전', opts: yn },
    { choice: 'aimMode', label: '조준 방식', opts: holdToggle },
    { choice: 'sprintMode', label: '달리기 방식', opts: holdToggle },
    { note: 'Esc는 항상 일시정지 (마우스 잠금 해제) · 숫자 1 = AK-47, 2 = 카타나, 3 = 샷건 · 마우스 휠로도 무기 교체' },
  ] },
  { id: 'pad', label: 'Xbox 컨트롤러', reset: ['pad', 'padSens', 'padInvertY', 'padDeadzone', 'padSwap', 'padVibration', 'padAimAssist', 'padAimMode'], rows: () => [
    { diagram: [['왼쪽 스틱', settings.padSwap ? '시점' : '이동'], ['오른쪽 스틱', settings.padSwap ? '이동' : '시점'],
      ['LS 클릭', '기본 달리기 (토글)'], ['Y', '기본 무기 교체'], ['B', '기본 슬라이딩'], ['RB', '기본 대화 · 문'], ['Menu', '기본 일시정지']] },
    { sect: '버튼 설정 (선택 후 컨트롤러 버튼 입력, View 버튼 취소)' },
    ...Object.keys(settings.pad).map(a => ({ bind: 'pad', action: a })),
    { sect: '스틱' },
    { range: 'padSens', label: '시점 감도', min: 0.3, max: 3, step: 0.05 },
    { range: 'padDeadzone', label: '데드존', min: 0.05, max: 0.4, step: 0.01 },
    { choice: 'padInvertY', label: '상하 반전', opts: yn },
    { choice: 'padSwap', label: '스틱 좌우 바꾸기', opts: yn },
    { choice: 'padAimMode', label: '조준 방식', opts: holdToggle },
    { choice: 'padAimAssist', label: '조준 보정', sub: '귀신 위에서 시점이 느려짐', opts: yn },
    { choice: 'padVibration', label: '진동', opts: yn },
  ] },
  { id: 'touch', label: '휴대폰 조작', reset: ['touchSens', 'touchSize', 'touchOpacity', 'touchLeft', 'touchAimAssist', 'touchSprintMode', 'touchPos'], rows: () => [
    { diagram: [['화면 왼쪽 드래그', stickOnLeft() ? '이동 스틱' : '시점'], ['화면 오른쪽 드래그', stickOnLeft() ? '시점' : '이동 스틱'],
      ['발사 버튼', '누른 채 드래그하면 조준도 됨'], ['조준 · 달리기', '한 번 누르면 켜짐/꺼짐'], ['무기 버튼', 'AK → 카타나 → 샷건']] },
    { range: 'touchSens', label: '시점 감도', min: 0.3, max: 3, step: 0.05 },
    { run: openTouchEdit, label: '버튼 위치 바꾸기', sub: '버튼과 스틱을 손가락으로 끌어서 옮김', btn: Object.values(settings.touchPos).some(Boolean) ? '편집 (바꿈)' : '편집' },
    { range: 'touchSize', label: '버튼 크기', min: 0.7, max: 1.5, step: 0.05 },
    { range: 'touchOpacity', label: '버튼 투명도', min: 0.15, max: 1, step: 0.05 },
    { choice: 'touchLeft', label: '왼손잡이 배치', sub: '스틱과 버튼 좌우 바꾸기', opts: yn },
    { choice: 'touchSprintMode', label: '달리기', opts: [['button', '버튼으로만'], ['auto', '스틱 밖으로 길게 밀면 자동']] },
    { choice: 'touchAimAssist', label: '조준 보정', opts: yn },
  ] },
  { id: 'gfx', label: '그래픽', reset: ['quality', 'fov', 'showFps'], rows: () => [
    { choice: 'quality', label: '그래픽 품질', sub: QUALITY[settings.quality].desc, opts: Object.entries(QUALITY).map(([k, q]) => [k, q.label]) },
    { range: 'fov', label: '시야각 (FOV)', min: 60, max: 100, step: 1 },
    { choice: 'showFps', label: 'FPS 표시', opts: yn },
  ] },
  { id: 'game', label: '게임 · 사운드', reset: ['difficulty', 'volume', 'music', 'voice'], rows: () => [
    { choice: 'difficulty', label: '난이도', sub: '다음 게임부터 적용', opts: Object.entries(DIFFICULTY).map(([k, d]) => [k, d.label]) },
    { range: 'volume', label: '효과음 · 음성 음량', min: 0, max: 1, step: 0.05 },
    { range: 'music', label: '배경음악 음량', min: 0, max: 1, step: 0.05 },
    { choice: 'voice', label: '자막 음성 읽기', sub: '인트로 자막과 웨이브 안내를 읽어줌', opts: yn },
  ] },
];
// ── 샌드박스 탭 (키 'sb.xxx' = settings.sandbox.xxx) ──
const X = v => `×${(+v).toFixed(2)}`, N = v => `${Math.round(v)}`;
const sb = (k, label, min, max, step, f = X, sub) => ({ range: 'sb.' + k, label, min, max, step, k: 1, f, sub });
const sbc = (k, label, sub) => ({ choice: 'sb.' + k, label, sub, opts: yn });
const SB_TABS = [
  { id: 'sbwave', label: '웨이브', rows: () => [
    { choice: 'sb.diff', label: '난이도', sub: '귀신 체력·속도·공격력(다음 웨이브부터), 탄약, 스태미나 회복 · 일반 게임 난이도와 따로', opts: Object.entries(DIFFICULTY).map(([k, d]) => [k, d.label]) },
    sb('waves', '총 웨이브 수', 1, 60, 1, N),
    sb('startWave', '시작 웨이브', 1, 60, 1, N, '총 웨이브 수보다 크면 마지막 웨이브부터'),
    sb('breakTime', '웨이브 사이 쉬는 시간', 0, 30, 1, v => `${Math.round(v)}초`),
    sb('midEvery', '중간보스 등장 간격', 0, 20, 1, v => +v ? `${Math.round(v)}웨이브마다` : '안 나옴', '마지막 웨이브는 최종보스가 대신 나옴'),
    sbc('finalBoss', '마지막 웨이브 최종보스'),
    sb('bossCount', '보스 웨이브당 보스 수', 1, 10, 1, v => `${Math.round(v)}마리`),
  ] },
  { id: 'sbmob', label: '일반 귀신', rows: () => [
    { note: '× 배율은 웨이브 탭에서 고른 난이도의 웨이브별 값 대비입니다. 새로 나오는 귀신부터 적용됩니다.' },
    sb('count', '마릿수', 0.2, 10, 0.1),
    sb('hp', '체력', 0.1, 30, 0.1),
    sb('dmg', '공격력', 0, 20, 0.1),
    sb('speed', '속도', 0.1, 3, 0.05),
    sb('size', '크기', 0.3, 6, 0.1, X, '클수록 공격 거리도 길어짐'),
    sbc('teleport', '순간이동'),
  ] },
  { id: 'sbboss', label: '보스', rows: () => [
    sbc('shock', '파동 스킬', '점프로 피하는 충격파'),
    { sect: '중간보스 (× = 같은 웨이브 일반 귀신 대비)' },
    sb('midSize', '크기', 0.5, 10, 0.1),
    sb('midHp', '체력', 0.5, 200, 0.5),
    sb('midDmg', '공격력', 0, 30, 0.1),
    sb('midSpeed', '속도', 0.1, 3, 0.02),
    { sect: '최종보스 (크기 × = 중간보스 대비, 나머지 × = 일반 귀신 대비)' },
    sb('finalSize', '크기', 0.5, 6, 0.1),
    sb('finalHp', '체력', 0.5, 500, 0.5),
    sb('finalDmg', '공격력', 0, 50, 0.1),
    sb('finalSpeed', '속도', 0.1, 3, 0.02),
  ] },
  { id: 'sbplayer', label: '캐릭터', rows: () => [
    sbc('god', '무적', '피해를 받지 않음 · PC 단축키 G'),
    sbc('fly', '날기', '점프 키 = 위로, Ctrl·C / 패드 B / 하강 버튼 = 아래로, 보는 방향으로 이동 · PC 단축키 F'),
    sb('flySpeed', '날기 속도', 3, 80, 1, v => `${Math.round(v)} m/s`, '달리기 키를 누르면 2배'),
    sbc('infAmmo', '무한 탄약'),
    sb('ammoMul', '탄약 배수', 0, 10, 0.1, X, '시작 탄약(새 게임부터) · 드롭 · 웨이브 보상 · 선반. ×1보다 크면 예비탄 한도도 같이 늘어남'),
    sbc('infStamina', '무한 스태미나'),
    sb('playerHP', '최대 체력', 10, 5000, 10, N),
    sb('stamina', '최대 스태미나', 20, 1000, 10, N),
    sb('gunDmg', '총 데미지 (한 발)', 1, 2000, 1, N, '가까이서 AK-47 기준 · 샷건은 2.5배 · 머리는 2.5배 · 멀수록 줄어듦'),
    sb('katanaDmg', '카타나 데미지', 1, 5000, 1, N),
    sbc('cleave', '카타나 다중 타격', '켜면 앞쪽 귀신을 모두, 끄면 한 마리만 벰 · 난이도와 상관없음 · 기사 카타나에도 적용'),
    sb('moveSpeed', '이동 속도', 0.3, 5, 0.05),
    sb('jump', '점프 높이', 0.3, 10, 0.1),
    sb('healMul', '구급상자 개수 배수', 0, 5, 0.1, X, '집 안에 나오는 구급상자 수 (×1 = 12개) · 다음 웨이브부터 적용'),
    sb('healAmount', '구급상자 회복량', 0, 1000, 5, N, '집 안 구급상자 하나당'),
  ] },
];
const getV = k => k.startsWith('sb.') ? settings.sandbox[k.slice(3)] : settings[k];
const setV = (k, v) => { if (k.startsWith('sb.')) settings.sandbox[k.slice(3)] = v; else settings[k] = v; };
let tabset = TABS, sbStart = null;
function setMode(set, title, startFn) {
  tabset = set; sbStart = startFn;
  $('st-title').textContent = title;
  $('st-go').classList.toggle('hidden', !startFn);
  $('st-close').textContent = startFn ? '뒤로' : '닫기';
}
let tabIdx = 0;
export function openSettings(tabId) {
  const touchy = matchMedia('(pointer: coarse)').matches;
  setMode(TABS, '설정', null);
  tabIdx = Math.max(0, TABS.findIndex(t => t.id === (tabId || (getPad() ? 'pad' : touchy ? 'touch' : 'pc'))));
  show('settings');
}
// startFn이 있으면 '샌드박스 시작' 버튼 표시 (메인 메뉴에서), 없으면 게임 중 조정
export function openSandbox(startFn) {
  if (tabset !== SB_TABS) tabIdx = startFn ? 0 : 3;
  setMode(SB_TABS, '샌드박스', startFn || null);
  show('settings');
}
let rows = [];
function renderTab() {
  $('tabs').innerHTML = tabset.map((t, i) => `<button class="tab ${i === tabIdx ? 'sel' : ''}" data-tab="${i}">${t.label}</button>`).join('');
  rows = tabset[tabIdx].rows();
  $('tabbody').innerHTML = rows.map((r, i) => {
    if (r.sect) return `<div class="sect">${r.sect}</div>`;
    if (r.note) return `<div class="foot">${r.note}</div>`;
    if (r.diagram) return `<div class="diagram">${r.diagram.map(([a, b]) => `<div><b>${a}</b> · ${b}</div>`).join('')}</div>`;
    if (r.run) return `<div class="row nav" data-row="${i}"><span class="lab">${r.label}<small>${r.sub}</small></span><span class="ctl"><span class="key">${r.btn}</span></span></div>`;
    if (r.bind) {
      const v = settings[r.bind][r.action];
      const name = r.bind === 'kb' ? keyName(v) : (PAD_NAMES[v] ?? `버튼 ${v}`);
      return `<div class="row nav" data-row="${i}"><span class="lab">${ACTIONS[r.action]}</span><span class="ctl"><span class="key" id="bind-${i}">${name}</span></span></div>`;
    }
    if (r.range) {
      const v = getV(r.range);
      return `<div class="row nav" data-row="${i}"><span class="lab">${r.label}${r.sub ? `<small>${r.sub}</small>` : ''}</span><span class="ctl">
        <input type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${v}" data-range="${i}" tabindex="-1"><span class="val" id="val-${i}">${fmt(r, v)}</span></span></div>`;
    }
    const label = (r.opts.find(o => o[0] === getV(r.choice)) || r.opts[0])[1];
    return `<div class="row nav" data-row="${i}"><span class="lab">${r.label}${r.sub ? `<small>${r.sub}</small>` : ''}</span>
      <span class="ctl"><span class="arrow">‹</span><span class="val">${label}</span><span class="arrow">›</span></span></div>`;
  }).join('');
  updateFocus();
}
const fmt = (r, v) => r.f ? r.f(v) : r.range === 'fov' ? `${v}°` : r.range === 'volume' || r.range === 'music' || r.range === 'touchOpacity' ? `${Math.round(v * 100)}%` : (+v).toFixed(2);

function changeRow(i, dir) {
  const r = rows[i]; if (!r) return;
  if (r.range) {
    const v = Math.min(r.max, Math.max(r.min, +(getV(r.range) + dir * r.step * (r.k ?? (r.range === 'fov' ? 1 : 2))).toFixed(3)));
    setV(r.range, v); commit(r.range);
    const inp = document.querySelector(`[data-range="${i}"]`); if (inp) inp.value = v;
    const val = $('val-' + i); if (val) val.textContent = fmt(r, v);
    return;
  }
  if (r.choice) {
    const n = r.opts.length, cur = r.opts.findIndex(o => o[0] === getV(r.choice));
    setV(r.choice, r.opts[((cur < 0 ? 0 : cur) + dir + n) % n][0]); commit(r.choice);
    const f = focusIdx; renderTab(); focusIdx = f; updateFocus();
  }
}
function activateRow(i) {
  const r = rows[i]; if (!r) return;
  if (r.choice) return changeRow(i, 1);
  if (r.run) return r.run();
  if (r.bind) {
    const el = $('bind-' + i); el.textContent = r.bind === 'kb' ? '키를 누르세요…' : '버튼을 누르세요…'; el.classList.add('wait');
    setTimeout(() => captureNext(r.bind, code => {
      if (code !== null && code !== undefined) {
        const map = settings[r.bind];
        const other = Object.keys(map).find(a => a !== r.action && map[a] === code);
        if (other) map[other] = map[r.action]; // 겹치면 서로 맞바꿈
        map[r.action] = code; commit(r.bind);
      }
      const f = focusIdx; renderTab(); focusIdx = f; updateFocus();
    }), 120);
  }
}
function commit(key) { if (key === 'touchLeft') mirrorTouch(); saveSettings(); onChange(key); if (key.startsWith('touch')) layoutTouch(); }

document.addEventListener('click', e => {
  const t = e.target.closest('[data-tab]');
  if (t) { tabIdx = +t.dataset.tab; renderTab(); focusIdx = 0; updateFocus(); return; }
  if (e.target.matches('input[type=range]')) return;
  const row = e.target.closest('[data-row]');
  if (row) {
    const i = +row.dataset.row;
    if (rows[i]?.choice) {
      const arrow = e.target.closest('.arrow');
      changeRow(i, arrow && arrow.textContent === '‹' ? -1 : 1);
    } else activateRow(i);
  }
});
document.addEventListener('input', e => {
  const i = e.target.dataset.range; if (i === undefined) return;
  const r = rows[+i]; setV(r.range, +e.target.value); commit(r.range);
  $('val-' + i).textContent = fmt(r, getV(r.range));
});
$('st-reset').onclick = () => {
  const t = tabset[tabIdx];
  if (tabset === SB_TABS) { // 샌드박스: 이 탭의 항목만 기본값으로
    for (const r of t.rows()) { const k = r.range || r.choice; if (k) { setV(k, DEFAULTS.sandbox[k.slice(3)]); onChange(k); } }
    saveSettings();
  } else { resetSection(t.reset); t.reset.forEach(k => onChange(k)); layoutTouch(); }
  renderTab();
};
// ── 휴대폰 버튼 위치 편집 화면 ──
let hudHidden = true;
function openTouchEdit() {
  hudHidden = $('hud').classList.contains('hidden'); $('hud').classList.remove('hidden'); // 미니맵·체력·무기 칸을 가리지 않는지 보이게
  show('tedit');
  startTouchEdit(bad => { $('te-msg').textContent = bad ? '노란 버튼이 서로 겹쳐 있어요' : '버튼과 스틱을 끌어서 옮기세요'; $('te-msg').classList.toggle('bad', bad); placeEditBar(); });
}
function placeEditBar() { // 안내 상자가 버튼과 가장 덜 겹치는 자리로 비켜남 (가운데 우선)
  const bar = $('te-bar'), rects = touchRects(), w = bar.offsetWidth, h = bar.offsetHeight; let best = null;
  for (const fy of [0.4, 0.2, 0.6, 0, 0.8, 1]) for (const fx of [0.5, 0.35, 0.65, 0.2, 0.8, 0, 1]) {
    const x = 6 + (innerWidth - w - 12) * fx, y = 6 + (innerHeight - h - 12) * fy;
    const area = rects.reduce((s, r) => s + Math.max(0, Math.min(x + w, r.right) - Math.max(x, r.left)) * Math.max(0, Math.min(y + h, r.bottom) - Math.max(y, r.top)), 0);
    if (!best || area < best.area - 1) best = { x, y, area };
  }
  bar.style.left = best.x + 'px'; bar.style.top = best.y + 'px';
}
onBack('tedit', () => { endTouchEdit(); $('hud').classList.toggle('hidden', hudHidden); });
$('te-save').onclick = () => { saveTouchEdit(); saveSettings(); back(); };
$('te-reset').onclick = () => resetTouchEdit();
$('te-cancel').onclick = () => back();
$('st-go').onclick = () => sbStart?.();
$('st-close').onclick = () => back();

// ── 포커스 탐색 (컨트롤러 / 방향키) ──
let focusIdx = 0;
function focusables() {
  const cur = current(); if (!cur) return [];
  return [...$(cur).querySelectorAll('.nav')].filter(el => el.offsetParent !== null);
}
function updateFocus() {
  const list = focusables();
  document.querySelectorAll('.nav.focus').forEach(el => el.classList.remove('focus'));
  if (!list.length || !usingNav) return;
  focusIdx = (focusIdx + list.length) % list.length;
  const el = list[focusIdx]; el.classList.add('focus'); el.scrollIntoView({ block: 'nearest' });
}
let usingNav = false;
function moveFocus(d) {
  const list = focusables(); if (!list.length) return;
  if (!usingNav) { usingNav = true; focusIdx = 0; updateFocus(); return; }
  // 카드 그리드는 좌우로, 나머지는 위아래로
  focusIdx += d; updateFocus();
}
function focusedEl() { return focusables()[focusIdx]; }
function lr(dir) {
  const el = focusedEl(); if (!el) return;
  if (el.dataset.row !== undefined) return changeRow(+el.dataset.row, dir);
  moveFocus(dir); // 카드/버튼은 좌우로 이동
}
function cardsDown(dir) {
  // 세로 이동: 같은 그룹 안의 카드면 다음 그룹으로 점프
  const list = focusables(), el = list[focusIdx];
  if (!usingNav || !el) return moveFocus(dir);
  const grp = el.parentElement;
  if (grp.classList.contains('cards') || grp.classList.contains('actions')) {
    let j = focusIdx;
    while (list[j] && list[j].parentElement === grp) j += dir;
    if (!list[j]) return;
    focusIdx = j;
    if (dir < 0) { const g2 = list[j].parentElement; const sel = [...g2.children].findIndex(c => c.classList.contains('sel')); if (sel >= 0) focusIdx = list.indexOf(g2.children[sel]); }
    else { const g2 = list[j].parentElement; const sel = [...g2.children].findIndex(c => c.classList.contains('sel')); if (sel >= 0) focusIdx = list.indexOf(g2.children[sel]); }
    updateFocus(); return;
  }
  moveFocus(dir);
}
function activate() { const el = focusedEl(); if (!el) return; if (el.dataset.row !== undefined) activateRow(+el.dataset.row); else el.click(); }

addEventListener('keydown', e => {
  if (!current() || isCapturing() || current() === 'gate') return;
  const k = e.code;
  if (k === 'ArrowDown') { cardsDown(1); e.preventDefault(); }
  else if (k === 'ArrowUp') { cardsDown(-1); e.preventDefault(); }
  else if (k === 'ArrowLeft') { usingNav ? lr(-1) : moveFocus(0); e.preventDefault(); }
  else if (k === 'ArrowRight') { usingNav ? lr(1) : moveFocus(0); e.preventDefault(); }
  else if ((k === 'Enter' || k === 'Space') && usingNav) { activate(); e.preventDefault(); }
  else if (k === 'Escape' || k === 'Backspace') { if (current() !== 'menu' && current() !== 'over' && current() !== 'pause') back(); }
});
addEventListener('mousemove', () => { if (usingNav) { usingNav = false; updateFocus(); } });

export function menuPadTick(dt) {
  const e = padMenuEdges(dt);
  const cur = current();
  if (!cur || cur === 'gate' || isCapturing()) return e;
  if (e.down) cardsDown(1); if (e.up) cardsDown(-1);
  if (e.left) usingNav ? lr(-1) : moveFocus(0);
  if (e.right) usingNav ? lr(1) : moveFocus(0);
  if (e.a) { if (!usingNav) moveFocus(0); else activate(); }
  if (e.b && !['menu', 'over'].includes(cur)) back();
  const p = getPad();
  if (cur === 'settings' && p) {
    const lb = p.buttons[4]?.pressed, rb = p.buttons[5]?.pressed;
    if (lb && !menuPadTick.lb) { tabIdx = (tabIdx + tabset.length - 1) % tabset.length; focusIdx = 0; renderTab(); }
    if (rb && !menuPadTick.rb) { tabIdx = (tabIdx + 1) % tabset.length; focusIdx = 0; renderTab(); }
    menuPadTick.lb = lb; menuPadTick.rb = rb;
  }
  return e;
}
export function setUsingNav(v) { usingNav = v; updateFocus(); }
