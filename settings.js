// 설정: 기본값 + localStorage 저장
const KEY = 'momo18.settings.v1';

export const DIFFICULTY = {
  // sta: 스태미나 회복 속도 배율, staDelay: 회복 시작까지 대기(초)
  // cleave: 카타나가 범위 안의 귀신을 모두 벰 (없으면 한 마리만)
  easy:      { label: '쉬움',  cleave: true, hp: 0.7, speed: 0.85, dmg: 0.6, ammo: 1.5, sta: 1.2,  staDelay: 0.6, desc: '귀신 약함, 탄약 넉넉, 스태미나 빨리 참, 카타나 다중 타격' },
  normal:    { label: '보통',  cleave: true, hp: 1.0, speed: 1.0,  dmg: 1.0, ammo: 1.0, sta: 1.0,  staDelay: 0.8, desc: '기본 밸런스, 카타나 다중 타격' },
  hard:      { label: '어려움', hp: 1.3, speed: 1.1,  dmg: 1.4, ammo: 0.8, sta: 0.7,  staDelay: 1.2, desc: '귀신 강화, 탄약 부족, 스태미나 느리게 참' },
  nightmare: { label: '악몽',  hp: 1.6, speed: 1.2,  dmg: 2.0, ammo: 0.6, sta: 0.45, staDelay: 1.8, desc: '한 번 실수하면 끝, 스태미나 아주 느림' },
};

export const QUALITY = {
  low:    { label: '낮음',   pr: 0.6, fog: 0.017,  trees: 0.35, rocks: 0.4, mist: false, lowModel: true,  desc: '휴대폰·저사양 PC' },
  medium: { label: '중간',   pr: 1.0, fog: 0.0125, trees: 0.65, rocks: 0.7, mist: true,  lowModel: true,  desc: '일반 노트북' },
  high:   { label: '높음',   pr: 1.5, fog: 0.0105, trees: 1.0,  rocks: 1.0, mist: true,  lowModel: false, desc: '게이밍 PC' },
  ultra:  { label: '최고',   pr: 2.0, fog: 0.0085, trees: 1.0,  rocks: 1.0, mist: true,  lowModel: false, desc: '시야 거리 최대' },
};

// Xbox 표준 매핑 버튼 번호
export const PAD_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS 클릭', 'RS 클릭', '↑', '↓', '←', '→', 'Xbox'];

export const ACTIONS = {
  forward: '앞으로', back: '뒤로', left: '왼쪽', right: '오른쪽',
  sprint: '달리기', jump: '점프', slide: '슬라이딩', talk: '대화 · 문 여닫기', reload: '재장전', fire: '사격 / 베기', aim: '조준', weapon: '무기 교체 (AK → 카타나 → 샷건)', pause: '일시정지',
};

export const DEFAULTS = {
  difficulty: 'normal',
  quality: 'high',
  fov: 75,
  showFps: false,
  volume: 0.7,
  music: 0.5,
  voice: true, // 자막 음성 읽기
  // PC
  kb: { forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', sprint: 'ShiftLeft', jump: 'Space', slide: 'KeyC', talk: 'KeyE', reload: 'KeyR', fire: 'Mouse0', aim: 'Mouse2', weapon: 'KeyQ', pause: 'KeyP' },
  mouseSens: 1.0, mouseInvertY: false, aimMode: 'hold', sprintMode: 'hold',
  // Xbox
  pad: { fire: 7, aim: 6, jump: 0, slide: 1, talk: 5, reload: 2, sprint: 10, weapon: 3, pause: 9 },
  padSens: 1.0, padInvertY: false, padDeadzone: 0.15, padSwap: false, padVibration: true, padAimAssist: true, padAimMode: 'hold',
  // 휴대폰
  touchSens: 1.0, touchSize: 1.0, touchOpacity: 0.55, touchLeft: false, touchAimAssist: true, touchSprintMode: 'button', // 이전 이름 touchSprint('auto' 기본값)는 버리고 버튼 전용으로 초기화
  // 옮긴 버튼의 가운데 위치 { x, y } (화면 너비·높이 대비 0~1). null = 기본 배치
  touchPos: { stick: null, fire: null, aim: null, jump: null, reload: null, sprint: null, weapon: null, slide: null, descend: null, talk: null, pause: null },
  // 샌드박스 모드 (메인 메뉴 → 샌드박스). 배율(×)은 일반 게임 값 대비
  rev: 3, // 기본값을 바꿨을 때 저장된 옛 기본값을 한 번 옮기기 위한 번호
  sandbox: {
    diff: 'normal', cleave: true,
    waves: 18, startWave: 1, midEvery: 6, finalBoss: true, bossCount: 1, breakTime: 7,
    count: 1, hp: 1, dmg: 1, speed: 1, size: 1, teleport: true,
    midSize: 2, midHp: 8, midDmg: 2.2, midSpeed: 0.95,
    finalSize: 2.5, finalHp: 12, finalDmg: 2.8, finalSpeed: 0.8, shock: true,
    playerHP: 100, stamina: 140, gunDmg: 28, katanaDmg: 50, moveSpeed: 1, jump: 1,
    god: false, fly: false, flySpeed: 15, infAmmo: false, infStamina: false, ammoMul: 1, healMul: 1, healAmount: 35,
  },
};

function merge(base, over) {
  const out = structuredClone(base);
  if (!over || typeof over !== 'object') return out;
  for (const k of Object.keys(base)) {
    if (!(k in over)) continue;
    if (base[k] && typeof base[k] === 'object') out[k] = merge(base[k], over[k]);
    else if (typeof over[k] === typeof base[k]) out[k] = over[k];
  }
  return out;
}

export let freshSettings = true;
export const settings = (() => {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) freshSettings = false;
    const old = JSON.parse(raw), s = merge(DEFAULTS, old);
    if (old && (old.rev || 1) < 2) { // rev 2: 보스 속도 상향. 손대지 않은 옛 기본값만 새 값으로
      if (s.sandbox.midSpeed === 0.72) s.sandbox.midSpeed = DEFAULTS.sandbox.midSpeed;
      if (s.sandbox.finalSpeed === 0.62) s.sandbox.finalSpeed = DEFAULTS.sandbox.finalSpeed;
    }
    if (old && (old.rev || 1) < 3 && s.sandbox.stamina === 100) s.sandbox.stamina = DEFAULTS.sandbox.stamina; // rev 3: 기본 스태미나 상향
    if (old && !old.sandbox?.diff) { s.sandbox.diff = s.difficulty; s.sandbox.cleave = !!DIFFICULTY[s.difficulty]?.cleave; } // 예전 샌드박스는 일반 난이도를 따라갔음
    s.rev = DEFAULTS.rev;
    return s;
  } catch { return structuredClone(DEFAULTS); }
})();

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* 저장 불가 환경 */ }
}

export function resetSection(keys) {
  for (const k of keys) settings[k] = structuredClone(DEFAULTS[k]);
  saveSettings();
}

export function keyName(code) {
  if (!code) return '—';
  if (code === 'Mouse0') return '마우스 왼쪽';
  if (code === 'Mouse1') return '마우스 휠 클릭';
  if (code === 'Mouse2') return '마우스 오른쪽';
  if (/^Mouse\d$/.test(code)) return '마우스 ' + code.slice(5);
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const map = { Space: 'Space', ShiftLeft: '왼쪽 Shift', ShiftRight: '오른쪽 Shift', ControlLeft: '왼쪽 Ctrl', ControlRight: '오른쪽 Ctrl',
    AltLeft: '왼쪽 Alt', AltRight: '오른쪽 Alt', Tab: 'Tab', CapsLock: 'CapsLock', Enter: 'Enter', Backspace: 'Backspace',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
  return map[code] || code;
}
