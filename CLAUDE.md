# 목 관리 앱 — Claude Code 인수인계

이 파일은 이 프로젝트를 처음 여는 Claude Code가 읽고 바로 이어서 일할 수 있도록 쓴 설명서다.
사용자와는 **한국어**로 대화한다. 사용자는 개발자가 아니며, 아버지(이번에 11목을 맡은 목자)를 위해 이 앱과 교적부 책자를 만들고 있다.

## 1. 무엇을 만드는가

교회 6교구 **11목**(소그룹) 성도 관리.

- **앱 (이 저장소)**: 오프라인 PWA. PC 크롬과 안드로이드 크롬에서 "앱 설치"로 쓴다.
  배포 주소: https://kyngh.github.io/mok-app/ (GitHub Pages, `main` 브랜치 루트)
- **교적부 책자**: 순별로 가정 카드를 모은 A4 인쇄물. 개인정보가 있으므로 git이 무시하는 `mok-private/` 폴더(저장소 안에 두되 커밋 안 됨)에서 만든다. 4장 참고.

조직 용어: 교구 > 목 > 순. 순은 가장 작은 모임이고 "OOO 순"의 OOO은 모임순장이다. 한 가정의 가족이 서로 다른 순일 수 있다(예: 남편은 남자순).

## 2. 절대 지킬 것 (개인정보)

- 이 저장소는 **공개** 저장소다(GitHub Pages 무료 요금제는 공개여야 함). **코드만** 올린다.
- 명부 데이터(`*.json`, `*.mokb`, `*.tsv`), 스캔본, 책자 HTML/PDF, `mok-private/`는 절대 커밋하지 않는다. `.gitignore`에 막아 두었지만 `git add` 전에 `git status`로 꼭 확인한다.
- 실제 성도 이름·전화·주소를 코드, 커밋 메시지, 이 문서, 이슈 어디에도 쓰지 않는다. 예시가 필요하면 지어낸 이름을 쓴다(`tools/build_demo.py` 참고).
- 서버·DB·외부 API·분석 도구를 넣지 않는다. 데이터는 기기 안(IndexedDB)에만 있다. 사용자 본인만 쓴다.

## 3. 앱 구조

빌드 도구 없음. 순수 HTML/CSS/JS 파일을 그대로 배포한다.

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면 틀 + 모든 CSS(인쇄용 `@media print` 포함) |
| `app.js` | 앱 전체 로직 (약 450줄, 하나의 블록 스코프 `{ ... }` 안) |
| `sw.js` | 서비스워커. 네트워크 우선, 실패 시 캐시. **코드를 바꾸면 `VER` 값을 올린다** (현재 `mok-v1.1.0`) |
| `manifest.webmanifest`, `icon-*.png` | PWA 설치용 |
| `tools/build_demo.py` | 지어낸 데이터로 `demo/index.html`(단일 파일 시제품) 생성 |
| `demo/index.html` | 시제품. 비밀번호 없음, 메모리 저장(새로고침 시 초기화) |

### 저장과 보안
- IndexedDB `mok` / store `kv` / 키 `data`(명부), `settings`(PIN 해시 등).
- 4자리 PIN: `SHA-256(salt + pin)` 저장. 앱이 3분 이상 숨겨지면 다시 잠김.
- 백업 `.mokb`: PBKDF2-SHA256 250,000회 + AES-GCM. 형식 `{app:'mok', v:1, kdf, it, salt, iv, ct}`.
- 불러오기: 평문 JSON(처음 데이터) 또는 `.mokb`. 기존 데이터가 있으면 레코드별 `u`(수정 시각)로 **병합**(새 것이 이김).

### 데이터 모델
```
{ v, mok, mokja, statuses[],
  soons:      [{id, name, leader, phone, hids[], u}],
  households: [{id, addr, reg, memo, photo, home, u}],
  people:     [{id, hid, rel, name, birth:'YYYY-MM-DD', role, sg, phone, mark,
                soon:[순 id...], status, last, note, log:[{d,t}], active, num, u}],
  removed:    [{soon, name, rel, why, date}] }
```
- 사람의 `soon[]`이 기준이다. 순의 `hids`(실리는 가정, 순서 유지)는 `syncHids()`가 사람 소속에서 자동으로 맞춘다. 사람 소속을 바꾸면 `syncHids()`를 부른다.
- 상태값: 확인 전, 출석, 온라인, 간헐출석, 장기결석, 요양·병상, 타교 출석, 새가족(미입적), 군 복무·해외, 원거리 거주, 연락 안 됨.
- 레코드를 고치면 `touch(x)`(u 갱신) 후 `save()`.

### 화면 (`app.js`)
- 해시 라우팅, 한글 대신 인덱스 사용: `#home`, `#soon-N`, `#status-N`, `#check`, `#book`, `#settings`.
- `vHome`: 검색, 통계, 알림, 상태별 막대, **생일 달력**(`calendar()`, 날짜 아래 점+작은 이름, 누르면 아래 펼침, 달 이동), 최근 기록, 순 목록.
- `vSoon`: 순별 가정 카드, "이 순에 사람 넣기", "이 순에 가정 추가".
- 시트: `person()`(상세, 기록, "순 옮기기"), `editPerson()`, `editHouse()`, `editSoon()`, `moveSheet()`, `addToSoonSheet()`.
- `vBook` + `buildPrint(sel, photo, memo, pray)`: 앱 안에서 책자 인쇄. `pray`는 가정마다 "기도제목·기타사항" 줄칸.
- 버튼은 `data-a="동작"` + `data-id`로 하나의 click 위임 핸들러(`switch`)에서 처리.

### 과거에 겪은 문제 (다시 만들지 말 것)
- `display:flex`가 `hidden` 속성을 이김 → `[hidden]{display:none!important}` 유지.
- 휴대폰에서 PIN 연타 시 확대됨 → `touch-action:manipulation` 유지.
- 해시에 한글을 넣으면 깨짐 → 인덱스 해시 사용.
- "확인 전"이 상태 막대를 압도 → 따로 한 줄로 표시.

### 확인·배포
```bash
node --check app.js
python3 tools/build_demo.py           # 시제품 갱신 → demo/index.html 을 브라우저로 열어 확인
# sw.js 의 VER 올리기
git add -A && git status               # 데이터 파일이 없는지 확인!
git commit -m "..." && git push        # 1~2분 뒤 Pages 반영. 휴대폰은 앱을 껐다 켜면 새 버전
```

## 4. 책자 작업 (`mok-private/`, git 무시 폴더)

사용자가 따로 받은 `mok-private.zip`을 저장소 루트에 풀어 `mok-private/` 폴더로 둔다. `.gitignore`에 들어 있어 커밋되지 않는다(작업 전 `git check-ignore mok-private/master.json`으로 확인 가능). 안의 `README.md`에 실제 데이터·진행 상황·확인 대기 목록이 있다. 그 폴더에서 작업할 때:

```bash
python3 build.py      # source/(옛 명부 + 2026-10 인물카드 전사) → master.json, changes.json
python3 booklet2.py   # master.json + tpl.html → booklet.html (크롬으로 열어 A4 인쇄/PDF)
```
- `master.json`은 앱 데이터 형식과 같다. 책자가 확정되면 이 파일을 앱의 "불러오기"로 넣는다(사용자 기기에서 직접. 저장소에 올리지 않음).
- 수정은 `master.json`을 손으로 고치지 말고 `build.py` 끝에 규칙으로 추가한다(다시 돌려도 같은 결과가 나오게).

## 5. 다음 할 일

1. 사용자가 "11목 확인할 것" 문서(순·소속 질문, 카드 없는 분, 새 가족 정보 빈칸, 손글씨 판독)에 답을 채워 올 예정 → `build.py`에 반영 → 책자 재생성.
2. 책자 확정 후 `master.json`을 앱 처음 데이터로 쓰도록 안내(기기에서 불러온 뒤 파일 삭제 권장).
3. 앱 v1.1(생일 달력, 순 옮기기·사람 넣기, 인쇄 기도제목 칸)은 문법 검사만 했다. 실제 기기 동작 확인 필요.
4. 이후 기능 아이디어는 사용자에게 묻고 진행. 큰 변경 전에는 시제품(`demo/`)으로 먼저 보여 주는 방식이 잘 통했다.

## 6. 커밋 규칙
- 작성자: `git -c user.name="kyngh" -c user.email="kyngh@users.noreply.github.com" commit ...`
- 메시지는 한국어 한 줄 요약(예: `v1.1: 생일 달력, 순 옮기기`).
