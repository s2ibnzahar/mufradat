// Mufradat · Home Screen widget for the Scriptable app (medium size).
// Shows today's word from your Mufradat progress. Tapping it opens the app.
//
// 1. Paste your backup key between the quotes below.
//    (In Mufradat: Learned › Backup and widget key › Copy key.)
// 2. Run the script once in Scriptable to see a preview.
// 3. Add a medium Scriptable widget to your Home Screen and choose this script.

const KEY = 'PASTE-YOUR-KEY-HERE';

const SERVER = 'https://mufradat-push.s2ibnzahar.workers.dev';
const APP = 'https://s2ibnzahar.github.io/mufradat/';
const TINT = { quranic: '#2e9b72', islamic: '#e39a2d', msa: '#3c7fd0' };
const TRACK = { quranic: 'Quranic', islamic: 'Islamic', msa: 'General MSA' };

const fm = FileManager.local();
const CACHE = fm.joinPath(fm.documentsDirectory(), 'mufradat-widget.json');

async function load() {
  if (!KEY || KEY.startsWith('PASTE')) return { error: 'Paste your backup key into the script first.' };
  try {
    const req = new Request(SERVER + '/today?key=' + encodeURIComponent(KEY));
    req.timeoutInterval = 10;
    const data = await req.loadJSON();
    if (req.response.statusCode !== 200) throw new Error(data.error || 'HTTP ' + req.response.statusCode);
    fm.writeString(CACHE, JSON.stringify(data));
    return data;
  } catch (e) {
    // Offline or server trouble: show the last word we saw.
    if (fm.fileExists(CACHE)) return JSON.parse(fm.readString(CACHE));
    return { error: String((e && e.message) || e) };
  }
}

// Blend a track colour into the card background so it looks like the app.
function mix(hexA, hexB, t) {
  const a = hexA.match(/\w\w/g).map((x) => parseInt(x, 16));
  const b = hexB.match(/\w\w/g).map((x) => parseInt(x, 16));
  return '#' + a.map((v, i) => Math.round(v * (1 - t) + b[i] * t).toString(16).padStart(2, '0')).join('');
}

function text(stack, value, font, color, lines) {
  const t = stack.addText(value);
  t.font = font;
  t.textColor = color;
  if (lines) t.lineLimit = lines;
  t.minimumScaleFactor = 0.6;
  return t;
}

const d = await load();
const w = new ListWidget();
w.url = APP;
w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);
w.setPadding(14, 16, 14, 16);

const track = (d.word && d.word.track) || 'quranic';
const tint = TINT[track] || TINT.quranic;
const ink = Color.dynamic(new Color('#23302b'), new Color('#e9e3d3'));
const muted = Color.dynamic(new Color('#6b776f'), new Color('#9aa9a0'));
const bg = new LinearGradient();
bg.colors = [
  Color.dynamic(new Color(mix('#fffbf3', tint, 0.22)), new Color(mix('#1a2520', tint, 0.30))),
  Color.dynamic(new Color('#fffbf3'), new Color('#1a2520')),
];
bg.locations = [0, 1];
bg.startPoint = new Point(0, 0);
bg.endPoint = new Point(1, 1);
w.backgroundGradient = bg;

if (d.error) {
  text(w, 'Mufradat', Font.boldSystemFont(15), new Color(tint));
  w.addSpacer(6);
  text(w, d.error, Font.systemFont(13), muted, 4);
} else if (!d.word) {
  text(w, 'Mufradat 🏆', Font.boldSystemFont(16), new Color(tint));
  w.addSpacer(6);
  text(w, 'You finished your word list. Time to add a new batch!', Font.systemFont(14), ink, 3);
} else {
  const row = w.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();

  const left = row.addStack();
  left.layoutVertically();
  const top = left.addStack();
  top.layoutHorizontally();
  top.centerAlignContent();
  const chip = top.addStack();
  chip.backgroundColor = new Color(tint, 0.18);
  chip.cornerRadius = 7;
  chip.setPadding(2, 7, 2, 7);
  text(chip, TRACK[track] || 'Word', Font.semiboldSystemFont(11), new Color(tint));
  top.addSpacer(6);
  text(top, d.learned ? 'Learned ✓' : "Today's word", Font.mediumSystemFont(11), muted);

  left.addSpacer(6);
  text(left, d.word.transliteration, Font.italicSystemFont(14), muted, 1);
  left.addSpacer(2);
  text(left, d.word.meaning_en, Font.semiboldSystemFont(15), ink, 3);
  left.addSpacer();
  text(left, d.pct + '% · ' + d.done + ' of ' + d.total + (d.streak ? '  🔥 ' + d.streak : '') + (d.due ? '  🔁 ' + d.due : ''), Font.mediumSystemFont(11), muted, 1);

  row.addSpacer(10);
  const right = row.addStack();
  right.layoutVertically();
  right.size = new Size(118, 0);
  right.centerAlignContent();
  const ar = text(right, d.word.arabic, new Font('GeezaPro-Bold', 38), ink, 1);
  ar.rightAlignText();
  right.addSpacer(2);
  const root = text(right, d.word.root, new Font('GeezaPro', 14), muted, 1);
  root.rightAlignText();
}

if (config.runsInWidget) Script.setWidget(w);
else await w.presentMedium();
Script.complete();
