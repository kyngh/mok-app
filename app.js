/* 목 관리 — 모든 데이터는 이 기기의 IndexedDB에만 저장됩니다. 서버로 보내는 코드는 없습니다. */
'use strict';
{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const now = () => Date.now();
const toast = t => { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 2200); };
const DEFAULT_STATUSES = ['확인 전', '출석', '온라인', '간헐출석', '장기결석', '요양·병상', '타교 출석', '새가족(미입적)', '군 복무·해외'];
const REMOVE_REASONS = ['별세·소천', '이사·이명', '다른 목 이동', '교회 옮김', '기타'];
const COL = { '출석': '#dcefe3', '온라인': '#dbe7f7', '간헐출석': '#f6edc8', '장기결석': '#fbdccb', '요양·병상': '#e8def5', '타교 출석': '#e6e4de', '새가족(미입적)': '#d8f0ee', '군 복무·해외': '#e4e9f2' };

/* ---------- 저장소 (IndexedDB) ---------- */
const db = new Promise((ok, no) => {
  const r = indexedDB.open('mok', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const kvGet = async k => { const d = await db; return new Promise((ok, no) => { const r = d.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
const kvSet = async (k, v) => { const d = await db; return new Promise((ok, no) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = ok; t.onerror = () => no(t.error); }); };
const kvDel = async k => { const d = await db; return new Promise(ok => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = ok; }); };

let D = null, S = {};
let saveT;
const save = () => { clearTimeout(saveT); saveT = setTimeout(() => kvSet('data', D).catch(() => toast('저장하지 못했어요. 저장 공간을 확인해 주세요')), 250); };
const saveS = () => kvSet('settings', S);

/* ---------- 암호 ---------- */
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = buf => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const sha = async s => b64(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function keyFrom(pw, salt, it) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: it, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encryptObj(obj, pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), it = 250000;
  const key = await keyFrom(pw, salt, it);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return JSON.stringify({ app: 'mok', v: 1, kdf: 'PBKDF2-SHA256', it, salt: b64(salt), iv: b64(iv), ct: b64(ct) });
}
async function decryptObj(text, pw) {
  const f = JSON.parse(text);
  const key = await keyFrom(pw, unb64(f.salt), f.it);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, key, unb64(f.ct));
  return JSON.parse(dec.decode(pt));
}

/* ---------- 데이터 도우미 ---------- */
const H = id => D.households.find(h => h.id === id);
const P = id => D.people.find(p => p.id === id);
const act = p => p.active !== false;
const inH = hid => D.people.filter(p => p.hid === hid && act(p));
const people = () => D.people.filter(act);
const needs = p => !p.last || (now() - new Date(p.last)) / 864e5 > 180;
const ratio = ps => ps.length ? Math.round(ps.filter(p => !needs(p)).length / ps.length * 100) : 0;
const headName = h => inH(h.id)[0]?.name || '(가족 없음)';
const badge = s => s === '확인 전' ? `<span class="badge unk">확인 전</span>` : `<span class="badge" style="background:${COL[s] || '#e6e4de'}">${esc(s)}</span>`;
const touch = o => { o.u = now(); };
function normalize(d) {
  d.v = 1; d.statuses ||= DEFAULT_STATUSES.slice(); d.soons ||= []; d.households ||= []; d.people ||= []; d.removed ||= [];
  d.mok ||= '우리 목'; d.mokja ||= '';
  for (const h of d.households) { h.u ||= 1; h.photo ||= ''; h.memo ||= ''; }
  for (const p of d.people) { p.u ||= 1; p.log ||= []; p.soon ||= []; p.status ||= '확인 전'; p.last ||= ''; p.note ||= ''; if (p.active === undefined) p.active = true; }
  for (const s of d.soons) { s.u ||= 1; s.hids ||= []; }
  return d;
}
/* 순에 실리는 가정 = 그 순 소속 성도가 한 명이라도 있는 가정 (순서는 유지) */
function syncHids() {
  for (const s of D.soons) {
    const has = hid => D.people.some(p => p.hid === hid && act(p) && p.soon.includes(s.id));
    const keep = s.hids.filter(has), add = [...new Set(D.people.filter(p => act(p) && p.soon.includes(s.id)).map(p => p.hid))].filter(h => !keep.includes(h));
    const next = [...keep, ...add];
    if (next.join() !== s.hids.join()) { s.hids = next; touch(s); }
  }
}
const blank = () => normalize({ mok: '우리 목', mokja: '', soons: [], households: [], people: [], removed: [] });

/* 두 기기 데이터를 합칩니다: 같은 사람·가정·순은 더 최근에 고친 쪽을 남깁니다. */
function merge(a, b) {
  const pick = (x, y) => { const m = new Map(x.map(o => [o.id, o])); let n = 0; for (const o of y) { const c = m.get(o.id); if (!c || (o.u || 0) > (c.u || 0)) { m.set(o.id, o); n++; } } return [[...m.values()], n]; };
  const [hh, n1] = pick(a.households, b.households), [pp, n2] = pick(a.people, b.people), [ss, n3] = pick(a.soons, b.soons);
  const rk = r => r.date + r.name + r.why;
  const rm = new Map([...a.removed, ...b.removed].map(r => [rk(r), r]));
  const out = normalize({ ...a, households: hh, people: pp, soons: ss, removed: [...rm.values()], statuses: [...new Set([...a.statuses, ...b.statuses])] });
  if ((b.metaU || 0) > (a.metaU || 0)) { out.mok = b.mok; out.mokja = b.mokja; out.metaU = b.metaU; }
  return [out, n1 + n2 + n3];
}

/* ---------- 잠금 ---------- */
let unlocked = false, hiddenAt = 0;
function lockScreen(mode) {
  // mode: 'unlock' | 'set1' | 'set2'
  const L = $('#lock'); L.hidden = false; $('#tabs').hidden = true;
  let pin = '', first = '';
  const title = { unlock: '비밀번호 4자리', set1: '새 비밀번호 4자리를 정해 주세요', set2: '한 번 더 눌러 주세요' };
  const draw = m => {
    L.innerHTML = `<h2>목 관리</h2><p>${title[m]}</p><div class="dots">${[0, 1, 2, 3].map(i => `<i class="${i < pin.length ? 'f' : ''}"></i>`).join('')}</div>
    <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, '⌫'].map(k => k === '' ? '<span></span>' : `<button data-k="${k}" aria-label="${k === '⌫' ? '지우기' : k}">${k}</button>`).join('')}</div>
    ${m === 'unlock' ? '<button class="link" data-k="forgot">비밀번호를 잊었어요</button>' : ''}`;
  };
  draw(mode);
  L.onclick = async e => {
    const k = e.target.closest('button')?.dataset.k; if (k == null) return;
    if (k === 'forgot') { if (confirmText('비밀번호를 잊으면 이 기기의 데이터를 지우고 백업 파일로 다시 불러와야 해요. 이 기기 데이터를 지울까요?')) { await kvDel('data'); S = {}; await saveS(); location.reload(); } return; }
    pin = k === '⌫' ? pin.slice(0, -1) : (pin + k).slice(0, 4);
    draw(mode);
    if (pin.length < 4) return;
    if (mode === 'unlock') {
      if (await sha(S.salt + pin) === S.pin) { unlocked = true; L.hidden = true; start(); }
      else { pin = ''; draw(mode); toast('비밀번호가 맞지 않아요'); }
    } else if (mode === 'set1') { first = pin; pin = ''; mode = 'set2'; draw(mode); }
    else if (pin === first) { S.salt = b64(crypto.getRandomValues(new Uint8Array(16))); S.pin = await sha(S.salt + pin); await saveS(); unlocked = true; L.hidden = true; toast('비밀번호를 정했어요'); start(); }
    else { pin = ''; mode = 'set1'; draw(mode); toast('두 번 누른 번호가 달라요. 다시 정해 주세요'); }
  };
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = now();
  else if (unlocked && S.pin && now() - hiddenAt > 3 * 60e3 && hiddenAt) { unlocked = false; closeSheet(); lockScreen('unlock'); }
});
// 브라우저 confirm 대신 쓰는 간단한 확인 (설치된 앱에서는 기본 confirm이 정상 동작)
const confirmText = t => window.confirm(t);

/* ---------- 화면 ---------- */
const app = $('#app');
let q = '';
function setup() {
  $('#tabs').hidden = true;
  app.innerHTML = `<div class="setup"><h1>목 관리 시작하기</h1>
  <p class="sub">명부는 이 기기 안에만 저장됩니다. 처음 한 번 데이터를 넣어 주세요.</p>
  <div class="list" style="margin-top:20px">
    <button class="btn pri wide" data-a="import">백업 파일이나 처음 데이터 파일 불러오기</button>
    <button class="btn wide" data-a="startBlank">빈 목으로 시작하기</button>
  </div>
  <p class="note">PC에서 만든 백업 파일(.mokb)이나 처음 받은 데이터 파일(.json)을 고르세요. 휴대폰에서는 카카오톡이나 드라이브로 받은 파일을 고르면 됩니다.</p></div>`;
}
function vHome() {
  const all = people();
  const hits = q ? all.filter(p => p.name.includes(q) || (p.phone || '').replace(/-/g, '').includes(q.replace(/-/g, ''))) : [];
  const top = `<div class="top"><h1>${esc(D.mok)}<div class="sub">${D.mokja ? '목자 ' + esc(D.mokja) + ' · ' : ''}${new Date().toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })}</div></h1></div>
  <input class="search" id="q" type="search" placeholder="이름이나 전화번호로 찾기" value="${esc(q)}" aria-label="검색">`;
  if (q) return top + `<div class="list">${hits.length ? hits.map(p => `<button class="row" data-p="${p.id}"><span class="t">${esc(p.name)} <span class="sub">${esc(p.rel)} · ${esc(headName(H(p.hid)))} 가정</span></span>${badge(p.status)}</button>`).join('') : '<p class="empty">찾는 분이 없어요</p>'}</div>`;
  const nh = new Set(all.filter(needs).map(p => p.hid)).size, pct = ratio(all);
  const cnt = D.statuses.filter(s => s !== '확인 전').map(s => [s, all.filter(p => p.status === s).length]).filter(x => x[1]);
  const unk = all.filter(p => p.status === '확인 전').length, max = Math.max(1, ...cnt.map(x => x[1]));
  const logs = all.flatMap(p => p.log.map(l => ({ ...l, p }))).sort((a, b) => b.d.localeCompare(a.d)).slice(0, 5);
  const bdays = S.lastBackup ? Math.floor((now() - S.lastBackup) / 864e5) : null;
  const hhs = new Set(all.map(p => p.hid)).size;
  return top + `<div class="stat"><div><b>${hhs}</b><span>가정</span></div><div><b>${all.length}</b><span>성도</span></div><div><b>${pct}%</b><span>6개월 내 확인</span><div class="prog"><i style="width:${pct}%"></i></div></div></div>
  ${nh ? `<button class="alert" data-go="#check"><span>확인이 필요한 가정</span><b>${nh}가정 ›</b></button>` : ''}
  ${bdays === null || bdays >= 14 ? `<button class="alert" data-go="#settings" style="background:var(--tint);color:var(--acc)"><span>${bdays === null ? '아직 백업을 만든 적이 없어요' : `마지막 백업이 ${bdays}일 전이에요`}</span><b>백업 ›</b></button>` : ''}
  <div class="sec"><h2>상태별 현황</h2><a href="#status">전체 보기 ›</a></div>
  <div class="bars">${unk ? `<button class="bar" data-go="#status-0" style="color:var(--sub)"><span>확인 전</span><span style="font-size:14px">아직 상태를 안 정함</span><span class="c">${unk}</span></button>` : ''}${cnt.map(([s, c]) => `<button class="bar" data-go="#status-${D.statuses.indexOf(s)}"><span>${esc(s)}</span><span class="tr"><i style="width:${c / max * 100}%"></i></span><span class="c">${c}</span></button>`).join('')}${!unk && !cnt.length ? '<p class="empty">아직 성도가 없어요</p>' : ''}</div>
  <div class="sec"><h2>생일</h2></div>
  ${calendar()}
  <div class="sec"><h2>최근 기록</h2></div>
  <div class="mini">${logs.length ? logs.map(l => `<button class="pp" data-p="${l.p.id}"><span class="rel">${esc(l.d.slice(5).replace('-', '/'))}</span><span class="nm">${esc(l.p.name)} <span class="sub">${esc(l.t)}</span></span></button>`).join('') : '<p class="empty">통화·심방 기록을 남기면 여기에 모여요</p>'}</div>
  <div class="sec"><h2>순</h2><a href="#" data-a="addSoon">순 추가</a></div>
  <div class="list">${D.soons.map((s, i) => { const ps = s.hids.flatMap(inH).filter(p => p.soon.includes(s.id)), r = ratio(ps); return `<button class="row" data-go="#soon-${i}"><span class="t">${esc(s.name)}<div class="sub">${esc(s.leader)} · ${s.hids.filter(h => inH(h).length).length}가정 · 확인 ${r}%</div><div class="prog" style="max-width:220px"><i style="width:${r}%"></i></div></span><span class="n">›</span></button>`; }).join('') || '<p class="empty">순을 추가해 주세요</p>'}</div>`;
}
let calY = new Date().getFullYear(), calM = new Date().getMonth(), calSel = new Date().getDate();
function calendar() {
  const all = people(), first = new Date(calY, calM, 1).getDay(), days = new Date(calY, calM + 1, 0).getDate();
  const by = {};
  for (const p of all) { if (!/^\d{4}-\d{2}-\d{2}$/.test(p.birth || '')) continue; if (+p.birth.slice(5, 7) === calM + 1) (by[+p.birth.slice(8)] ||= []).push(p); }
  const isToday = d => { const t = new Date(); return t.getFullYear() === calY && t.getMonth() === calM && t.getDate() === d; };
  const cells = [];
  for (let i = 0; i < first; i++) cells.push('<span></span>');
  for (let d = 1; d <= days; d++) {
    const n = (by[d] || []).length;
    cells.push(`<button class="cd${d === calSel ? ' sel' : ''}${isToday(d) ? ' today' : ''}" data-a="calDay" data-id="${d}" aria-label="${calM + 1}월 ${d}일${n ? ' 생일 ' + n + '명' : ''}"><b>${d}</b><i>${n ? '<em></em>'.repeat(Math.min(n, 3)) : ''}</i>${n ? `<small>${esc(by[d][0].name)}${n > 1 ? ' 외' : ''}</small>` : ''}</button>`);
  }
  const list = calSel && by[calSel] ? by[calSel] : [];
  const total = Object.values(by).reduce((a, x) => a + x.length, 0);
  return `<div class="cal"><div class="calh"><button class="icon" data-a="calPrev" aria-label="이전 달">‹</button><b>${calY}년 ${calM + 1}월 <span class="sub">생일 ${total}명</span></b><button class="icon" data-a="calNext" aria-label="다음 달">›</button></div>
  <div class="calg">${['일', '월', '화', '수', '목', '금', '토'].map(w => `<span class="cw">${w}</span>`).join('')}${cells.join('')}</div>
  ${calSel ? `<div class="calx">${list.length ? `<p class="sub" style="margin:0 0 4px">${calM + 1}월 ${calSel}일 생일</p>` + list.map(p => `<button class="pp" data-p="${p.id}"><span class="rel">${esc(p.birth.slice(0, 4))}</span><span class="nm">${esc(p.name)} <span class="sub">${esc(p.role)} · ${esc(headName(H(p.hid)))} 가정</span></span>${badge(p.status)}</button>`).join('') : `<p class="sub" style="margin:0">${calM + 1}월 ${calSel}일에는 생일인 분이 없어요</p>`}</div>` : ''}</div>`;
}
function hhCard(h, soonId) {
  const ps = inH(h.id);
  return `<article class="hh"><header><button class="ph" data-a="photo" data-id="${h.id}" aria-label="가정 사진 넣기">${h.photo ? `<img src="${esc(h.photo)}" alt="">` : esc(headName(h)[0])}</button><div><h2>${esc(headName(h))} 가정</h2><div class="addr">${esc(h.addr)}</div></div><button class="icon" data-a="editH" data-id="${h.id}" aria-label="가정 고치기">✎</button></header>
  ${ps.map(p => `<button class="pp${soonId && p.soon.includes(soonId) ? ' me' : ''}" data-p="${p.id}"><span class="rel">${esc(p.rel)}</span><span class="nm">${esc(p.name)}${p.role ? ` <span class="sub">${esc(p.role)}</span>` : ''}</span>${badge(p.status)}</button>`).join('')}
  ${h.memo ? `<p class="memo">${esc(h.memo)}</p>` : ''}</article>`;
}
function vSoon(i) {
  const s = D.soons[i]; if (!s) return vHome();
  const hs = s.hids.map(H).filter(h => h && inH(h.id).length);
  return `<div class="top"><button class="back" data-go="#home" aria-label="뒤로">‹</button><h1>${esc(s.name)}<div class="sub">순장 ${esc(s.leader)}${s.phone ? ' · ' + esc(s.phone) : ''}</div></h1><button class="icon" data-a="editSoon" data-id="${i}" aria-label="순 고치기">✎</button></div>
  <p class="sub" style="margin:0 0 10px">초록 줄이 이 순 소속입니다. 사진 칸을 누르면 가정 사진을 넣을 수 있어요.</p>
  ${hs.map(h => hhCard(h, s.id)).join('') || '<p class="empty">아직 가정이 없어요</p>'}
  <div class="acts"><button class="btn" data-a="addToSoon" data-id="${i}">이 순에 사람 넣기</button><button class="btn" data-a="addH" data-id="${i}">이 순에 가정 추가</button></div>`;
}
function vStatus(sel) {
  const all = people(), cnt = D.statuses.map(s => [s, all.filter(p => p.status === s).length]);
  if (!sel) sel = (cnt.find(x => x[0] !== '확인 전' && x[1]) || cnt[0])[0];
  const ps = all.filter(p => p.status === sel);
  const soonOf = p => p.soon.length ? p.soon.map(id => D.soons.find(s => s.id === id)?.name).filter(Boolean).join(', ') : (D.soons.find(s => s.hids.includes(p.hid))?.name || '');
  return `<div class="top"><h1>상태별<div class="sub">상태를 고르면 해당하는 분만 모아 봅니다</div></h1></div>
  <div class="chips scroll">${cnt.map(([s, c], i) => `<button class="chip${s === sel ? ' on' : ''}" aria-pressed="${s === sel}" data-go="#status-${i}">${esc(s)} ${c}</button>`).join('')}</div>
  <div class="mini">${ps.length ? ps.map(p => `<button class="pp" data-p="${p.id}"><span class="nm">${esc(p.name)} <span class="sub">${esc(p.role)}</span><div class="sub">${esc(headName(H(p.hid)))} 가정 · ${esc(soonOf(p))}</div></span><span class="sub" style="white-space:nowrap">${p.last ? esc(p.last.slice(2).replace(/-/g, '.')) : '기록 없음'}</span></button>`).join('') : '<p class="empty">이 상태인 분이 없어요</p>'}</div>`;
}
function vCheck() {
  const ps = people().filter(needs).sort((a, b) => (a.last || '').localeCompare(b.last || ''));
  return `<div class="top"><h1>확인 필요<div class="sub">${ps.length}명 · 통화나 심방 후 "확인함"을 누르세요</div></h1></div>
  <div class="list">${ps.length ? ps.map(p => `<div class="row"><button class="t" data-p="${p.id}" style="border:0;background:none;text-align:left;padding:0">${esc(p.name)} <span class="sub">${esc(headName(H(p.hid)))} 가정 · ${p.last ? esc(p.last) : '기록 없음'}</span></button><button class="btn" data-a="ok" data-id="${p.id}">확인함</button></div>`).join('') : '<p class="empty">모두 확인했어요</p>'}</div>`;
}
function vBook() {
  return `<div class="top"><h1>책자<div class="sub">A4로 인쇄하거나 PDF로 저장합니다</div></h1></div>
  <label class="f" for="bkSel">범위</label>
  <select class="inp" id="bkSel"><option value="all">목 전체 (표지 + 모든 순 + 변동 내역)</option>${D.soons.map((s, i) => `<option value="${i}">${esc(s.name)}만</option>`).join('')}</select>
  <label class="f"><input type="checkbox" id="bkPhoto"> 가정 사진 넣기</label>
  <label class="f"><input type="checkbox" id="bkMemo" checked> 메모 넣기</label>
  <label class="f"><input type="checkbox" id="bkPray" checked> 가정마다 기도제목·기타사항 적는 칸 넣기</label>
  <button class="btn pri wide" data-a="print" style="margin-top:14px">책자 만들기 (인쇄 / PDF 저장)</button>
  <p class="note">인쇄 창이 열리면 프린터를 "PDF로 저장"으로 바꾸면 파일로 저장돼요. 휴대폰에서는 공유 → 인쇄로도 됩니다.</p>`;
}
function vSettings() {
  return `<div class="top"><h1>설정</h1></div>
  <div class="hh"><h2>백업</h2><p class="sub">PC를 원본으로 두세요. 백업 파일을 카카오톡 "나에게 보내기"나 드라이브로 다른 기기에 옮긴 뒤 불러오면 됩니다. 불러올 때는 사람마다 더 최근에 고친 쪽이 남아요.</p>
  <p class="sub">마지막 백업: ${S.lastBackup ? new Date(S.lastBackup).toLocaleString('ko-KR') : '없음'}</p>
  <div class="acts"><button class="btn pri" data-a="backup">백업 파일 만들기</button><button class="btn" data-a="import">불러오기</button></div>
  <p class="note" style="margin:0">백업 파일은 비밀번호로 잠겨 있어요. 비밀번호를 잊으면 파일을 열 수 없으니 꼭 기억해 두세요.</p></div>
  <div class="hh"><h2>목 정보</h2>
  <label class="f" for="mokName">목 이름</label><input class="inp" id="mokName" value="${esc(D.mok)}">
  <label class="f" for="mokJa">목자</label><input class="inp" id="mokJa" value="${esc(D.mokja)}">
  <button class="btn wide" data-a="saveMok" style="margin-top:12px">저장</button></div>
  <div class="hh"><h2>상태 목록</h2><div class="chips">${D.statuses.map((s, i) => `<span class="chip">${esc(s)}${i ? ` <button data-a="delSt" data-id="${i}" aria-label="${esc(s)} 삭제" style="border:0;background:none;padding:0 0 0 4px">×</button>` : ''}</span>`).join('')}</div>
  <div class="acts"><input class="inp" id="newSt" placeholder="새 상태 이름"><button class="btn" data-a="addSt">추가</button></div></div>
  <div class="hh"><h2>변동 내역</h2><ul class="log">${D.removed.slice().reverse().map(r => `<li>${r.date ? `<time>${esc(r.date)}</time>` : ''}${esc(r.name)} <span class="sub">· ${esc(r.rel)} · ${esc(r.why)}</span></li>`).join('') || '<li class="sub">없어요</li>'}</ul></div>
  <div class="hh"><h2>보안</h2><div class="acts"><button class="btn" data-a="lockNow">지금 잠그기</button><button class="btn" data-a="changePin">비밀번호 바꾸기</button></div>
  <button class="btn warn wide" data-a="wipe">이 기기 데이터 모두 지우기</button></div>
  <p class="note">목 관리 v1.1 · 데이터는 이 기기에만 저장됩니다.</p>`;
}

/* ---------- 시트 (상세·편집) ---------- */
const sheet = $('#sheet'), sheetIn = $('#sheetIn');
let sheetCtx = null;
function openSheet(html, ctx) { sheetIn.innerHTML = html; sheet.classList.add('open'); sheetCtx = ctx; }
function closeSheet() { if (sheetCtx?.type === 'person') saveNote(); sheet.classList.remove('open'); sheetCtx = null; render(); }
function saveNote() { const p = P(sheetCtx.id), t = $('#nt'); if (p && t && t.value !== p.note) { p.note = t.value; touch(p); save(); } }
function person(id) {
  const p = P(id), h = H(p.hid), tel = (p.phone || '').replace(/[^0-9]/g, '');
  const soons = p.soon.map(s => D.soons.find(x => x.id === s)?.name).filter(Boolean);
  openSheet(`<h3>${esc(p.name)} <span class="sub" style="font-size:16px">${esc(p.rel)} · ${esc(headName(h))} 가정</span></h3>
  <dl class="kv"><dt>직분</dt><dd>${esc(p.role) || '—'}</dd><dt>신급</dt><dd>${esc(p.sg) || '—'}</dd><dt>생년월일</dt><dd>${esc(p.birth) || '—'}</dd><dt>휴대폰</dt><dd>${esc(p.phone) || '—'}</dd><dt>소속 순</dt><dd>${soons.length ? esc(soons.join(', ')) : '가족으로 함께 실림'}</dd><dt>주소</dt><dd>${esc(h.addr) || '—'}</dd><dt>최근 확인</dt><dd>${esc(p.last) || '기록 없음'}</dd></dl>
  ${tel ? `<div class="acts"><a class="btn pri" href="tel:${tel}">전화</a><a class="btn" href="sms:${tel}">문자</a></div>` : ''}
  <label class="f">상태</label><div class="chips">${D.statuses.map(s => `<button class="chip${s === p.status ? ' on' : ''}" data-a="st" data-v="${esc(s)}">${esc(s)}</button>`).join('')}</div>
  <label class="f" for="nt">메모</label><textarea id="nt" rows="2">${esc(p.note)}</textarea>
  <label class="f" for="lg">통화·심방 기록</label><div class="acts"><input class="inp" id="lg" placeholder="예: 통화, 평안하심"><button class="btn pri" data-a="addLog">기록</button></div>
  <ul class="log">${p.log.slice().reverse().map(l => `<li><time>${esc(l.d)}</time>${esc(l.t)}</li>`).join('') || '<li class="sub">아직 기록이 없어요</li>'}</ul>
  <div class="acts" style="margin-top:16px"><button class="btn" data-a="editP" data-id="${p.id}">정보 고치기</button><button class="btn" data-a="moveP" data-id="${p.id}">순 옮기기</button></div>
  <button class="btn wide" data-a="close">닫기</button>`, { type: 'person', id });
}
function moveSheet(id) {
  saveNote(); const p = P(id);
  openSheet(`<h3>${esc(p.name)} 순 옮기기</h3><p class="sub">옮길 순을 고르세요. 지금: ${esc(p.soon.map(o => D.soons.find(z => z.id === o)?.name).filter(Boolean).join(', ') || '없음')}</p>
  <div class="list">${D.soons.map(s => `<button class="row" data-a="doMove" data-v="${esc(s.id)}"${p.soon.length === 1 && p.soon[0] === s.id ? ' disabled style="opacity:.5"' : ''}><span class="t">${esc(s.name)}<div class="sub">${esc(s.leader)}</div></span></button>`).join('')}
  <button class="row" data-a="doMove" data-v=""><span class="t sub">어느 순에도 넣지 않기 (가족으로만)</span></button></div>
  <button class="btn wide" data-a="back2p" data-id="${p.id}" style="margin-top:12px">취소</button>`, { type: 'person', id });
}
function addToSoonSheet(i, qv = '') {
  const s = D.soons[i];
  const hits = people().filter(p => !p.soon.includes(s.id) && (!qv || p.name.includes(qv))).slice(0, 40);
  openSheet(`<h3>${esc(s.name)}에 사람 넣기</h3><p class="sub">목에 있는 분을 이 순에 넣어요. 새로 오신 분은 "이 순에 가정 추가"를 쓰세요.</p>
  <input class="search" id="addQ" type="search" placeholder="이름으로 찾기" value="${esc(qv)}">
  <div class="mini">${hits.map(p => `<button class="pp" data-a="pickAdd" data-id="${p.id}"><span class="nm">${esc(p.name)} <span class="sub">${esc(headName(H(p.hid)))} 가정 · ${esc(p.soon.map(o => D.soons.find(z => z.id === o)?.name).filter(Boolean).join(', ') || '순 없음')}</span></span><span class="badge">넣기</span></button>`).join('') || '<p class="empty">찾는 분이 없어요</p>'}</div>
  <button class="btn wide" data-a="close" style="margin-top:12px">닫기</button>`, { type: 'add', soon: i });
  const qi = $('#addQ'); qi.oninput = () => { const v = qi.value, pos = qi.selectionStart; addToSoonSheet(i, v); const n = $('#addQ'); n.focus(); n.setSelectionRange(pos, pos); };
}
const field = (id, label, v, ph = '', type = 'text') => `<div><label class="f" for="${id}">${label}</label><input class="inp" id="${id}" type="${type}" value="${esc(v)}" placeholder="${esc(ph)}"></div>`;
function editPerson(id, newHid) {
  const p = id ? P(id) : { id: '', hid: newHid, rel: '', name: '', birth: '', role: '', sg: '', phone: '', soon: [] };
  openSheet(`<h3>${id ? esc(p.name) + ' 정보 고치기' : '가족 추가'}</h3>
  <div class="grid2">${field('eName', '이름', p.name)}${field('eRel', '관계', p.rel, '본인, 처, 장남…')}</div>
  <div class="grid2">${field('eBirth', '생년월일', p.birth, '1960-01-31')}${field('ePhone', '휴대폰', p.phone, '010-0000-0000', 'tel')}</div>
  <div class="grid2">${field('eRole', '직분', p.role, '시무권사…')}${field('eSg', '신급', p.sg, '세례, 입교…')}</div>
  <label class="f">소속 순</label><div class="chips">${D.soons.map(s => `<label class="chip"><input type="checkbox" name="eSoon" value="${esc(s.id)}"${p.soon.includes(s.id) ? ' checked' : ''}> ${esc(s.name)}</label>`).join('') || '<span class="sub">순이 없어요</span>'}</div>
  <div class="acts"><button class="btn pri" data-a="savePerson" data-id="${p.id}" data-h="${esc(p.hid)}">저장</button><button class="btn" data-a="${id ? 'back2p' : 'close'}" data-id="${p.id}">취소</button></div>
  ${id ? `<label class="f" for="eWhy">명단에서 빼기</label><div class="acts"><select class="inp" id="eWhy">${REMOVE_REASONS.map(r => `<option>${r}</option>`).join('')}</select><button class="btn warn" data-a="removeP" data-id="${p.id}">빼기</button></div><p class="note">뺀 분은 변동 내역에 남고 목록과 책자에서만 사라져요.</p>` : ''}`, { type: 'editP', id });
}
function editHouse(id, soonIdx) {
  const h = id ? H(id) : { id: '', addr: '', reg: '', memo: '' };
  openSheet(`<h3>${id ? esc(headName(h)) + ' 가정 고치기' : '새 가정'}</h3>
  ${id ? '' : `<div class="grid2">${field('nName', '대표 이름', '')}${field('nRel', '관계', '본인')}</div>${field('nPhone', '휴대폰', '', '010-0000-0000', 'tel')}`}
  ${field('hAddr', '주소', h.addr)}${field('hReg', '등록일', h.reg, '2026-01-01')}
  <label class="f" for="hMemo">가정 메모</label><textarea id="hMemo" rows="2">${esc(h.memo)}</textarea>
  <div class="acts"><button class="btn pri" data-a="saveHouse" data-id="${h.id}" data-s="${soonIdx ?? ''}">저장</button><button class="btn" data-a="close">취소</button></div>
  ${id ? `<div class="acts"><button class="btn" data-a="addMember" data-id="${h.id}">가족 추가</button><button class="btn" data-a="delPhoto" data-id="${h.id}"${h.photo ? '' : ' disabled'}>사진 지우기</button></div>
  <p class="note">가정이 어느 순에 실릴지는 가족 각자의 소속 순으로 정해져요. 사람을 눌러 "순 옮기기"를 쓰세요.</p>` : ''}`, { type: 'editH', id });
}
function editSoon(i) {
  const s = i === '' ? { name: '', leader: '', phone: '' } : D.soons[i];
  openSheet(`<h3>${i === '' ? '순 추가' : '순 고치기'}</h3>${field('sName', '순 이름', s.name, '○○○ 순')}${field('sLead', '순장', s.leader)}${field('sPhone', '순장 연락처', s.phone, '', 'tel')}
  <div class="acts"><button class="btn pri" data-a="saveSoon" data-id="${i}">저장</button><button class="btn" data-a="close">취소</button></div>`, { type: 'editS' });
}
async function askPassword(title, twice) {
  return new Promise(res => {
    openSheet(`<h3>${title}</h3>${field('pw1', '백업 비밀번호 (6자 이상)', '', '', 'password')}${twice ? field('pw2', '한 번 더', '', '', 'password') : ''}
    <div class="acts"><button class="btn pri" id="pwOk">확인</button><button class="btn" id="pwNo">취소</button></div>`, { type: 'pw' });
    $('#pwNo').onclick = () => { sheet.classList.remove('open'); res(null); };
    $('#pwOk').onclick = () => { const a = $('#pw1').value; if (a.length < 6) return toast('6자 이상으로 정해 주세요'); if (twice && a !== $('#pw2').value) return toast('두 비밀번호가 달라요'); sheet.classList.remove('open'); res(a); };
  });
}

/* ---------- 책자 ---------- */
function buildPrint(sel, photo, memo, pray) {
  const soons = sel === 'all' ? D.soons : [D.soons[+sel]];
  const card = (h, s) => `<div class="pc">${photo && h.photo ? `<img src="${esc(h.photo)}" alt="">` : ''}<h3>${esc(headName(h))} 가정 <span style="font-weight:400;font-size:8.5pt;color:#666">${h.reg ? '등록 ' + esc(h.reg) : ''}</span></h3><p class="addr">${esc(h.addr)}</p>
  <table><colgroup><col style="width:13mm"><col style="width:18mm"><col style="width:21mm"><col style="width:25mm"><col style="width:15mm"><col style="width:26mm"><col></colgroup><thead><tr><th>관계</th><th>이름</th><th>생년월일</th><th>직분</th><th>신급</th><th>휴대폰</th><th>상태·메모</th></tr></thead>
  <tbody>${inH(h.id).map(p => `<tr class="${p.soon.includes(s.id) ? 'me' : ''}"><td>${esc(p.rel)}</td><td>${esc(p.name)}</td><td>${esc(p.birth)}</td><td>${esc(p.role)}</td><td>${esc(p.sg)}</td><td>${esc(p.phone)}</td><td>${p.status !== '확인 전' ? esc(p.status) : ''}${memo && p.note ? (p.status !== '확인 전' ? ' · ' : '') + esc(p.note) : ''}</td></tr>`).join('')}</tbody></table>
  ${memo && h.memo ? `<p class="addr" style="margin-top:1mm">${esc(h.memo)}</p>` : ''}${pray ? '<div class="pray"><span>기도제목 · 기타사항</span></div>' : ''}</div>`;
  const page = s => { const hs = s.hids.map(H).filter(h => h && inH(h.id).length); const n = hs.reduce((a, h) => a + inH(h.id).length, 0);
    return `<section class="pg"><h2>${esc(s.name)}</h2><div class="meta">${esc(D.mok)} · 순장 ${esc(s.leader)}${s.phone ? ' ' + esc(s.phone) : ''} · ${hs.length}가정 ${n}명 · 출력 ${today()} · 교회 내부용</div>${hs.map(h => card(h, s)).join('')}</section>`; };
  let html = '';
  if (sel === 'all') html += `<section class="pg cov"><h1>${esc(D.mok)}<br>교적부</h1><p>${D.mokja ? '목자 ' + esc(D.mokja) + ' · ' : ''}출력 ${today()}</p><table><tr><th>순</th><th>순장</th><th>가정</th></tr>${D.soons.map(s => `<tr><td>${esc(s.name)}</td><td>${esc(s.leader)}</td><td>${s.hids.filter(h => inH(h).length).length}</td></tr>`).join('')}</table><p class="foot">굵은 이름(초록 칸)이 그 순 소속입니다. 교회 내부용 — 다 쓴 책자는 파쇄해 주세요.</p></section>`;
  html += soons.map(page).join('');
  if (sel === 'all' && D.removed.length) html += `<section class="pg"><h2>변동 내역</h2><table class="cov">${D.removed.map(r => `<tr><td>${esc(r.date || '')}</td><td>${esc(r.name)}</td><td>${esc(r.rel)}</td><td>${esc(r.why)}</td></tr>`).join('')}</table></section>`;
  $('#print').innerHTML = html;
}

/* ---------- 그리기 ---------- */
function render() {
  if (!D || !unlocked) return;
  $('#tabs').hidden = false;
  const h = location.hash || '#home';
  app.innerHTML = h.startsWith('#soon-') ? vSoon(+h.slice(6)) : h.startsWith('#status') ? vStatus(h.length > 8 ? D.statuses[+h.slice(8)] : '') : h === '#check' ? vCheck() : h === '#book' ? vBook() : h === '#settings' ? vSettings() : vHome();
  document.querySelectorAll('.tabs a').forEach(a => a.classList.toggle('on', a.dataset.t === 'home' ? (h === '#home' || h === '' || h.startsWith('#soon')) : h.startsWith('#' + a.dataset.t)));
  const qi = $('#q'); if (qi) qi.oninput = () => { q = qi.value.trim(); const pos = qi.selectionStart; render(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); };
}
function start() { if (!D) return setup(); render(); }
window.addEventListener('hashchange', () => { if (sheet.classList.contains('open')) { sheet.classList.remove('open'); sheetCtx = null; } render(); });
sheet.addEventListener('click', e => { if (e.target === sheet && sheetCtx?.type !== 'pw') closeSheet(); });

/* ---------- 파일 ---------- */
let photoFor = null, fileMode = 'import';
function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' })); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
$('#photoIn').onchange = e => {
  const f = e.target.files[0]; if (!f || !photoFor) return;
  const img = new Image();
  img.onload = () => { const c = document.createElement('canvas'), Z = 320, r = Math.max(Z / img.width, Z / img.height); c.width = c.height = Z; c.getContext('2d').drawImage(img, (Z - img.width * r) / 2, (Z - img.height * r) / 2, img.width * r, img.height * r); const h = H(photoFor); h.photo = c.toDataURL('image/jpeg', .78); touch(h); save(); render(); toast('사진을 넣었어요'); URL.revokeObjectURL(img.src); };
  img.src = URL.createObjectURL(f); e.target.value = '';
};
$('#fileIn').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  let text = await f.text(), incoming;
  try {
    const j = JSON.parse(text);
    if (j.app === 'mok' && j.ct) { const pw = await askPassword('백업 파일 비밀번호', false); if (!pw) return; incoming = await decryptObj(text, pw); }
    else incoming = j;
    if (!incoming.people || !incoming.households) throw new Error('form');
  } catch (err) { toast(err?.name === 'OperationError' ? '비밀번호가 맞지 않아요' : '목 관리 파일이 아니에요'); return; }
  incoming = normalize(incoming); text = null;
  if (!D || !D.people.length) { D = incoming; toast('불러왔어요'); }
  else { const [m, n] = merge(D, incoming); D = m; toast(`합쳤어요 · 바뀐 항목 ${n}개`); }
  save(); if (!unlocked) return; location.hash = '#home'; render();
};

/* ---------- 버튼 ---------- */
document.addEventListener('click', async e => {
  if (e.target.closest('#lock')) return;
  const t = e.target.closest('button,a'); if (!t) return;
  if (t.dataset.go) { e.preventDefault(); location.hash = t.dataset.go; return; }
  if (t.dataset.p) { person(t.dataset.p); return; }
  const a = t.dataset.a; if (!a) return;
  if (t.tagName === 'A') e.preventDefault();
  const id = t.dataset.id;
  const p = sheetCtx?.type === 'person' ? P(sheetCtx.id) : null;
  switch (a) {
    case 'import': $('#fileIn').click(); break;
    case 'calPrev': calM--; if (calM < 0) { calM = 11; calY--; } calSel = 0; render(); break;
    case 'calNext': calM++; if (calM > 11) { calM = 0; calY++; } calSel = 0; render(); break;
    case 'calDay': calSel = calSel === +id ? 0 : +id; render(); break;
    case 'moveP': moveSheet(id); break;
    case 'doMove': { const x = P(sheetCtx.id), to = t.dataset.v, from = x.soon.map(o => D.soons.find(z => z.id === o)?.name).filter(Boolean).join(', ') || '없음';
      x.soon = to ? [to] : []; x.log.push({ d: today(), t: `순 이동: ${from} → ${to ? D.soons.find(z => z.id === to).name : '없음'}` }); touch(x); syncHids(); save(); toast('순을 옮겼어요'); person(x.id); break; }
    case 'addToSoon': addToSoonSheet(+id); break;
    case 'pickAdd': { const x = P(id), s = D.soons[sheetCtx.soon]; if (!x.soon.includes(s.id)) { x.soon.push(s.id); x.log.push({ d: today(), t: `순 추가: ${s.name}` }); touch(x); syncHids(); save(); } toast(x.name + ' 님을 ' + s.name + '에 넣었어요'); addToSoonSheet(sheetCtx.soon, $('#addQ')?.value || ''); break; }
    case 'startBlank': D = blank(); save(); render(); break;
    case 'photo': photoFor = id; $('#photoIn').click(); break;
    case 'ok': { const x = P(id); x.last = today(); x.log.push({ d: today(), t: '확인함' }); touch(x); save(); render(); toast(x.name + ' 확인함'); break; }
    case 'st': if (p && p.status !== t.dataset.v) { p.log.push({ d: today(), t: `상태: ${p.status} → ${t.dataset.v}` }); p.status = t.dataset.v; touch(p); saveNote(); save(); person(p.id); } break;
    case 'addLog': if (p) { const v = $('#lg').value.trim(); if (!v) return; p.log.push({ d: today(), t: v }); p.last = today(); touch(p); saveNote(); save(); person(p.id); toast('기록했어요'); } break;
    case 'close': closeSheet(); break;
    case 'editP': saveNote(); editPerson(id); break;
    case 'back2p': person(id); break;
    case 'savePerson': {
      const name = $('#eName').value.trim(); if (!name) return toast('이름을 적어 주세요');
      let x = id ? P(id) : null;
      if (!x) { x = { id: uid('p'), hid: t.dataset.h, status: '확인 전', last: '', note: '', log: [], active: true, mark: false }; D.people.push(x); }
      Object.assign(x, { name, rel: $('#eRel').value.trim(), birth: $('#eBirth').value.trim(), phone: $('#ePhone').value.trim(), role: $('#eRole').value.trim(), sg: $('#eSg').value.trim(), soon: [...document.querySelectorAll('input[name=eSoon]:checked')].map(i => i.value) });
      syncHids();
      touch(x); save(); toast('저장했어요'); person(x.id); break;
    }
    case 'removeP': { const x = P(id), why = $('#eWhy').value; if (!confirmText(`${x.name} 님을 "${why}"(으)로 명단에서 뺄까요?`)) return; x.active = false; touch(x); syncHids(); D.removed.push({ date: today(), soon: x.soon.map(s => D.soons.find(o => o.id === s)?.name).filter(Boolean).join(', '), name: x.name, rel: `${headName(H(x.hid))} 가정 · ${x.rel}`, why }); save(); closeSheet(); toast('변동 내역으로 옮겼어요'); break; }
    case 'editH': editHouse(id); break;
    case 'addH': editHouse('', id); break;
    case 'addMember': editPerson('', id); break;
    case 'delPhoto': { const h = H(id); h.photo = ''; touch(h); save(); toast('사진을 지웠어요'); editHouse(id); break; }
    case 'saveHouse': {
      let h = id ? H(id) : null;
      if (!h) {
        const nm = $('#nName').value.trim(); if (!nm) return toast('대표 이름을 적어 주세요');
        h = { id: uid('h'), photo: '' }; D.households.push(h);
        const s = D.soons[+t.dataset.s];
        D.people.push({ id: uid('p'), hid: h.id, rel: $('#nRel').value.trim() || '본인', name: nm, birth: '', role: '', sg: '', phone: $('#nPhone').value.trim(), soon: s ? [s.id] : [], status: '확인 전', last: '', note: '', log: [], active: true, u: now() });
        if (s) { s.hids.push(h.id); touch(s); }
      }
      Object.assign(h, { addr: $('#hAddr').value.trim(), reg: $('#hReg').value.trim(), memo: $('#hMemo').value.trim() }); touch(h); save(); closeSheet(); toast('저장했어요'); break;
    }
    case 'addSoon': editSoon(''); break;
    case 'editSoon': editSoon(+id); break;
    case 'saveSoon': {
      const name = $('#sName').value.trim(); if (!name) return toast('순 이름을 적어 주세요');
      const s = id === '' ? (D.soons.push({ id: uid('s'), hids: [] }), D.soons.at(-1)) : D.soons[+id];
      Object.assign(s, { name, leader: $('#sLead').value.trim(), phone: $('#sPhone').value.trim() }); touch(s); save(); closeSheet(); break;
    }
    case 'print': buildPrint($('#bkSel').value, $('#bkPhoto').checked, $('#bkMemo').checked, $('#bkPray').checked); setTimeout(() => window.print(), 100); break;
    case 'backup': {
      const pw = await askPassword('백업 비밀번호 정하기', true); if (!pw) return;
      toast('백업 파일을 만드는 중…');
      const text = await encryptObj(D, pw);
      const d = new Date(), stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
      download(`mok-backup-${stamp}.mokb`, text); S.lastBackup = now(); await saveS(); render(); toast('백업 파일을 저장했어요'); break;
    }
    case 'saveMok': D.mok = $('#mokName').value.trim() || D.mok; D.mokja = $('#mokJa').value.trim(); D.metaU = now(); save(); toast('저장했어요'); render(); break;
    case 'addSt': { const v = $('#newSt').value.trim(); if (v && !D.statuses.includes(v)) { D.statuses.push(v); save(); render(); } break; }
    case 'delSt': { const s = D.statuses[+id]; if (people().some(x => x.status === s)) return toast('이 상태인 분이 있어 지울 수 없어요'); D.statuses.splice(+id, 1); save(); render(); break; }
    case 'lockNow': unlocked = false; lockScreen('unlock'); break;
    case 'changePin': unlocked = false; lockScreen('set1'); break;
    case 'wipe': if (confirmText('이 기기의 명부·사진·기록을 모두 지울까요? 백업 파일이 없으면 되돌릴 수 없어요.') && confirmText('정말 지울까요?')) { await kvDel('data'); D = null; location.hash = ''; setup(); } break;
  }
});

/* ---------- 시작 ---------- */
(async () => {
  try { D = await kvGet('data') || null; S = await kvGet('settings') || {}; }
  catch (e) { app.innerHTML = '<div class="setup"><h1>저장 공간을 열 수 없어요</h1><p class="sub">브라우저의 비공개(시크릿) 창이 아닌 일반 창에서 열어 주세요.</p></div>'; return; }
  if (D) normalize(D);
  lockScreen(S.pin ? 'unlock' : 'set1');
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
})();
}
