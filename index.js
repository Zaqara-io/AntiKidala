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
    try {
      if (q.get('tt')) return json(await tiktokInfo(q.get('tt'), new URL(req.url).origin));
      if (q.get('ttv')) return await tiktokFile(q.get('ttv'), q.get('ck') || '', cors);
      if (q.get('bc')) return await dzProduct(q.get('bc'), cors);
    } catch (e) { return json({ code: -1, msg: String(e && e.message || e) }, 200); }
    const u = q.get('u');
    if (!u) return new Response('AntiKidala proxy OK v9 rooms photos edit opts games barcode', { headers: cors });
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
  }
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
  const r = await fetch('https://www.dazoge.info/product/' + encodeURIComponent(bc) + '/p', { headers: { 'User-Agent': UA, 'Accept': 'text/html', 'Accept-Language': 'ka,en;q=0.8' }, redirect: 'follow' });
  if (r.status === 404) return out({ ok: false, err: 'notfound', bc });
  if (!r.ok) return out({ ok: false, err: 'http' + r.status });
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
  if (!name && !offers.length) return out({ ok: false, err: 'notfound', bc });
  const res = new Response(JSON.stringify({ ok: true, bc, name, unit: unit ? dec(unit) : '', img: prod && prod.image || '',
    url: 'https://dazoge.info/product/' + bc + '/p', date: prod && prod.dateModified || '', offers }), { status: 200, headers: head });
  await cache.put(key, res.clone());
  return res;
}
