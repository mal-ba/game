// 배경음악(Web Audio로 실시간 합성) + 자막 음성 읽기(speechSynthesis)
import { settings } from './settings.js';

let AC = null, out = null, wet = null, intensityGain = null, droneGain = null;
let mode = 'menu';      // menu | calm | fight
let intensity = 0;      // 0..1 전투 긴장도
let nextNote = 0, step = 0, nextBeat = 0;

// A 단조 계열, 불안한 b2(Bb)를 섞은 음계
const SCALE = [220.0, 233.08, 261.63, 293.66, 329.63, 349.23, 415.30, 440.0];
const MENU_SEQ = [0, 4, 2, 5, 0, 6, 4, 1, 0, 4, 2, 7, 5, 4, 1, 0];

function impulse(seconds = 3, decay = 2.5) {
  const len = AC.sampleRate * seconds, buf = AC.createBuffer(2, len, AC.sampleRate);
  for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
  return buf;
}

export function initMusic(ctx) {
  if (AC || !ctx) return;
  AC = ctx;
  out = AC.createGain(); out.gain.value = settings.music; out.connect(AC.destination);
  const verb = AC.createConvolver(); verb.buffer = impulse();
  wet = AC.createGain(); wet.gain.value = 0.55; wet.connect(verb).connect(out);

  // 저음 드론: 살짝 어긋난 톱니파 2개 + 천천히 움직이는 로우패스
  droneGain = AC.createGain(); droneGain.gain.value = 0.0;
  const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180; lp.Q.value = 3;
  const lfo = AC.createOscillator(); lfo.frequency.value = 0.05; const lfoG = AC.createGain(); lfoG.gain.value = 90; lfo.connect(lfoG).connect(lp.frequency); lfo.start();
  [55, 55.4, 82.6].forEach((f, i) => { const o = AC.createOscillator(); o.type = i === 2 ? 'triangle' : 'sawtooth'; o.frequency.value = f; o.connect(lp); o.start(); });
  lp.connect(droneGain); droneGain.connect(out); droneGain.connect(wet);

  // 전투용 레이어 (고동 + 긴장 현)
  intensityGain = AC.createGain(); intensityGain.gain.value = 0; intensityGain.connect(out); intensityGain.connect(wet);
  const str = AC.createBiquadFilter(); str.type = 'bandpass'; str.frequency.value = 900; str.Q.value = 1.2;
  [440, 466.16].forEach(f => { const o = AC.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; const v = AC.createOscillator(); v.frequency.value = 5.5; const vg = AC.createGain(); vg.gain.value = 3; v.connect(vg).connect(o.frequency); v.start(); o.connect(str); o.start(); });
  const sg = AC.createGain(); sg.gain.value = 0.05; str.connect(sg).connect(intensityGain);
  nextNote = nextBeat = AC.currentTime + 0.3;
}

export function setMusicVolume(v) { if (out) out.gain.setTargetAtTime(v, AC.currentTime, 0.1); }
export function setMusicMode(m) { mode = m; }

function note(freq, t, dur, vol, type = 'sine') {
  const o = AC.createOscillator(); o.type = type; o.frequency.value = freq;
  const o2 = AC.createOscillator(); o2.type = 'sine'; o2.frequency.value = freq * 2.01; // 오르골 같은 배음
  const g = AC.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const g2 = AC.createGain(); g2.gain.value = 0.3;
  o.connect(g); o2.connect(g2).connect(g); g.connect(out); g.connect(wet);
  o.start(t); o2.start(t); o.stop(t + dur + 0.1); o2.stop(t + dur + 0.1);
}
function thump(t, vol) {
  const o = AC.createOscillator(); o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(35, t + 0.25);
  const g = AC.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
  o.connect(g).connect(intensityGain); o.start(t); o.stop(t + 0.4);
}

export function updateMusic(dt, target) {
  if (!AC || AC.state !== 'running') return;
  intensity += ((mode === 'fight' ? target : 0) - intensity) * Math.min(1, dt * 0.8);
  const now = AC.currentTime;
  droneGain.gain.setTargetAtTime(mode === 'menu' ? 0.05 : 0.07 + intensity * 0.05, now, 0.5);
  intensityGain.gain.setTargetAtTime(intensity * 0.9, now, 0.3);

  // 오르골 멜로디: 메뉴는 또렷하게, 게임 중엔 드문드문
  const interval = mode === 'menu' ? 0.62 : 0.9 - intensity * 0.3;
  while (nextNote < now + 0.25) {
    const i = MENU_SEQ[step % MENU_SEQ.length];
    const play = mode === 'menu' || Math.random() < 0.35 + intensity * 0.3;
    if (play) note(SCALE[i] * (step % 32 >= 16 ? 0.5 : 1), nextNote, 1.6, mode === 'menu' ? 0.09 : 0.05);
    if (mode === 'menu' && step % 8 === 0) note(SCALE[i] / 4, nextNote, 3.5, 0.06, 'triangle');
    step++; nextNote += interval;
  }
  // 전투 고동: 긴장도에 따라 빨라짐
  const bpm = 60 + intensity * 70;
  while (nextBeat < now + 0.25) {
    if (mode === 'fight' && intensity > 0.08) { thump(nextBeat, 0.5 * intensity + 0.1); thump(nextBeat + 0.22, 0.3 * intensity); }
    nextBeat += 60 / bpm;
  }
}

// ── 자막 음성 ──
let koVoice = null;
function pickVoice() {
  const vs = window.speechSynthesis?.getVoices?.() || [];
  koVoice = vs.find(v => /ko/i.test(v.lang) && /female|여|Yuna|Sun|Hami/i.test(v.name)) || vs.find(v => /ko/i.test(v.lang)) || null;
}
if (window.speechSynthesis) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

export function speak(text, { rate = 0.85, pitch = 0.6, interrupt = true } = {}) {
  if (!settings.voice || !window.speechSynthesis) return;
  try {
    if (interrupt) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ko-KR'; if (koVoice) u.voice = koVoice;
    u.rate = rate; u.pitch = pitch; u.volume = Math.min(1, settings.volume * 1.3);
    speechSynthesis.speak(u);
  } catch { /* 음성 미지원 */ }
}
export function stopSpeech() { try { window.speechSynthesis?.cancel(); } catch { /* 없음 */ } }
