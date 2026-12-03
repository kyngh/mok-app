"""시제품(데모) 페이지 만들기: 지어낸 예시 데이터로 demo/index.html 한 파일을 만든다.

실행: python3 tools/build_demo.py   (저장소 루트에서)
- app.js / index.html 을 그대로 읽어 한 파일로 합친다.
- 저장소는 메모리(새로고침하면 초기화), 비밀번호 화면·서비스워커는 끈다.
- 실제 명부 데이터는 절대 넣지 않는다. 이름·연락처는 모두 무작위로 지어낸 것.
"""
import json, random, re, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
random.seed(7)
sur = list('김이박최정강조윤장임한오서신권황안송류홍')
giv = ['영숙', '정희', '민수', '성호', '미경', '순자', '경자', '동현', '지영', '현우', '은정', '상철', '옥순', '재민', '수진',
       '태호', '명자', '혜린', '준호', '미란', '광수', '정란', '하늘', '서연', '도윤', '영철', '춘자', '기순', '민재', '소희']
soons = [('s1', '은혜 순', '김순례 권사'), ('s2', '소망 순', '박미자 권사'), ('s3', '사랑 순', '이정애 권사'), ('s4', '남자 순', '최광호 장로')]
roles = ['권사', '은퇴권사', '서리집사', '안수집사', '장로', '성도', '명예권사']
sts = ['출석'] * 6 + ['온라인', '간헐출석', '장기결석', '요양·병상', '확인 전', '확인 전', '새가족(미입적)']
roads = ['체육관로 54', '퇴계원로 141', '경춘로 220', '검배로 31', '동구릉로 88', '건원대로 12']
D = {'v': 1, 'mok': '11목 (시제품)', 'mokja': '홍길동 장로',
     'statuses': ['확인 전', '출석', '온라인', '간헐출석', '장기결석', '요양·병상', '타교 출석', '새가족(미입적)', '군 복무·해외', '원거리 거주', '연락 안 됨'],
     'soons': [{'id': i, 'name': n, 'leader': l, 'phone': '010-0000-%04d' % k, 'hids': []} for k, (i, n, l) in enumerate(soons)],
     'households': [], 'people': [], 'removed': [{'soon': '은혜 순', 'name': '가상인', 'rel': '본인', 'why': '이사·이명', 'date': '2026-11-20'}]}
used = set()


def nm():
    while True:
        x = random.choice(sur) + random.choice(giv)
        if x not in used:
            used.add(x)
            return x


def bd(y0, y1, force=None):
    m, d = force or (random.randint(1, 12), random.randint(1, 28))
    return f'{random.randint(y0, y1)}-{m:02d}-{d:02d}'


nov = [(11, 3), (11, 3), (11, 12), (11, 19), (11, 27), (11, 27), (11, 30), (12, 5), (12, 24)]
pid = 0
for h in range(14):
    hid = f'h{h + 1}'; s = soons[h % 3][0]
    D['households'].append({'id': hid, 'addr': f'경기 구리시 {random.choice(roads)} {random.randint(101, 112)}동 {random.randint(1, 20)}0{random.randint(1, 4)}호',
                            'reg': f'{random.randint(1985, 2024)}-0{random.randint(1, 9)}-1{random.randint(0, 9)}', 'memo': '', 'photo': '', 'home': '031-000-%04d' % h})
    mem = [('본인', 1945, 1975), ('처' if h % 2 == 0 else '남편', 1945, 1975)] + [('장남', 1975, 2000), ('장녀', 1975, 2005)][:random.randint(0, 2)]
    if h in (5, 11):
        mem = mem[:1]
    for rel, a, b in mem:
        pid += 1
        f = nov.pop(0) if nov and random.random() < .6 else None
        soon = [s] if rel in ('본인', '처') else ([soons[3][0]] if rel == '남편' else [])
        D['people'].append({'id': f'p{pid}', 'hid': hid, 'rel': rel, 'name': nm(), 'birth': bd(a, b, f),
                            'role': random.choice(roles) if a < 1970 else random.choice(['성도', '서리집사']), 'sg': random.choice(['세례', '세례', '입교', '학습']),
                            'phone': '010-%04d-%04d' % (random.randint(1000, 9999), random.randint(1000, 9999)), 'mark': False, 'soon': soon,
                            'status': random.choice(sts), 'last': '', 'note': '', 'log': [], 'num': ''})
for s in D['soons']:
    s['hids'] = list(dict.fromkeys(p['hid'] for p in D['people'] if s['id'] in p['soon']))
D['people'][0]['log'] = [{'d': '2026-11-22', 't': '심방. 무릎 수술 후 회복 중'}]; D['people'][0]['last'] = '2026-11-22'
D['people'][3]['log'] = [{'d': '2026-11-15', 't': '통화. 다음 주부터 출석 예정'}]
D['households'][0]['memo'] = '손주 돌잔치 12월'

src = (ROOT / 'app.js').read_text()
src = re.sub(r"const db = new Promise\(.*?\n\}\);\nconst kvGet = .*?\nconst kvSet = .*?\nconst kvDel = .*?\n",
             "const MEM = {data: DEMO, settings: {}};\nconst kvGet = async k => MEM[k];\nconst kvSet = async (k, v) => { MEM[k] = v; };\nconst kvDel = async k => { delete MEM[k]; };\n",
             src, flags=re.S)
assert 'MEM[k]' in src, 'app.js 저장소 부분 모양이 바뀜 — 정규식 수정 필요'
old = "  lockScreen(S.pin ? 'unlock' : 'set1');\n  if ('serviceWorker'"
assert old in src, 'app.js 시작 부분 모양이 바뀜 — 치환 문자열 수정 필요'
src = src.replace(old, "  unlocked = true; $('#lock').hidden = true; $('#tabs').hidden = false; location.hash = '#home'; start();\n  if (false && 'serviceWorker'")

h = (ROOT / 'index.html').read_text()
h = re.sub(r'<link rel="(manifest|icon|apple-touch-icon)"[^>]*>\n', '', h)
h = h.replace('<script src="app.js"></script>', '<script>const DEMO=' + json.dumps(D, ensure_ascii=False) + ';</script>\n<script>' + src + '</script>')
h = h.replace('<body>', '<body>\n<div style="background:#fff4d6;color:#6b5200;font-size:13px;padding:6px 12px;text-align:center">시제품 · 이름과 연락처는 모두 지어낸 예시예요. 고친 내용은 저장되지 않아요.</div>', 1)
out = ROOT / 'demo' / 'index.html'
out.parent.mkdir(exist_ok=True)
out.write_text(h)
print('demo/index.html', len(h), 'bytes')
