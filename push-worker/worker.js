// Mufradat push reminder: a Cloudflare Worker that sends one notification a day.
//
// Needs (set up in the Cloudflare dashboard, see push-worker/README.md):
//   - a KV namespace bound to this Worker as SUBS
//   - a cron trigger "30 0 * * *" (00:30 UTC = 8:30 AM in Malaysia)
//
// It makes its own VAPID keys the first time it runs and keeps them in KV,
// so there are no secrets to copy around.

const APP_URL = 'https://s2ibnzahar.github.io/mufradat/';
const ALLOWED_ORIGIN = 'https://s2ibnzahar.github.io';
const MAX_SUBS = 10;

const MESSAGES = [
  'Your Arabic word for today is ready. Two minutes is all it takes.',
  'A new word is waiting for you. Learn it before the day gets busy.',
  'Time for today\'s word, and a quick look at your reviews.',
  'كلمة اليوم بانتظارك. Today\'s word is ready.',
];

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
    try {
      if (req.method === 'GET' && url.pathname === '/vapid') {
        const keys = await getKeys(env);
        return json({ publicKey: keys.publicKey });
      }
      if (req.method === 'POST' && url.pathname === '/subscribe') {
        const { subscription } = await req.json();
        if (!validSub(subscription)) return json({ error: 'bad subscription' }, 400);
        const id = await subId(subscription.endpoint);
        const existing = await env.SUBS.get(id);
        if (!existing) {
          const list = await env.SUBS.list({ prefix: 'sub:' });
          if (list.keys.length >= MAX_SUBS) return json({ error: 'too many subscriptions' }, 429);
        }
        await env.SUBS.put(id, JSON.stringify({ subscription, added: new Date().toISOString() }));
        return json({ ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/unsubscribe') {
        const { endpoint } = await req.json();
        if (typeof endpoint === 'string') await env.SUBS.delete(await subId(endpoint));
        return json({ ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/test') {
        // Only sends to a subscription that is already stored, so this can't be used to push to strangers.
        const { endpoint } = await req.json();
        const rec = typeof endpoint === 'string' ? await env.SUBS.get(await subId(endpoint), 'json') : null;
        if (!rec) return json({ error: 'not subscribed' }, 404);
        const status = await sendOne(env, rec.subscription, {
          title: 'Mufradat', body: 'Test reminder. You will get one like this every day at 8:30 AM.',
        });
        return json({ ok: status >= 200 && status < 300, status });
      }
      if (req.method === 'GET' && url.pathname === '/') {
        const list = await env.SUBS.list({ prefix: 'sub:' });
        return new Response('Mufradat push server is running. Devices subscribed: ' + list.keys.length + '\n');
      }
      return json({ error: 'not found' }, 404);
    } catch (err) {
      return json({ error: String(err && err.message || err) }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    const day = Math.floor(Date.now() / 86400000);
    ctx.waitUntil(sendAll(env, { title: 'Mufradat · مفردات', body: MESSAGES[day % MESSAGES.length] }));
  },
};

async function sendAll(env, message) {
  const list = await env.SUBS.list({ prefix: 'sub:' });
  for (const k of list.keys) {
    const rec = await env.SUBS.get(k.name, 'json');
    if (!rec) continue;
    const status = await sendOne(env, rec.subscription, message);
    if (status === 404 || status === 410) await env.SUBS.delete(k.name); // device unsubscribed
  }
}

async function sendOne(env, sub, message) {
  const keys = await getKeys(env);
  const payload = new TextEncoder().encode(JSON.stringify({ ...message, url: APP_URL }));
  const body = await encrypt(payload, sub.keys.p256dh, sub.keys.auth);
  const aud = new URL(sub.endpoint).origin;
  const jwt = await vapidJwt(keys, aud);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: 'vapid t=' + jwt + ', k=' + keys.publicKey,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '43200',
      Urgency: 'normal',
    },
    body,
  });
  return res.status;
}

/* ---------- VAPID (RFC 8292) ---------- */
async function getKeys(env) {
  const stored = await env.SUBS.get('vapid', 'json');
  if (stored) return stored;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const publicKey = b64url(await crypto.subtle.exportKey('raw', pair.publicKey));
  const keys = { publicKey, privateJwk };
  await env.SUBS.put('vapid', JSON.stringify(keys));
  return keys;
}

async function vapidJwt(keys, aud) {
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ typ: 'JWT', alg: 'ES256' }) + '.' +
    enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: APP_URL });
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned));
  return unsigned + '.' + b64url(sig);
}

/* ---------- Message encryption (RFC 8291, aes128gcm) ---------- */
async function encrypt(plaintext, p256dhB64, authB64) {
  const uaPublic = unb64url(p256dhB64);
  const authSecret = unb64url(authB64);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256);

  const keyInfo = concat(utf8('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const record = concat(plaintext, new Uint8Array([2])); // 0x02 = last record, no padding
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, record));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/* ---------- helpers ---------- */
function validSub(s) {
  return s && typeof s.endpoint === 'string' && s.endpoint.startsWith('https://') &&
    s.keys && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string';
}
async function subId(endpoint) {
  const h = await crypto.subtle.digest('SHA-256', utf8(endpoint));
  return 'sub:' + b64url(h).slice(0, 32);
}
function utf8(s) { return new TextEncoder().encode(s); }
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
}
function b64url(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function cors(res) {
  res.headers.set('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.headers.set('Access-Control-Allow-Headers', 'Content-Type');
  res.headers.set('Access-Control-Max-Age', '86400');
  return res;
}
function json(obj, status = 200) {
  return cors(new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } }));
}
