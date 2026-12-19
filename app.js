(() => {
'use strict';

const KEY = 'mufradat.v1';
const INTERVALS = { 1: 2, 2: 5, 3: 10, 4: 21, 5: 45 }; // days until next review, by box
const DAILY_REVIEW_CAP = 20;
// Address of the Cloudflare Worker in push-worker/ (no trailing slash). Empty = reminders not set up yet.
const PUSH_SERVER = 'https://mufradat-push.s2ibnzahar.workers.dev';

let WORDS = [];
let META = {};
let state = loadState();
const push = { status: 'unknown', busy: false, vapid: null, note: '' };
const SYNC_KEY_STORE = 'mufradat.syncKey';
const sync = { key: loadSyncKey(), timer: null, last: null, error: '', showKey: false, note: '' };
const ui = { tab: 'today', focusId: null, revealed: false, flipped: {}, showTr: {}, detailId: null, search: '', track: 'all', group: false, msg: '' };

/* ---------- storage ---------- */
function defaultSettings() { return { testMode: true, reverse: false, dayOffset: 0 }; }

function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && typeof s.progress === 'object' && s.progress) {
      s.settings = Object.assign(defaultSettings(), s.settings || {});
      return s;
    }
  } catch (e) { /* fall through */ }
  return { settings: defaultSettings(), progress: {} };
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (e) { ui.msg = 'Could not save progress: storage is unavailable.'; }
  scheduleSync();
}

/* ---------- backup to your Cloudflare Worker (also feeds the widget and the 8:30 notification) ---------- */
function loadSyncKey() {
  try {
    let k = localStorage.getItem('mufradat.syncKey');
    if (!k) {
      const b = crypto.getRandomValues(new Uint8Array(24));
      k = btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      localStorage.setItem('mufradat.syncKey', k);
    }
    return k;
  } catch (e) { return null; }
}
function scheduleSync(delay) {
  if (!PUSH_SERVER || !sync.key) return;
  clearTimeout(sync.timer);
  sync.timer = setTimeout(syncNow, delay == null ? 1500 : delay);
}
function syncNow() {
  return fetch(PUSH_SERVER + '/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: sync.key, state }) })
    .then((r) => r.json().then((j) => { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; }))
    .then((j) => { sync.last = j.updated; sync.error = ''; })
    .catch((err) => { sync.error = String(err && err.message || err); })
    .then(() => { if (ui.tab === 'learned' && !ui.detailId) { const el = document.getElementById('syncstatus'); if (el) el.textContent = syncStatusText(); } });
}
function syncStatusText() {
  if (sync.error) return 'Not backed up: ' + sync.error + '. It will try again next time.';
  if (!sync.last) return 'Backing up…';
  const d = new Date(sync.last);
  return 'Backed up at ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' ✓';
}
function backupHtml() {
  if (!PUSH_SERVER || !sync.key) return '';
  const shown = sync.showKey ? sync.key : sync.key.slice(0, 4) + '•••••••••••••' + sync.key.slice(-4);
  return '<section class="card backup"><h3>Backup and widget key</h3>' +
    '<p class="sub" id="syncstatus">' + esc(syncStatusText()) + '</p>' +
    '<div class="keybox"><code>' + esc(shown) + '</code><button class="link" data-action="showkey">' + (sync.showKey ? 'Hide' : 'Show') + '</button></div>' +
    '<p class="sub">Keep this key in your password manager. It restores your progress on a new phone and connects the Home Screen widget.</p>' +
    '<button class="btn" data-action="copykey">Copy key</button>' +
    '<button class="btn" data-action="restore">Restore from backup</button>' +
    (sync.note ? '<p class="note">' + esc(sync.note) + '</p>' : '') + '</section>';
}
function copyKey() {
  const done = () => { sync.note = 'Key copied.'; render(); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(sync.key).then(done, () => { sync.showKey = true; sync.note = 'Could not copy. Select the key above and copy it.'; render(); });
  else { sync.showKey = true; sync.note = 'Select the key above and copy it.'; render(); }
}
function restoreBackup() {
  const k = (prompt('Paste your backup key') || '').trim();
  if (!k) return;
  sync.note = 'Looking for your backup…'; render();
  fetch(PUSH_SERVER + '/progress?key=' + encodeURIComponent(k))
    .then((r) => r.json().then((j) => { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; }))
    .then((rec) => {
      const n = Object.keys(rec.state.progress || {}).length;
      if (!confirm('Replace the progress on this device with the backup from ' + new Date(rec.updated).toLocaleString() + ' (' + n + (n === 1 ? ' word' : ' words') + ' learned)?')) { sync.note = ''; return; }
      state.progress = rec.state.progress || {};
      state.settings = Object.assign(defaultSettings(), rec.state.settings || {});
      sync.key = k;
      try { localStorage.setItem(SYNC_KEY_STORE, k); } catch (e) { /* ignore */ }
      ui.focusId = null;
      save();
      refreshPush();
      sync.note = 'Restored ' + n + (n === 1 ? ' word' : ' words') + '. Welcome back!';
    })
    .catch((err) => { sync.note = 'Could not restore: ' + (err && err.message || err); })
    .then(() => render());
}

/* ---------- dates ---------- */
const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
function today() {
  const d = new Date();
  d.setDate(d.getDate() + (state.settings.dayOffset || 0));
  return fmt(d);
}
function addDays(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  return fmt(new Date(y, m - 1, d + n));
}

/* ---------- helpers ---------- */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const arDigits = (n) => String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
function stripArabic(t) {
  return String(t || '')
    .replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/g, '')
    .replace(/[ٱأإآ]/g, 'ا');
}
// Lower-case, drop Arabic diacritics and Latin accents so "sarab" finds "sarāb".
function plain(t) {
  return stripArabic(t).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[ʿʾ'’]/g, '').toLowerCase();
}
function hl(text, mark) {
  if (!mark) return esc(text);
  const i = text.indexOf(mark);
  if (i < 0) return esc(text);
  return esc(text.slice(0, i)) + '<mark>' + esc(mark) + '</mark>' + esc(text.slice(i + mark.length));
}
const byId = (id) => WORDS.find((w) => w.id === id);
function visible() {
  return WORDS.filter((w) => state.settings.testMode || w.verified).sort((a, b) => a.order - b.order);
}

/* ---------- learning logic ---------- */
function todayWord() {
  if (ui.focusId) { const f = byId(ui.focusId); if (f) return f; }
  const t = today();
  const vis = visible();
  const learnedToday = vis.filter((w) => state.progress[w.id] && state.progress[w.id].learnedOn === t).pop();
  if (learnedToday) return learnedToday;
  return vis.find((w) => !state.progress[w.id]) || null;
}

function learn(id) {
  if (state.progress[id]) return;
  const t = today();
  state.progress[id] = { learnedOn: t, revisitShownOn: null, box: 1, nextReview: addDays(t, INTERVALS[1]), history: [] };
  save();
}

function revisitDue() {
  const t = today();
  return Object.entries(state.progress)
    .filter(([id, p]) => p.learnedOn < t && !p.revisitShownOn && byId(id))
    .sort((a, b) => (a[1].learnedOn < b[1].learnedOn ? -1 : 1))[0];
}

function dueList() {
  const t = today();
  return Object.entries(state.progress)
    .filter(([id, p]) => p.nextReview <= t && byId(id))
    .sort((a, b) => {
      if (a[1].nextReview !== b[1].nextReview) return a[1].nextReview < b[1].nextReview ? -1 : 1;
      return byId(a[0]).order - byId(b[0]).order;
    })
    .map(([id]) => byId(id));
}

function reviewedToday() {
  const t = today();
  let n = 0;
  Object.values(state.progress).forEach((p) => (p.history || []).forEach((h) => { if (h.date === t) n++; }));
  return n;
}

function nextBox(box, grade) {
  if (grade === 'again') return 1;
  if (grade === 'hard') return box;
  if (grade === 'good') return Math.min(5, box + 1);
  return Math.min(5, box + 2);
}

function grade(id, g) {
  const p = state.progress[id];
  if (!p) return;
  const nb = nextBox(p.box || 1, g);
  p.box = nb;
  p.nextReview = addDays(today(), INTERVALS[nb]);
  (p.history = p.history || []).push({ date: today(), grade: g });
  ui.revealed = false;
  save();
}

function streak() {
  const days = new Set();
  Object.values(state.progress).forEach((p) => {
    if (p.learnedOn) days.add(p.learnedOn);
    if (p.revisitShownOn) days.add(p.revisitShownOn);
    (p.history || []).forEach((h) => days.add(h.date));
  });
  let d = today();
  if (!days.has(d)) d = addDays(d, -1);
  let n = 0;
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

/* ---------- look and feel ---------- */
const TRACK_LABEL = { quranic: 'Quranic', islamic: 'Islamic', msa: 'General MSA' };
const trackOf = (w) => (TRACK_LABEL[w.track] ? w.track : 'msa');
const chip = (w) => '<span class="chip track">' + TRACK_LABEL[trackOf(w)] + '</span>';

function flipCard(w, key, front, back, flipped) {
  return '<section class="flip t-' + trackOf(w) + (flipped ? ' flipped' : '') + '" data-action="flip" data-key="' + key + '">' +
    '<div class="flip-inner"><div class="face front">' + front + '</div><div class="face back">' + back + '</div></div></section>';
}

function progressBar() {
  const vis = visible();
  const total = vis.length;
  const done = vis.filter((w) => state.progress[w.id]).length;
  const pct = total ? Math.round((done * 100) / total) : 0;
  return '<div class="progress" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100">' +
    '<div class="pbar"><span style="width:' + pct + '%"></span></div>' +
    '<div class="plabel"><b>' + pct + '%</b> · ' + done + ' of ' + total + ' words</div></div>';
}

function greeting() {
  const hr = new Date().getHours();
  const g = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  const n = streak();
  return '<div class="hello"><span>' + g + '</span>' + (n ? '<span class="chip fire">🔥 ' + n + '-day streak</span>' : '') + '</div>';
}

function activity() {
  const m = {};
  const add = (d) => { if (d) m[d] = (m[d] || 0) + 1; };
  Object.values(state.progress).forEach((p) => { add(p.learnedOn); add(p.revisitShownOn); (p.history || []).forEach((h) => add(h.date)); });
  return m;
}

function calendarHtml() {
  const m = activity();
  const t = today();
  const [y, mo, d] = t.split('-').map(Number);
  const dow = (new Date(y, mo - 1, d).getDay() + 6) % 7; // Monday = 0
  const start = addDays(t, -dow - 7 * 11);
  let cols = '';
  let days = 0;
  for (let c = 0; c < 12; c++) {
    cols += '<div class="wk">';
    for (let r = 0; r < 7; r++) {
      const day = addDays(start, c * 7 + r);
      const n = m[day] || 0;
      if (n) days++;
      const lvl = day > t ? 'f' : n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4;
      cols += '<i class="l' + lvl + (day === t ? ' today' : '') + '" title="' + day + ': ' + n + '"></i>';
    }
    cols += '</div>';
  }
  return '<section class="card cal"><div class="cal-head"><h3>Last 12 weeks</h3><span>' + days + ' study day' + (days === 1 ? '' : 's') + '</span></div>' +
    '<div class="cal-grid"><div class="wk dlab"><i>M</i><i></i><i>W</i><i></i><i>F</i><i></i><i></i></div>' + cols + '</div>' +
    '<div class="legend">Less <i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i> More</div></section>';
}

function confetti() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#2e8b6a', '#f2b134', '#ef7a5f', '#3a78c2', '#a77bd8'];
  const box = document.createElement('div');
  box.className = 'confetti';
  document.body.appendChild(box);
  const h = window.innerHeight;
  for (let i = 0; i < 80; i++) {
    const s = document.createElement('span');
    s.style.background = colors[i % colors.length];
    s.style.left = Math.random() * 100 + 'vw';
    if (i % 3 === 0) s.style.borderRadius = '50%';
    box.appendChild(s);
    const dx = (Math.random() - 0.5) * 200;
    s.animate([
      { transform: 'translate(0,-20px) rotate(0deg)', opacity: 1 },
      { transform: 'translate(' + dx + 'px,' + h * 0.95 + 'px) rotate(' + Math.random() * 720 + 'deg)', opacity: 0 },
    ], { duration: 1300 + Math.random() * 900, delay: Math.random() * 250, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'forwards' });
  }
  setTimeout(() => box.remove(), 2800);
}

/* ---------- views ---------- */
function passageHtml(w, ps, title) {
  const key = w.id + ':' + ps.use;
  let h = '<div class="sec"><h3>' + esc(title) + '</h3><div class="src">' + esc(ps.ref) + '</div>';
  ps.items.forEach((it) => {
    h += '<div class="pv"><div class="ar verse" lang="ar" dir="rtl">' + hl(it.text, it.n === ps.focus ? ps.mark : null) +
      ' <span class="vn">﴿' + arDigits(it.n) + '﴾</span></div>' +
      (ui.showTr[key] ? '<div class="tr"><b>' + it.n + '</b> ' + esc(it.translation) + '</div>' : '') + '</div>';
  });
  h += '<button class="link" data-action="tr" data-key="' + key + '">' + (ui.showTr[key] ? 'Hide' : 'Show') + ' translation</button></div>';
  return h;
}

function wordCard(w, opts) {
  opts = opts || {};
  const p = state.progress[w.id];
  let h = '<section class="card word t-' + trackOf(w) + '">' + '<div class="chip-row">' + chip(w) + '</div>' +
    '<div class="ar big" lang="ar" dir="rtl">' + esc(w.arabic) + '</div>' +
    '<div class="translit">' + esc(w.transliteration) + '</div>' +
    '<div class="meta">' + esc(w.pos) + ' · root <span class="ar inline" lang="ar" dir="rtl">' + esc(w.root) + '</span>' +
    (w.forms && w.forms.plural ? ' · plural <span class="ar inline" lang="ar" dir="rtl">' + esc(w.forms.plural) + '</span>' : '') + '</div>' +
    '<div class="meaning">' + esc(w.meaning_en) + '</div>';
  if (!w.verified) h += '<div class="src" style="text-align:center;margin-top:6px">Draft: meaning not yet reviewed</div>';
  if (opts.detail && p) h += '<div class="src" style="text-align:center;margin-top:6px">Learned on ' + esc(p.learnedOn) + ' · box ' + p.box + ' · next review ' + esc(p.nextReview) + '</div>';
  return h + detailsHtml(w) + '</section>';
}

function detailsHtml(w) {
  let h = '';
  if (w.definition_ar) h += '<div class="sec"><h3>Definition</h3><div class="ar verse" lang="ar" dir="rtl">' + esc(w.definition_ar) + '</div></div>';
  (w.examples || []).forEach((e, i) => {
    const key = w.id + ':ex' + i;
    h += '<div class="sec"><h3>Example</h3><div class="ar verse" lang="ar" dir="rtl">' + hl(e.text, e.mark) + '</div>' +
      '<div class="src">' + (e.kind === 'authentic' ? 'From the Quran' : 'Example') + (e.ref ? ' · ' + esc(e.ref) : '') + '</div>' +
      '<button class="link" data-action="tr" data-key="' + key + '">' + (ui.showTr[key] ? 'Hide' : 'Show') + ' translation</button>' +
      (ui.showTr[key] ? '<div class="tr">' + esc(e.translation) + '</div>' : '') + '</div>';
  });
  const intro = (w.passages || []).find((x) => x.use === 'intro');
  if (intro) h += passageHtml(w, intro, 'In context');
  if (w.root_family && w.root_family.length) {
    h += '<div class="sec"><h3>Root family · <span class="ar inline" lang="ar" dir="rtl">' + esc(w.root) + '</span></h3><ul class="family">' +
      w.root_family.slice(0, 5).map((f) => {
        const known = f.id && state.progress[f.id];
        return '<li' + (known ? ' data-action="open" data-id="' + esc(f.id) + '" class="known"' : '') + '>' +
          '<span class="ar" lang="ar" dir="rtl">' + esc(f.arabic) + '</span>' +
          '<span class="fam-text"><span><b>' + esc(f.transliteration) + '</b> · ' + esc(f.gloss) + '</span><small>' + esc(f.form) + ' · Quran ' + esc(f.ref) + '</small></span></li>';
      }).join('') + '</ul></div>';
  }
  if (w.also_in && w.also_in.length) {
    h += '<div class="sec"><h3>Also in the Quran</h3><p class="also">' + w.also_in.map((r) => '<span class="chip">' + esc(r) + '</span>').join(' ') + '</p></div>';
  }
  return h;
}

function todayFlip(w) {
  const front = '<div class="chip-row">' + chip(w) + '</div>' +
    '<div class="ar big" lang="ar" dir="rtl">' + esc(w.arabic) + '</div>' +
    '<div class="translit">' + esc(w.transliteration) + '</div>' +
    '<div class="hint">Tap to see the meaning</div>';
  const back = '<div class="chip-row">' + chip(w) + '</div>' +
    '<div class="ar mid" lang="ar" dir="rtl">' + esc(w.arabic) + '</div>' +
    '<div class="meaning big">' + esc(w.meaning_en) + '</div>' +
    '<div class="meta">' + esc(w.pos) + ' · root <span class="ar inline" lang="ar" dir="rtl">' + esc(w.root) + '</span>' +
    (w.forms && w.forms.plural ? ' · plural <span class="ar inline" lang="ar" dir="rtl">' + esc(w.forms.plural) + '</span>' : '') + '</div>' +
    (w.verified ? '' : '<div class="src center">Draft: meaning not yet reviewed</div>') +
    '<div class="hint">Tap to flip back</div>';
  return flipCard(w, w.id, front, back, !!ui.flipped[w.id]);
}

function revisitCard() {
  const r = revisitDue();
  if (!r) return '';
  const w = byId(r[0]);
  const ps = (w.passages || []).find((x) => x.use === 'revisit');
  if (!ps) return '';
  return '<section class="card"><h2>Revisit</h2>' +
    '<div class="sub">You learned <span class="ar inline" lang="ar" dir="rtl">' + esc(w.arabic) + '</span> (' + esc(w.meaning_en) + ') on ' + esc(r[1].learnedOn) + '. Here it is again in a new passage.</div>' +
    passageHtml(w, ps, 'Passage') +
    '<button class="btn" data-action="revisited" data-id="' + w.id + '">Done</button></section>';
}

function renderToday() {
  const w = todayWord();
  let h = progressBar() + greeting();
  if (!w) {
    h += '<section class="card celebrate"><div class="emoji">🏆</div><h2>You finished the list!</h2><p>Every word is learned. Ask for a new batch of words to keep going.</p></section>';
  } else {
    const p = state.progress[w.id];
    h += '<div class="label">' + (p ? 'Today\'s word' : 'Your word for today') + '</div>' + todayFlip(w);
    if (!p) {
      h += '<button class="btn primary big" data-action="learn" data-id="' + w.id + '">I\'ve learned this ✨</button>';
    } else {
      const n = Object.keys(state.progress).filter(byId).length;
      h += '<section class="card celebrate"><div class="emoji">🎉</div><h2>Masha\'Allah!</h2><p>That\'s word number ' + n + '. Come back tomorrow for a new one.</p>' +
        (state.settings.testMode ? '<button class="btn" data-action="another">Teach another word now (test)</button>' : '') + '</section>';
    }
    const det = detailsHtml(w);
    if (det) h += '<section class="card details t-' + trackOf(w) + '"><h2>See it in use</h2>' + det + '</section>';
  }
  return h + revisitCard();
}

function renderLearned() {
  const learned = Object.keys(state.progress).filter(byId).length;
  const s = state.settings;
  let h = '<div class="stats">' +
    '<div class="stat"><em>📚</em><b>' + learned + '</b><span>learned</span></div>' +
    '<div class="stat"><em>🔥</em><b>' + streak() + '</b><span>day streak</span></div>' +
    '<div class="stat"><em>🔁</em><b>' + dueList().length + '</b><span>due</span></div></div>' +
    calendarHtml() +
    '<div class="controls"><input type="search" id="search" placeholder="Search word, meaning or root" value="' + esc(ui.search) + '" aria-label="Search">' +
    '<select id="track" aria-label="Track"><option value="all">All tracks</option>' +
    ['quranic', 'islamic', 'msa'].map((t) => '<option value="' + t + '"' + (ui.track === t ? ' selected' : '') + '>' + ({ quranic: 'Quranic', islamic: 'Islamic', msa: 'General MSA' }[t]) + '</option>').join('') +
    '</select><label class="chk"><input type="checkbox" id="group"' + (ui.group ? ' checked' : '') + '> Group by root</label></div>' +
    '<div id="learned-list">' + learnedListHtml() + '</div>' +
    reminderHtml() +
    backupHtml() +
    '<details class="settings"><summary>Settings and backup</summary>' +
    '<button class="btn" data-action="export">Export progress</button>' +
    '<button class="btn" data-action="import">Import progress</button>' +
    '<input type="file" id="importfile" accept="application/json,.json" hidden>' +
    '<label class="chk"><input type="checkbox" id="testmode"' + (s.testMode ? ' checked' : '') + '> Test mode (shows unreviewed words and test tools)</label>';
  if (s.testMode) {
    h += '<button class="btn" data-action="skipday">Skip ahead one day (test)' + (s.dayOffset ? ' · now +' + s.dayOffset : '') + '</button>';
    if (s.dayOffset) h += '<button class="btn" data-action="resetday">Back to the real date</button>';
  }
  h += '<button class="btn" data-action="resetall">Reset all progress</button>' +
    '</details>' +
    '<p class="credit">' + esc(META.quran_text || '') + '</p>';
  return h;
}

/* ---------- daily reminder (web push) ---------- */
function isStandalone() {
  return window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}
function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}
function b64ToBytes(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function postPush(path, body) {
  return fetch(PUSH_SERVER + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then((r) => r.json().then((j) => { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; }));
}

function reminderHtml() {
  let h = '<section class="card reminder"><h3>Daily reminder</h3>';
  if (!PUSH_SERVER) {
    h += '<p class="empty">The reminder server is not set up yet.</p>';
  } else if (!pushSupported() || !isStandalone()) {
    h += '<p class="empty">Open Mufradat from its Home Screen icon to turn on the 8:30 AM reminder. (Add it with Share › Add to Home Screen in Safari. Needs iOS 16.4 or later.)</p>';
  } else if (Notification.permission === 'denied') {
    h += '<p class="empty">Notifications are blocked. Turn them on in iPhone Settings › Notifications › Mufradat, then come back here.</p>';
  } else if (push.status === 'on') {
    h += '<p>On · every day at 8:30 AM on this device.</p>' +
      '<button class="btn" data-action="pushtest"' + (push.busy ? ' disabled' : '') + '>Send a test notification</button>' +
      '<button class="btn" data-action="pushoff"' + (push.busy ? ' disabled' : '') + '>Turn off</button>';
  } else {
    h += '<p>Get a notification at 8:30 AM every day so you don\'t forget today\'s word.</p>' +
      '<button class="btn primary" data-action="pushon"' + (push.busy ? ' disabled' : '') + '>Turn on daily reminder</button>';
  }
  if (push.note) h += '<p class="note">' + esc(push.note) + '</p>';
  return h + '</section>';
}

function refreshPush() {
  if (!PUSH_SERVER || !pushSupported()) return;
  if (!push.vapid) {
    fetch(PUSH_SERVER + '/vapid').then((r) => r.json()).then((j) => { push.vapid = j.publicKey; }).catch(() => {});
  }
  navigator.serviceWorker.ready
    .then((reg) => reg.pushManager.getSubscription())
    .then((sub) => {
      const was = push.status;
      push.status = sub ? 'on' : 'off';
      if (sub) postPush('/subscribe', { subscription: sub.toJSON(), key: sync.key }).catch(() => {}); // keep the server's copy fresh
      if (was !== push.status && ui.tab === 'learned') render();
    })
    .catch(() => {});
}

function pushOn() {
  push.busy = true; push.note = ''; render();
  // Ask for permission straight away: iOS only allows it right after a tap.
  Notification.requestPermission()
    .then((perm) => {
      if (perm !== 'granted') throw new Error('Notifications were not allowed.');
      const key = push.vapid
        ? Promise.resolve(push.vapid)
        : fetch(PUSH_SERVER + '/vapid').then((r) => r.json()).then((j) => (push.vapid = j.publicKey));
      return Promise.all([navigator.serviceWorker.ready, key]);
    })
    .then(([reg, key]) => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }))
    .then((sub) => postPush('/subscribe', { subscription: sub.toJSON(), key: sync.key }))
    .then(() => { push.status = 'on'; push.note = 'Reminder is on. Tap "Send a test notification" to check it works.'; })
    .catch((err) => { push.note = 'Could not turn on the reminder: ' + (err && err.message || err); })
    .then(() => { push.busy = false; render(); });
}

function pushOff() {
  push.busy = true; push.note = ''; render();
  navigator.serviceWorker.ready
    .then((reg) => reg.pushManager.getSubscription())
    .then((sub) => {
      if (!sub) return;
      const endpoint = sub.endpoint;
      return sub.unsubscribe().then(() => postPush('/unsubscribe', { endpoint }).catch(() => {}));
    })
    .then(() => { push.status = 'off'; push.note = 'Reminder is off on this device.'; })
    .catch((err) => { push.note = 'Could not turn off the reminder: ' + (err && err.message || err); })
    .then(() => { push.busy = false; render(); });
}

function pushTest() {
  push.busy = true; push.note = ''; render();
  navigator.serviceWorker.ready
    .then((reg) => reg.pushManager.getSubscription())
    .then((sub) => {
      if (!sub) throw new Error('This device is not subscribed. Turn the reminder on again.');
      return postPush('/test', { endpoint: sub.endpoint });
    })
    .then((r) => { push.note = r.ok ? 'Test sent. It should arrive in a few seconds.' : 'The push service answered ' + r.status + '.'; })
    .catch((err) => { push.note = 'Test failed: ' + (err && err.message || err); })
    .then(() => { push.busy = false; render(); });
}

function learnedListHtml() {
  let items = Object.entries(state.progress).map(([id, p]) => ({ w: byId(id), p })).filter((x) => x.w);
  const q = plain(ui.search).trim();
  if (q) {
    items = items.filter(({ w }) => plain(w.arabic + ' ' + w.transliteration + ' ' + w.meaning_en + ' ' + String(w.root).replace(/-/g, '')).includes(q.replace(/-/g, '')));
  }
  if (ui.track !== 'all') items = items.filter(({ w }) => w.track === ui.track);
  if (!items.length) return '<p class="empty">' + (Object.keys(state.progress).length ? 'No words match.' : 'No words learned yet. Learn today\'s word on the Today tab.') + '</p>';
  items.sort((a, b) => (a.p.learnedOn === b.p.learnedOn ? b.w.order - a.w.order : a.p.learnedOn < b.p.learnedOn ? 1 : -1));
  const row = ({ w }) => '<button class="row t-' + trackOf(w) + '" data-action="open" data-id="' + w.id + '"><span class="ar" lang="ar" dir="rtl">' + esc(w.arabic) + '</span>' +
    '<span class="info"><b>' + esc(w.transliteration) + '</b><span>' + esc(w.meaning_en) + '</span></span></button>';
  if (!ui.group) return items.map(row).join('');
  const groups = {};
  items.forEach((x) => { (groups[x.w.root] = groups[x.w.root] || []).push(x); });
  return Object.keys(groups).map((r) => '<div class="group">Root: <span class="ar inline" lang="ar" dir="rtl">' + esc(r) + '</span></div>' + groups[r].map(row).join('')).join('');
}

function renderReview() {
  const s = state.settings;
  const due = dueList();
  const done = reviewedToday();
  const left = Math.max(0, DAILY_REVIEW_CAP - done);
  let h = '<div class="stats"><div class="stat"><b>' + due.length + '</b><span>due</span></div>' +
    '<div class="stat"><b>' + done + '/' + DAILY_REVIEW_CAP + '</b><span>reviewed today</span></div></div>' +
    '<div class="controls"><label class="chk"><input type="checkbox" id="reverse"' + (s.reverse ? ' checked' : '') + '> Reverse: show the meaning, recall the Arabic</label></div>';
  if (!due.length) {
    const t = today();
    const upcoming = Object.values(state.progress).map((p) => p.nextReview).filter((d) => d > t).sort()[0];
    return h + '<section class="card celebrate"><div class="emoji">✨</div><h2>All clear</h2><p>' + (upcoming ? 'Nothing to review right now. Your next review is on ' + esc(upcoming) + '.' : 'Learn a word on the Today tab and it will show up here for review.') + '</p></section>';
  }
  if (!left) return h + '<section class="card celebrate"><div class="emoji">💪</div><h2>Great work today</h2><p>You reached the daily limit of ' + DAILY_REVIEW_CAP + ' reviews. ' + due.length + ' more are waiting for tomorrow.</p></section>';
  const w = due[0];
  const p = state.progress[w.id];
  const front = '<div class="chip-row">' + chip(w) + '<span class="chip">' + due.length + ' to go</span></div>' +
    (s.reverse ? '<div class="meaning big">' + esc(w.meaning_en) + '</div>' : '<div class="ar big" lang="ar" dir="rtl">' + esc(w.arabic) + '</div>') +
    '<div class="hint">' + (s.reverse ? 'Recall the Arabic, then tap' : 'Recall the meaning, then tap') + '</div>';
  let back = '<div class="chip-row">' + chip(w) + '</div>' +
    (s.reverse ? '<div class="ar mid" lang="ar" dir="rtl">' + esc(w.arabic) + '</div><div class="translit">' + esc(w.transliteration) + '</div><div class="meaning">' + esc(w.meaning_en) + '</div>'
      : '<div class="ar mid" lang="ar" dir="rtl">' + esc(w.arabic) + '</div><div class="translit">' + esc(w.transliteration) + '</div><div class="meaning big">' + esc(w.meaning_en) + '</div>') +
    '<div class="meta">root <span class="ar inline" lang="ar" dir="rtl">' + esc(w.root) + '</span></div>';
  const ex = (w.examples || [])[0];
  if (ex) back += '<div class="ex"><div class="ar verse" lang="ar" dir="rtl">' + hl(ex.text, ex.mark) + '</div><div class="src">' + (ex.ref ? esc(ex.ref) : '') + '</div></div>';
  back += '<div class="grades">' +
    ['again', 'hard', 'good', 'easy'].map((g) => '<button class="btn ' + g + '" data-action="grade" data-id="' + w.id + '" data-grade="' + g + '">' + g[0].toUpperCase() + g.slice(1) +
      '<small>' + INTERVALS[nextBox(p.box || 1, g)] + ' days</small></button>').join('') + '</div>';
  h += flipCard(w, 'rev:' + w.id, front, back, ui.revealed);
  return h;
}

function renderTabs() {
  const n = dueList().length;
  const tab = (id, icon, label, badge) => '<button class="tab' + (ui.tab === id ? ' on' : '') + '" data-action="tab" data-tab="' + id + '"><span class="ico">' + icon + '</span>' + label + (badge ? '<span class="badge">' + badge + '</span>' : '') + '</button>';
  return tab('today', '☀️', 'Today') + tab('learned', '📚', 'Learned') + tab('review', '🔁', 'Review', n);
}

function render() {
  const y = window.scrollY;
  const view = document.getElementById('view');
  const body = ui.tab === 'today' ? renderToday() : ui.tab === 'learned' ? renderLearned() : renderReview();
  view.innerHTML = (ui.msg ? '<div class="msg">' + esc(ui.msg) + '</div>' : '') + body;
  document.getElementById('tabs').innerHTML = renderTabs();
  const sheet = document.getElementById('sheet');
  const dw = ui.detailId && byId(ui.detailId);
  if (dw) {
    sheet.hidden = false;
    sheet.innerHTML = '<div class="inner"><button class="btn" data-action="close">Close</button>' + wordCard(dw, { detail: true }) + '</div>';
    document.body.style.overflow = 'hidden';
  } else {
    sheet.hidden = true;
    sheet.innerHTML = '';
    document.body.style.overflow = '';
  }
  window.scrollTo(0, y);
}

/* ---------- backup ---------- */
function exportProgress() {
  const data = { app: 'mufradat', version: 1, exportedAt: new Date().toISOString(), settings: state.settings, progress: state.progress };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'mufradat-progress-' + fmt(new Date()) + '.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function importProgress(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || data.app !== 'mufradat' || typeof data.progress !== 'object' || !data.progress) throw new Error('bad file');
      if (!confirm('Replace the progress on this device with the imported file?')) return;
      state.progress = data.progress;
      if (data.settings) state.settings = Object.assign(defaultSettings(), data.settings);
      ui.msg = '';
      save();
    } catch (e) {
      ui.msg = 'That file is not a Mufradat progress export.';
    }
    render();
  };
  reader.readAsText(file);
}

/* ---------- events ---------- */
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  const id = el.dataset.id;
  switch (a) {
    case 'tab': ui.tab = el.dataset.tab; ui.revealed = false; ui.msg = ''; window.scrollTo(0, 0); break;
    case 'learn': learn(id); render(); confetti(); return;
    case 'flip': {
      const k = el.dataset.key;
      if (k.startsWith('rev:')) ui.revealed = !ui.revealed; else ui.flipped[k] = !ui.flipped[k];
      el.classList.toggle('flipped');
      return;
    }
    case 'another': {
      const next = visible().find((w) => !state.progress[w.id]);
      ui.focusId = next ? next.id : null;
      break;
    }
    case 'revisited': { const p = state.progress[id]; if (p) { p.revisitShownOn = today(); save(); } break; }
    case 'tr': ui.showTr[el.dataset.key] = !ui.showTr[el.dataset.key]; break;
    case 'open': ui.detailId = id; break;
    case 'close': ui.detailId = null; break;
    case 'reveal': ui.revealed = true; break;
    case 'grade': grade(id, el.dataset.grade); break;
    case 'pushon': pushOn(); return;
    case 'showkey': sync.showKey = !sync.showKey; break;
    case 'copykey': copyKey(); return;
    case 'restore': restoreBackup(); return;
    case 'pushoff': pushOff(); return;
    case 'pushtest': pushTest(); return;
    case 'export': exportProgress(); return;
    case 'import': { const f = document.getElementById('importfile'); if (f) f.click(); return; }
    case 'skipday': state.settings.dayOffset = (state.settings.dayOffset || 0) + 1; ui.focusId = null; save(); break;
    case 'resetday': state.settings.dayOffset = 0; ui.focusId = null; save(); break;
    case 'resetall':
      if (confirm('Delete all learning progress on this device? Export first if you want a backup.')) { state.progress = {}; ui.focusId = null; save(); }
      break;
    default: return;
  }
  render();
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'search') {
    ui.search = e.target.value;
    document.getElementById('learned-list').innerHTML = learnedListHtml();
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'track') { ui.track = t.value; render(); }
  else if (t.id === 'group') { ui.group = t.checked; render(); }
  else if (t.id === 'reverse') { state.settings.reverse = t.checked; ui.revealed = false; save(); render(); }
  else if (t.id === 'testmode') { state.settings.testMode = t.checked; ui.focusId = null; save(); render(); }
  else if (t.id === 'importfile' && t.files && t.files[0]) { importProgress(t.files[0]); t.value = ''; }
});

/* ---------- boot ---------- */
fetch('words.json', { cache: 'no-cache' })
  .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
  .then((data) => { WORDS = data.words || []; META = data.meta || {}; render(); scheduleSync(0); })
  .catch(() => {
    document.getElementById('view').innerHTML = '<div class="msg">Could not load words.json. Open the app from a web address (not by double-clicking the file) and check your connection.</div>';
  });

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').then(refreshPush).catch(() => {}));
}

window.__mufradat = { state: () => state, ui, today, grade, learn, dueList, streak, nextBox, INTERVALS }; // for testing
})();
