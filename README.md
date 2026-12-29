https://game012139.netlify.app/ 
https://game-2xj4.onrender.com
게임 플레이 링크

# MOMO: 산 속의 18 웨이브

Three.js 1인칭 웨이브 슈터. 넓은 산악 지형에서 AK-47로 18 웨이브의 모모 귀신을 처치.

## 실행
ES 모듈 + GLB 로드라 파일 더블클릭으로는 안 됨. 로컬 서버 필요:

```bash
python3 -m http.server 8000
```
브라우저에서 http://localhost:8000 (데스크톱, 키보드+마우스)

## 흐름
클릭/터치/컨트롤러 버튼 → 인트로(건너뛰기 가능) → 메인 메뉴(시작 · 설정) → 게임 설정(난이도 · 그래픽 · 장치 확인) → 게임 시작

## 조작
| | PC (기본값) | Xbox 컨트롤러 (기본값) | 휴대폰 |
|---|---|---|---|
| 이동 | WASD | 왼쪽 스틱 | 화면 왼쪽 드래그(가상 스틱) |
| 시점 | 마우스 | 오른쪽 스틱 | 화면 오른쪽 드래그 / 발사 버튼 누른 채 드래그 |
| 사격 | 마우스 왼쪽 | RT | 발사 |
| 조준 | 마우스 오른쪽 | LT | 조준 (토글) |
| 달리기 | 왼쪽 Shift | LS 클릭 (토글) | 달리기 버튼 (설정에서 "스틱 밖으로 길게 밀면 자동" 선택 가능) |
| 점프 · 재장전 | Space · R | A · X | 점프 · 장전 |
| 무기 교체 (총 ↔ 카타나) | Q · 1/2 · 마우스 휠 | Y | 무기 |
| 일시정지 | Esc / P | Menu | II 버튼 |

설정 → PC 조작 / Xbox 컨트롤러 / 휴대폰 조작 탭에서 키·버튼 재설정, 감도, 상하 반전, 토글/홀드, 데드존, 스틱 교체, 진동, 조준 보정, 버튼 크기·투명도, 왼손 배치를 바꿀 수 있음. 설정은 브라우저(localStorage)에 저장됨.
메뉴는 컨트롤러(↑↓←→, A, B, LB/RB)와 방향키로도 조작 가능.

## 규칙
- 체력 100, 회복 수단 없음. 스태미나 100 (달리기·점프 소모, 0 되면 25까지 회복 전 탈진). 스태미나 0→100 회복: 쉬움 4.6초 · 보통 5.6초 · 어려움 7.9초 · 악몽 12.3초 (+회복 시작 대기 0.6/0.8/1.2/1.8초)
- 탄창 30발, 예비탄 시작 150 / 최대 300 (가득 차면 탄창을 줍지 않고 바닥에 남김). 탄약은 귀신이 떨어뜨리는 반투명 탄창(`models/magazine.glb`)과 웨이브 클리어 보상으로만 보충
- 웨이브 n: 귀신 `5+2n`마리, 체력 `50+22(n-1)`, 속도 `3.4+0.34(n-1)` (18웨이브: 424 HP, 9.2 m/s — 플레이어 전력질주 9.5). 30~55m에서 등장, 멀면 최대 1.9배로 몰려오고 40m 밖이면 순간이동
- 보스: 할로우 매트론(`models/matron_hi|lo.glb`). 6·12 웨이브 중간보스는 일반 귀신의 2배 크기(체력 8배, 공격력 2.2배), 18 웨이브 최종보스는 중간보스의 2.5배 크기(일반의 5배, 키 약 10m, 체력 12배, 공격력 2.8배). 보스는 순간이동 안 함, 가슴의 눈이 빛남. 수치는 `CFG.bossMid` / `CFG.bossFinal`
- 7웨이브부터 귀신이 순간이동
- 머리 2.5배 데미지
- 카타나(`models/katana.glb`): 근접 베기 50 데미지, 단일 타격(조준 방향에 가장 가까운 한 마리), 사거리 약 3.6m (귀신 공격 거리 약 1.8m의 두 배), 맞은 귀신은 뒤로 밀려남. 한 번에 스태미나 10 (부족하면 느리게 벰), 탄약 소모 없음
- 모모 모델의 들어 올린 팔은 로드 시 코드로 잘라냄 (`main.js`의 `removeArm`)
- 귀신은 한 대 때리면 0.8초 멈칫하며 살짝 물러났다가 다시 덮침
- 배경음악은 Web Audio로 실시간 합성 (메뉴: 오르골, 전투: 드론 + 귀신이 가까울수록 빨라지는 고동). 인트로 자막·웨이브 안내는 브라우저 음성(speechSynthesis)으로 읽음 — 설정 → 게임·사운드에서 끌 수 있음

밸런스 수치는 `main.js` 상단 `CFG`, `waveStats`에서 조정.

## 파일
- `models/ak47.glb` 플레이어 총 (원본)
- `models/momo.glb` 원본, `models/momo_lod.glb` 게임용 경량 버전 (`tools/decimate.py`로 생성: 받침대 제거, 30만→8만 폴리)
- `models/momo_low.glb` 그래픽 낮음/중간용 초경량 버전 (1.7만 폴리)
- `models/matron_hi.glb` (9만 폴리) / `matron_lo.glb` (2만 폴리) 보스. Meshy 원본(284만 폴리, 텍스처 없음)을 줄인 뒤 `tools/bake_matron.py`로 참고 이미지(`models/source/matron_ref.png`)를 정면 투영해 정점 색을 구움 (정면에서 가려진 뒷면은 어둡게). 재생성: `python3 tools/decimate.py <원본> mid.glb 0.004 --keep-base` → `node tools/simplify.mjs mid.glb hi.glb 90000 0.0001` → `python3 tools/bake_matron.py hi.glb models/source/matron_ref.png models/matron_hi.glb` (numpy, pillow, scipy 필요)
- `settings.js` 설정·저장, `input.js` 키보드/마우스·게임패드·터치 통합 입력, `menu.js` 메뉴·설정 UI, `music.js` 배경음악·자막 음성
- `models/pines_hi|lo.glb` 소나무 군락 (원본 108만 → 5천 / 1.4천 폴리), `models/mossy_hi|lo.glb` 바닥 이끼 바위 (47만 → 3천 / 570), `models/sentinels_hi|lo.glb` 산 바위 첨탑 (20만 → 3천 / 780). 가까우면 hi, 멀면 lo, 안개 너머는 그리지 않음
- `models/source/` 원본 GLB. 재생성: `python3 tools/decimate.py <원본> <중간> <cell> --keep-base` 후 `node tools/simplify.mjs <중간> <출력> <삼각형 수> 0.0001` (meshoptimizer 필요)
- `vendor/` three.js r170
