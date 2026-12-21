const ORIGINS = ['https://zaqara-io.github.io'];
const HOSTS = ['api.aggregator.ge', 'www.tikwm.com', 'tiktok.com', 'tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokv.com',
  'sg.media-imdb.com', 'v3.sg.media-imdb.com', 'www.imdb.com', 'm.imdb.com', 'm.media-amazon.com', 'v3-cinemeta.strem.io'];
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const okHost = (u, list) => u.protocol === 'https:' && list.some(h => u.hostname === h || u.hostname.endsWith('.' + h));

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allow = ORIGINS.includes(origin) || (env && env.DEV_ANY_ORIGIN === '1' && origin) ? origin : ORIGINS[0];
    const cors = { 'Access-Control-Allow-Origin': allow, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', 'Access-Control-Expose-Headers': 'Content-Length', 'Vary': 'Origin' };
    const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { ...cors, 'Content-Type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url), q = url.searchParams;
    if (url.pathname.startsWith('/room')) return roomRoute(req, env, url, cors, json, origin);
    if (url.pathname.startsWith('/push/')) {
      if (!ORIGINS.includes(origin) && !(env && env.DEV_ANY_ORIGIN === '1')) return json({ ok: false, err: 'origin' }, 403);
      const r = await pushStub(env).fetch('https://push' + url.pathname, { method: req.method, headers: { 'Content-Type': 'application/json' }, body: req.method === 'POST' ? await req.text() : undefined });
      return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': 'application/json' } });
    }
    try {
      if (q.get('tt')) return json(await tiktokInfo(q.get('tt'), new URL(req.url).origin));
      if (q.get('ttv')) return await tiktokFile(q.get('ttv'), q.get('ck') || '', cors);
      if (q.get('bc')) return await dzProduct(q.get('bc'), cors);
    } catch (e) { return json({ code: -1, msg: String(e && e.message || e) }, 200); }
    const u = q.get('u');
    if (!u) return new Response('AntiKidala proxy OK v10 rooms photos edit opts games barcode push', { headers: cors });
    let target;
    try { target = new URL(u); } catch (e) { return new Response('bad url', { status: 400, headers: cors }); }
    if (!okHost(target, HOSTS)) return new Response('host not allowed', { status: 403, headers: cors });
    const init = { method: req.method, headers: { 'User-Agent': UA, 'Accept': req.headers.get('Accept') || '*/*', 'Accept-Language': 'en-US,en;q=0.9' }, redirect: 'follow' };
    if (req.method === 'POST') { init.body = await req.text(); init.headers['Content-Type'] = req.headers.get('Content-Type') || 'application/json'; }
    if (target.hostname.endsWith('imdb.com')) init.headers['Referer'] = 'https://www.imdb.com/';
    if (target.hostname.includes('tiktok')) init.headers['Referer'] = 'https://www.tiktok.com/';
    const r = await fetch(target.toString(), init);
    const h = new Headers(cors);
    ['Content-Type', 'Content-Length', 'Cache-Control'].forEach(k => { const v = r.headers.get(k); if (v) h.set(k, v); });
    return new Response(r.body, { status: r.status, headers: h });
  },
  // v10: twice a day check watched prices and send Web Push (cron in wrangler.jsonc)
  async scheduled(event, env, ctx) { ctx.waitUntil(pushStub(env).fetch('https://push/push/cron', { method: 'POST' })); }
};

async function tiktokInfo(link, self) {
  const u = new URL(link);
  if (!okHost(u, ['tiktok.com'])) throw new Error('not tiktok');
  const r = await fetch(u.toString(), { headers: { 'User-Agent': UA, 'Accept': 'text/html', 'Accept-Language': 'en-US,en;q=0.9' }, redirect: 'follow' });
  const html = await r.text();
  const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie') || ''])
    .map(c => c.split(';')[0]).filter(c => /^(tt_chain_token|ttwid|tt_csrf_token)=/.test(c)).join('; ');
  const key = '__UNIVERSAL_DATA_FOR_REHYDRATION__';
  const at = html.indexOf(key);
  if (at < 0) throw new Error('no data');
  const from = html.indexOf('>', at) + 1, to = html.indexOf('</' + 'scr' + 'ipt>', from);
  const d = JSON.parse(html.slice(from, to));
  const det = d.__DEFAULT_SCOPE__ && d.__DEFAULT_SCOPE__['webapp.video-detail'];
  const it = det && det.itemInfo && det.itemInfo.itemStruct;
  if (!it) throw new Error('not found ' + (det && det.statusCode));
  const v = it.video || {};
  const px = b => ((b.PlayAddr && b.PlayAddr.Width) || 0) * ((b.PlayAddr && b.PlayAddr.Height) || 0);
  const best = (v.bitrateInfo || []).slice().sort((a, b) => (px(b) - px(a)) || ((b.Bitrate || 0) - (a.Bitrate || 0)))[0];
  const play = (best && best.PlayAddr && best.PlayAddr.UrlList && best.PlayAddr.UrlList[0]) || v.playAddr || '';
  const wrap = x => x ? self + '/?ttv=' + encodeURIComponent(x) + '&ck=' + encodeURIComponent(ck) : '';
  const imgs = ((it.imagePost && it.imagePost.images) || []).map(i => i.imageURL && i.imageURL.urlList && i.imageURL.urlList[0]).filter(Boolean);
  return { code: 0, data: {
    id: it.id, title: it.desc || '', author: { unique_id: it.author && it.author.uniqueId, nickname: it.author && it.author.nickname },
    duration: v.duration || 0, cover: v.cover || v.originCover || '', play: imgs.length ? '' : wrap(play),
    music: wrap(it.music && it.music.playUrl), images: imgs } };
}

async function tiktokFile(src, ck, cors) {
  const u = new URL(src);
  if (!okHost(u, ['tiktok.com', 'tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokv.com'])) return new Response('host not allowed', { status: 403, headers: cors });
  const r = await fetch(u.toString(), { headers: { 'User-Agent': UA, 'Referer': 'https://www.tiktok.com/', 'Cookie': ck, 'Accept': '*/*' }, redirect: 'follow' });
  const h = new Headers(cors);
  ['Content-Type', 'Content-Length'].forEach(k => { const v = r.headers.get(k); if (v) h.set(k, v); });
  return new Response(r.body, { status: r.status, headers: h });
}

// ---------- Комнаты: общий заказ в реальном времени ----------
async function roomRoute(req, env, url, cors, json, origin) {
  if (origin && !ORIGINS.includes(origin) && !(env.DEV_ANY_ORIGIN === '1')) return new Response('origin not allowed', { status: 403, headers: cors });
  const parts = url.pathname.split('/').filter(Boolean); // room, new | room, 1234, ws
  if (parts[1] === 'new' && req.method === 'POST') {
    for (let i = 0; i < 12; i++) {
      const code = String(Math.floor(1000 + Math.random() * 9000));
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      const r = await stub.fetch('https://room/create?code=' + code, { method: 'POST' });
      if (r.status === 200) return json(await r.json());
    }
    return json({ e: 'busy' }, 503);
  }
  const code = parts[1];
  if (!/^\d{4}$/.test(code || '')) return json({ e: 'bad' }, 400);
  const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
  if (parts[2] === 'ws') {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426, headers: cors });
    return stub.fetch('https://room/ws' + url.search, req);
  }
  const r = await stub.fetch('https://room/state');
  return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

const TTL = 24 * 3600 * 1000;
const cut = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const rid = () => Math.random().toString(36).slice(2, 10);

export class Room {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; this.s = null; }
  async load() { if (!this.s) this.s = (await this.ctx.storage.get('s')) || null; if (this.s && Date.now() - this.s.created > TTL) { await this.ctx.storage.deleteAll(); this.s = null; } return this.s; }
  async save() { await this.ctx.storage.put('s', this.s); }
  view(excl) {
    const online = [...new Set(this.ctx.getWebSockets().filter(w => w !== excl && w.readyState === 1).map(w => (w.deserializeAttachment() || {}).name).filter(Boolean))];
    return { code: this.s.code, host: this.s.host, items: this.s.items, members: this.s.members, photos: this.s.photos || {}, opts: this.s.opts || null, online, closed: !!this.s.closed };
  }
  send(ws, o) { try { ws.send(JSON.stringify(o)); } catch (e) {} }
  broadcast(excl) { const v = { t: 'state', s: this.view(excl) }; this.ctx.getWebSockets().forEach(w => { if (w !== excl) this.send(w, v); }); }
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/push/')) return pushHandle(this.ctx.storage, url.pathname, req);
    if (url.pathname === '/create') {
      if (await this.load()) return new Response('taken', { status: 409 });
      const key = rid() + rid();
      this.s = { code: url.searchParams.get('code'), created: Date.now(), key, host: '', members: [], items: [] };
      await this.save(); await this.ctx.storage.setAlarm(Date.now() + TTL);
      return Response.json({ code: this.s.code, key });
    }
    if (!(await this.load())) return Response.json({ e: 'nf' }, { status: 404 });
    if (url.pathname === '/state') return Response.json(this.view());
    if (url.pathname === '/ws') {
      const name = cut(url.searchParams.get('name'), 24) || 'Guest';
      const isHost = url.searchParams.get('key') === this.s.key;
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ name, isHost });
      if (isHost && !this.s.host) this.s.host = name;
      if (isHost && this.s.host !== name) { // host renamed
        this.s.items.forEach(it => { if (it.by === this.s.host) it.by = name; });
        this.s.members = this.s.members.map(m => m === this.s.host ? name : m); this.s.host = name;
      }
      if (!this.s.members.includes(name)) this.s.members.push(name);
      await this.save();
      this.send(pair[1], { t: 'hello', me: name, isHost });
      this.broadcast();
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return new Response('nf', { status: 404 });
  }
  async webSocketMessage(ws, raw) {
    if (!(await this.load())) { this.send(ws, { t: 'err', e: 'nf' }); return; }
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    const me = ws.deserializeAttachment() || {};
    const s = this.s, own = it => it && (it.by === me.name || me.isHost);
    const cons = c => Array.isArray(c) ? [...new Set(c.map(x => cut(x, 24)).filter(x => s.members.includes(x)))].slice(0, 40) : [];
    if (m.t === 'ping') { this.send(ws, { t: 'pong' }); return; }
    if (s.closed && m.t !== 'close') return;
    if (m.t === 'g') { // ходы онлайн-игр: пересылаем остальным, не сохраняя
      let d; try { d = JSON.stringify(m.d == null ? null : m.d); } catch (e) { return; }
      if (d.length > 4000) return;
      const out = JSON.stringify({ t: 'g', from: me.name, d: m.d });
      this.ctx.getWebSockets().forEach(w => { if (w !== ws) { try { w.send(out); } catch (e) {} } });
      return;
    }
    if (m.t === 'add') {
      if (s.items.length >= 300) return;
      const name = cut(m.name, 60); if (!name) return;
      const price = Math.max(0, Math.min(100000, Math.round(Number(m.price) * 100) / 100 || 0));
      const qty = Math.max(1, Math.min(99, Math.floor(Number(m.qty)) || 1));
      const by = me.isHost && m.by && s.members.includes(m.by) ? m.by : me.name;
      s.items.push({ id: rid(), by, name, price, qty, c: cons(m.c), ts: Date.now() });
    } else if (m.t === 'edit') {
      const it = s.items.find(x => x.id === m.id); if (!own(it)) return;
      const name = cut(m.name, 60); if (name) it.name = name;
      if (m.price != null) it.price = Math.max(0, Math.min(100000, Math.round(Number(m.price) * 100) / 100 || 0));
      if (m.qty != null) it.qty = Math.max(1, Math.min(9999, Math.floor(Number(m.qty)) || 1));
      if (Array.isArray(m.c)) it.c = cons(m.c);
    } else if (m.t === 'member') {
      if (!me.isHost) return;
      const name = cut(m.name, 24); if (!name || s.members.includes(name) || s.members.length >= 40) return;
      s.members.push(name);
    } else if (m.t === 'qty') {
      const it = s.items.find(x => x.id === m.id); if (!own(it)) return;
      it.qty = Math.max(0, Math.min(99, it.qty + (m.d > 0 ? 1 : -1)));
      if (!it.qty) s.items = s.items.filter(x => x !== it);
    } else if (m.t === 'del') {
      const it = s.items.find(x => x.id === m.id); if (!own(it)) return;
      s.items = s.items.filter(x => x !== it);
    } else if (m.t === 'opts') {
      const n = v => Math.max(0, Math.min(1000, Math.round(Number(v) * 100) / 100 || 0));
      s.opts = { svc: Math.min(100, n(m.svc)), tip: n(m.tip) };
    } else if (m.t === 'photo') {
      const p = String(m.p || '');
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(p) || p.length > 16000) return;
      s.photos = s.photos || {}; s.photos[me.name] = p;
    } else if (m.t === 'close') {
      if (!me.isHost) return;
      s.closed = true; await this.save(); this.broadcast();
      this.ctx.getWebSockets().forEach(w => { try { w.close(1000, 'closed'); } catch (e) {} });
      await this.ctx.storage.deleteAll(); this.s = null; return;
    } else return;
    await this.save(); this.broadcast();
  }
  async webSocketClose(ws) { if (await this.load()) this.broadcast(ws); }
  async webSocketError(ws) { if (await this.load()) this.broadcast(ws); }
  async alarm() { await this.ctx.storage.deleteAll(); this.s = null; this.ctx.getWebSockets().forEach(w => { try { w.close(1000, 'expired'); } catch (e) {} }); }
}

// v8: prices by barcode (EAN) across Georgian stores, read from dazoge.info product page.
async function dzProduct(bc, cors) {
  const head = { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1800' };
  const out = o => new Response(JSON.stringify(o), { status: 200, headers: head });
  bc = String(bc).replace(/[^A-Za-z0-9_]/g, '');
  if (bc.length < 3 || bc.length > 40) return out({ ok: false, err: 'bad' });
  const cache = caches.default, key = new Request('https://dz.cache/' + bc);
  const hit = await cache.match(key);
  if (hit) { const h = new Headers(hit.headers); Object.entries(cors).forEach(([k, v]) => h.set(k, v)); return new Response(hit.body, { status: 200, headers: h }); }
  const d = await dzData(bc);
  const res = out(d);
  if (d.ok) await cache.put(key, res.clone());
  return res;
}
async function dzData(bc) {
  const r = await fetch('https://www.dazoge.info/product/' + encodeURIComponent(bc) + '/p', { headers: { 'User-Agent': UA, 'Accept': 'text/html', 'Accept-Language': 'ka,en;q=0.8' }, redirect: 'follow' });
  if (r.status === 404) return { ok: false, err: 'notfound', bc };
  if (!r.ok) return { ok: false, err: 'http' + r.status };
  const html = await r.text();
  const dec = t => String(t || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  const num = t => { const m = String(t || '').replace(',', '.').match(/\d+(?:\.\d+)?/); return m ? +m[0] : null; };
  let prod = null;
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { const j = JSON.parse(m[1]); if (j['@type'] === 'Product') prod = j; } catch (e) {}
  }
  const unit = (html.match(/<h1[\s\S]*?<\/h1>\s*(?:<[^>]+>\s*)*([0-9.,]+\s*(?:კგ|გრ|ლ|მლ|ც|ცალი)[^<]{0,10})</) || [])[1];
  const offers = [];
  for (const m of html.matchAll(/<a class="srow[^"]*" href="([^"]*)"[\s\S]*?<\/a>/g)) {
    const a = m[0], g = re => { const x = a.match(re); return x ? dec(x[1]) : ''; };
    const price = num(g(/class="price[^"]*"[^>]*>([^<]*)</));
    if (price == null) continue;
    offers.push({ store: g(/class="sname"[^>]*>([^<]*)</), logo: g(/<img class="avatar[^"]*" src="([^"]*)"/), price,
      old: num(g(/<s class="old"[^>]*>([^<]*)</)), disc: g(/class="disc"[^>]*>([^<]*)</), fresh: g(/class="scell c sfresh"[^>]*>([^<]*)</), url: dec(m[1]) });
  }
  if (!offers.length && prod && prod.offers && prod.offers.offers) prod.offers.offers.forEach(o => offers.push({ store: o.seller && o.seller.name, price: +o.price, url: o.url }));
  offers.sort((a, b) => a.price - b.price);
  const name = prod ? dec(prod.name) : dec((html.match(/<h1[^>]*>([^<]*)</) || [])[1]);
  if (!name && !offers.length) return { ok: false, err: 'notfound', bc };
  return { ok: true, bc, name, unit: unit ? dec(unit) : '', img: prod && prod.image || '',
    url: 'https://dazoge.info/product/' + bc + '/p', date: prod && prod.dateModified || '', offers };
}

// ---------- v10: price watches + Web Push ----------
// Keys (VAPID) are created once and kept in Durable Object storage, so no secrets in the repo.
const pushStub = env => env.ROOMS.get(env.ROOMS.idFromName('__push__'));
const enc = new TextEncoder();
const b64u = buf => { let s = ''; new Uint8Array(buf).forEach(c => s += String.fromCharCode(c)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const ub64 = s => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); s += '='.repeat((4 - s.length % 4) % 4); return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; a.forEach(x => { o.set(x, i); i += x.length; }); return o; };
const PUSH_TXT = {
  ru: (n, p, s, t) => ['Цена упала: ' + n, p + ' ₾ в ' + s + ' (твоя цель ' + t + ' ₾)'],
  ka: (n, p, s, t) => ['ფასი დაეცა: ' + n, p + ' ₾ — ' + s + ' (შენი მიზანი ' + t + ' ₾)'],
  en: (n, p, s, t) => ['Price drop: ' + n, p + ' ₾ at ' + s + ' (your target ' + t + ' ₾)'],
  de: (n, p, s, t) => ['Preis gesunken: ' + n, p + ' ₾ bei ' + s + ' (dein Ziel ' + t + ' ₾)']
};
const TEST_TXT = { ru: 'Уведомления работают ✅', ka: 'შეტყობინებები მუშაობს ✅', en: 'Notifications work ✅', de: 'Mitteilungen funktionieren ✅' };

async function vapidKeys(st) {
  let k = await st.get('vapid');
  if (k) return k;
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  k = { pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)), jwk: await crypto.subtle.exportKey('jwk', kp.privateKey) };
  await st.put('vapid', k);
  return k;
}
async function vapidAuth(endpoint, k) {
  const aud = new URL(endpoint).origin;
  const h = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const p = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://zaqara-io.github.io/AntiKidala/' })));
  const key = await crypto.subtle.importKey('jwk', k.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(h + '.' + p));
  return 'vapid t=' + h + '.' + p + '.' + b64u(sig) + ', k=' + k.pub;
}
async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}
// RFC 8291 (aes128gcm) payload encryption
async function pushEncrypt(sub, text) {
  const uaPub = ub64(sub.keys.p256dh), auth = ub64(sub.keys.auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const ua = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: ua }, as.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const k = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, k, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, 65]), asPub, ct);
}
async function sendPush(sub, msg, k) {
  try {
    const body = await pushEncrypt(sub, JSON.stringify(msg));
    const r = await fetch(sub.endpoint, { method: 'POST', body, headers: { 'Authorization': await vapidAuth(sub.endpoint, k), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', 'TTL': '86400', 'Urgency': 'normal' } });
    return { status: r.status, text: r.ok ? '' : (await r.text()).slice(0, 200) };
  } catch (e) { return { status: 0, text: String(e && e.message || e) }; }
}
const okSub = s => s && typeof s.endpoint === 'string' && /^https:\/\//.test(s.endpoint) && s.keys && s.keys.p256dh && s.keys.auth;
async function pushHandle(st, path, req) {
  const J = (o, s = 200) => Response.json(o, { status: s });
  const k = await vapidKeys(st);
  if (path === '/push/key') return J({ ok: true, key: k.pub });
  if (path === '/push/cron') return J(await pushCron(st, k, null));
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
  if (id.length < 8) return J({ ok: false, err: 'id' }, 400);
  const lang = PUSH_TXT[b.lang] ? b.lang : 'ru';
  if (path === '/push/save') {
    if (!okSub(b.sub)) return J({ ok: false, err: 'sub' }, 400);
    const old = (await st.get('w:' + id)) || {};
    const watches = (Array.isArray(b.watches) ? b.watches : []).slice(0, 60).map(w => ({
      bc: String(w.bc || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40), name: String(w.name || '').slice(0, 80), target: Math.round(+w.target * 100) / 100
    })).filter(w => w.bc.length >= 3 && w.target > 0);
    await st.put('w:' + id, { sub: b.sub, lang, watches, sent: old.sent || {}, t: Date.now() });
    return J({ ok: true, n: watches.length });
  }
  if (path === '/push/del') { await st.delete('w:' + id); return J({ ok: true }); }
  if (path === '/push/test') {
    const d = await st.get('w:' + id);
    if (!d) return J({ ok: false, err: 'nf' }, 404);
    const r = await sendPush(d.sub, { title: 'AntiKidala', body: TEST_TXT[d.lang] || TEST_TXT.ru, tag: 'test' }, k);
    return J({ ok: r.status >= 200 && r.status < 300, status: r.status, text: r.text });
  }
  if (path === '/push/check') return J(await pushCron(st, k, id));
  return J({ ok: false, err: 'path' }, 404);
}
// For every watched product: best price now; notify once when it reaches the target, again only if it drops lower.
async function pushCron(st, k, only) {
  const all = await st.list({ prefix: 'w:' });
  const prices = {}, log = { users: 0, checked: 0, sent: 0, gone: 0, errors: 0 };
  for (const [key, d] of all) {
    if (only && key !== 'w:' + only) continue;
    if (!d.watches || !d.watches.length) continue;
    log.users++;
    let changed = false;
    for (const w of d.watches) {
      if (!(w.bc in prices)) {
        if (Object.keys(prices).length >= 35) break; // stay under subrequest limits
        try { const p = await dzData(w.bc); prices[w.bc] = p.ok && p.offers.length ? p : null; } catch (e) { prices[w.bc] = null; log.errors++; }
        log.checked++;
      }
      const p = prices[w.bc];
      if (!p) continue;
      const best = p.offers[0];
      const sent = d.sent[w.bc];
      if (best.price <= w.target) {
        if (sent == null || best.price < sent - 0.001) {
          const [title, body] = PUSH_TXT[d.lang](w.name || p.name, best.price.toFixed(2), best.store, w.target.toFixed(2));
          const r = await sendPush(d.sub, { title, body, tag: 'w-' + w.bc, url: './AppTest.html#sale=' + w.bc }, k);
          if (r.status === 404 || r.status === 410) { await st.delete(key); log.gone++; changed = false; break; }
          if (r.status >= 200 && r.status < 300) { d.sent[w.bc] = best.price; changed = true; log.sent++; } else log.errors++;
        }
      } else if (sent != null) { delete d.sent[w.bc]; changed = true; }
    }
    if (changed) await st.put(key, d);
  }
  return { ok: true, ...log };
}
