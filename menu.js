// 메뉴 화면, 설정 UI, 컨트롤러/키보드 메뉴 탐색
import { settings, saveSettings, resetSection, DIFFICULTY, QUALITY, ACTIONS, PAD_NAMES, keyName } from './settings.js';
import { captureNext, cancelCapture, isCapturing, padMenuEdges, getPad, layoutTouch } from './input.js';

const $ = id => document.getElementById(id);
const SCREENS = ['gate', 'menu', 'setup', 'settings', 'pause', 'over'];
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
    { note: 'Esc는 항상 일시정지 (마우스 잠금 해제) · 숫자 1 = 총, 2 = 카타나 · 마우스 휠로도 무기 교체' },
  ] },
  { id: 'pad', label: 'Xbox 컨트롤러', reset: ['pad', 'padSens', 'padInvertY', 'padDeadzone', 'padSwap', 'padVibration', 'padAimAssist', 'padAimMode'], rows: () => [
    { diagram: [['왼쪽 스틱', settings.padSwap ? '시점' : '이동'], ['오른쪽 스틱', settings.padSwap ? '이동' : '시점'],
      ['LS 클릭', '기본 달리기 (토글)'], ['Y', '기본 무기 교체'], ['Menu', '기본 일시정지']] },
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
  { id: 'touch', label: '휴대폰 조작', reset: ['touchSens', 'touchSize', 'touchOpacity', 'touchLeft', 'touchAimAssist', 'touchSprintMode'], rows: () => [
    { diagram: [['화면 왼쪽 드래그', settings.touchLeft ? '시점' : '이동 스틱'], ['화면 오른쪽 드래그', settings.touchLeft ? '이동 스틱' : '시점'],
      ['발사 버튼', '누른 채 드래그하면 조준도 됨'], ['조준 · 달리기', '한 번 누르면 켜짐/꺼짐'], ['무기 버튼', '총 ↔ 카타나']] },
    { range: 'touchSens', label: '시점 감도', min: 0.3, max: 3, step: 0.05 },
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
let tabIdx = 0;
export function openSettings(tabId) {
  const touchy = matchMedia('(pointer: coarse)').matches;
  tabIdx = Math.max(0, TABS.findIndex(t => t.id === (tabId || (getPad() ? 'pad' : touchy ? 'touch' : 'pc'))));
  show('settings');
}
let rows = [];
function renderTab() {
  $('tabs').innerHTML = TABS.map((t, i) => `<button class="tab ${i === tabIdx ? 'sel' : ''}" data-tab="${i}">${t.label}</button>`).join('');
  rows = TABS[tabIdx].rows();
  $('tabbody').innerHTML = rows.map((r, i) => {
    if (r.sect) return `<div class="sect">${r.sect}</div>`;
    if (r.note) return `<div class="foot">${r.note}</div>`;
    if (r.diagram) return `<div class="diagram">${r.diagram.map(([a, b]) => `<div><b>${a}</b> · ${b}</div>`).join('')}</div>`;
    if (r.bind) {
      const v = settings[r.bind][r.action];
      const name = r.bind === 'kb' ? keyName(v) : (PAD_NAMES[v] ?? `버튼 ${v}`);
      return `<div class="row nav" data-row="${i}"><span class="lab">${ACTIONS[r.action]}</span><span class="ctl"><span class="key" id="bind-${i}">${name}</span></span></div>`;
    }
    if (r.range) {
      const v = settings[r.range];
      return `<div class="row nav" data-row="${i}"><span class="lab">${r.label}</span><span class="ctl">
        <input type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${v}" data-range="${i}" tabindex="-1"><span class="val" id="val-${i}">${fmt(r, v)}</span></span></div>`;
    }
    const label = (r.opts.find(o => o[0] === settings[r.choice]) || r.opts[0])[1];
    return `<div class="row nav" data-row="${i}"><span class="lab">${r.label}${r.sub ? `<small>${r.sub}</small>` : ''}</span>
      <span class="ctl"><span class="arrow">‹</span><span class="val">${label}</span><span class="arrow">›</span></span></div>`;
  }).join('');
  updateFocus();
}
const fmt = (r, v) => r.range === 'fov' ? `${v}°` : r.range === 'volume' || r.range === 'music' || r.range === 'touchOpacity' ? `${Math.round(v * 100)}%` : (+v).toFixed(2);

function changeRow(i, dir) {
  const r = rows[i]; if (!r) return;
  if (r.range) {
    const v = Math.min(r.max, Math.max(r.min, +(settings[r.range] + dir * r.step * (r.range === 'fov' ? 1 : 2)).toFixed(3)));
    settings[r.range] = v; commit(r.range);
    const inp = document.querySelector(`[data-range="${i}"]`); if (inp) inp.value = v;
    const val = $('val-' + i); if (val) val.textContent = fmt(r, v);
    return;
  }
  if (r.choice) {
    const n = r.opts.length, cur = r.opts.findIndex(o => o[0] === settings[r.choice]);
    settings[r.choice] = r.opts[((cur < 0 ? 0 : cur) + dir + n) % n][0]; commit(r.choice);
    const f = focusIdx; renderTab(); focusIdx = f; updateFocus();
  }
}
function activateRow(i) {
  const r = rows[i]; if (!r) return;
  if (r.choice) return changeRow(i, 1);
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
function commit(key) { saveSettings(); onChange(key); if (key.startsWith('touch')) layoutTouch(); }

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
  const r = rows[+i]; settings[r.range] = +e.target.value; commit(r.range);
  $('val-' + i).textContent = fmt(r, settings[r.range]);
});
$('st-reset').onclick = () => { resetSection(TABS[tabIdx].reset); TABS[tabIdx].reset.forEach(k => onChange(k)); layoutTouch(); renderTab(); };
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
    if (lb && !menuPadTick.lb) { tabIdx = (tabIdx + TABS.length - 1) % TABS.length; focusIdx = 0; renderTab(); }
    if (rb && !menuPadTick.rb) { tabIdx = (tabIdx + 1) % TABS.length; focusIdx = 0; renderTab(); }
    menuPadTick.lb = lb; menuPadTick.rb = rb;
  }
  return e;
}
export function setUsingNav(v) { usingNav = v; updateFocus(); }
