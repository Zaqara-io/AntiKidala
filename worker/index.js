const ORIGINS = ['https://zaqara-io.github.io'];
const HOSTS = ['api.aggregator.ge', 'www.tikwm.com', 'tiktok.com', 'tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokv.com',
  'sg.media-imdb.com', 'v3.sg.media-imdb.com', 'www.imdb.com', 'm.imdb.com', 'm.media-amazon.com', 'v3-cinemeta.strem.io',
  'site.api.espn.com', 'sports.core.api.espn.com', 'www.realamericanfreestyle.com'];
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
    if (url.pathname.startsWith('/pay/')) return payRoute(req, env, url, json, origin);
    if (url.pathname.startsWith('/room')) return roomRoute(req, env, url, cors, json, origin);
    if (url.pathname === '/push/sigcron') return json({ ok: false, err: 'path' }, 404); // только по расписанию
    if (url.pathname.startsWith('/push/')) {
      if (!ORIGINS.includes(origin) && !(env && env.DEV_ANY_ORIGIN === '1')) return json({ ok: false, err: 'origin' }, 403);
      const live = url.pathname === '/push/live/save'; // напоминания о матчах живут в своём объекте
      const r = await (live ? liveStub(env) : pushStub(env)).fetch(live ? 'https://live/live/save' : 'https://push' + url.pathname, { method: req.method, headers: { 'Content-Type': 'application/json' }, body: req.method === 'POST' ? await req.text() : undefined });
      return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': 'application/json' } });
    }
    if (q.get('wl') || q.get('wli')) {
      if (!ORIGINS.includes(origin) && !(env && env.DEV_ANY_ORIGIN === '1')) return json({ ok: false, err: 'origin' }, 403);
      return wishRoute(q, json, cors);
    }
    if (q.get('croco')) {
      if (!ORIGINS.includes(origin) && !(env && env.DEV_ANY_ORIGIN === '1')) return json({ ok: false, err: 'origin' }, 403);
      return json(await crocoOdds());
    }
    try {
      if (q.get('tt')) return json(await tiktokInfo(q.get('tt'), new URL(req.url).origin));
      if (q.get('ttv')) return await tiktokFile(q.get('ttv'), q.get('ck') || '', cors);
      if (q.get('bc')) return await dzProduct(q.get('bc'), cors);
    } catch (e) { return json({ code: -1, msg: String(e && e.message || e) }, 200); }
    const u = q.get('u');
    if (!u) return new Response('Kvela proxy OK v17 rooms photos edit opts games barcode push pay wish ufc croco raf live', { headers: cors });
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
  // каждые 15 минут днём: сигналы о курсе и топливе
  async scheduled(event, env, ctx) { ctx.waitUntil(pushStub(env).fetch('https://push/push/' + (event.cron === SIG_CRON ? 'sigcron' : 'cron'), { method: 'POST' })); }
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

// ---------- WishList: по ссылке на товар из любого магазина вернуть название, фото и цену ----------
// Коэффициенты Crocobet на бои UFC: только победа первого или второго. Ответ хранится минуту, чтобы не нагружать их сайт
const CROCO = 'https://sport-gateway.crocobet.com/sport/ka/rest/market/categories';
async function crocoOdds() {
  const get = async u => { const r = await fetch(u, { headers: { 'User-Agent': 'Kvela/1.0', Accept: 'application/json' }, cf: { cacheTtl: 60, cacheEverything: true } }); if (!r.ok) throw new Error('http ' + r.status); const j = await r.json(); return Array.isArray(j && j.data) ? j.data : []; };
  try {
    let l = await get(`${CROCO}/multi/122684/events?lang=ka`);
    if (!l.some(e => e.category2Name === 'UFC')) { // номер раздела поменялся: ищем его по названию
      const c = (await get(`${CROCO}?lang=ka`)).find(x => x.level === 2 && x.categoryName === 'UFC'); l = c ? await get(`${CROCO}/multi/${Number(c.categoryId)}/events?lang=ka`) : [];
    }
    const out = [];
    for (const e of l) {
      const g = (e.eventGames || []).find(x => { const o = x.outcomes || []; return o.length === 2 && o[0].outcomeName === '1' && o[1].outcomeName === '2'; }), p = (e.participants || []).slice().sort((a, b) => a.number - b.number);
      if (!g || p.length !== 2 || g.outcomes.some(o => o.status !== 100 || !(o.outcomeOdds > 1))) continue;
      out.push({ s: e.eventStart, a: String(p[0].name), b: String(p[1].name), x: g.outcomes[0].outcomeOdds, y: g.outcomes[1].outcomeOdds });
    }
    return { ok: true, l: out };
  } catch (e) { return { ok: false, err: String(e && e.message || e) }; }
}

// Наружу уходит только разобранная карточка (и картинка через ?wli=), сама страница не отдаётся: это не открытый прокси
const WL_ENT = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', euro: '€', pound: '£', yen: '¥', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', reg: '®', trade: '™', copy: '©', deg: '°', eacute: 'é', uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß' };
const wlDec = s => String(s == null ? '' : s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] !== '#') return WL_ENT[e.toLowerCase()] || m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch (x) { return ''; }
});
const wlText = s => wlDec(wlDec(String(s == null ? '' : s).replace(/<[^>]*>/g, ' '))).replace(/\s+/g, ' ').trim();
const WL_SYM = [['US$', 'USD'], ['zł', 'PLN'], ['руб', 'RUB'], ['лв', 'BGN'], ['Kč', 'CZK'], ['TL', 'TRY'], ['₾', 'GEL'], ['€', 'EUR'], ['£', 'GBP'], ['₽', 'RUB'], ['₺', 'TRY'], ['₴', 'UAH'], ['₪', 'ILS'], ['₸', 'KZT'], ['₩', 'KRW'], ['₹', 'INR'], ['¥', 'JPY'], ['$', 'USD']];
const wlCur = s => { s = String(s || '').trim(); const m = s.match(/\b[A-Z]{3}\b/); if (m) return m[0] === 'RUR' ? 'RUB' : m[0]; const x = WL_SYM.find(y => s.includes(y[0])); return x ? x[1] : ''; };
// «1.299,00», «1,299.00», «1 299 ₾», 1299 → число
function wlNum(v) {
  if (typeof v === 'number') return isFinite(v) && v > 0 ? v : null;
  let s = String(v == null ? '' : v).trim();
  if (/^\d+(\.\d+)?$/.test(s)) { const n = parseFloat(s); return n > 0 ? n : null; }
  const m = s.match(/\d[\d.,'’\s\u00a0\u202f]*/); if (!m) return null;
  s = m[0].replace(/['’\s\u00a0\u202f]/g, '').replace(/[.,]+$/, '');
  const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
  if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else { const k = c >= 0 ? ',' : '.', p = s.split(k); if (p.length > 2 || (p.length === 2 && p[1].length === 3)) s = p.join(''); else s = s.replace(',', '.'); }
  const n = parseFloat(s); return n > 0 && n < 1e9 ? n : null;
}
// только обычные адреса сайтов: без IP, портов и внутренних имён
function wlUrl(s, base) {
  let u; try { u = new URL(s, base); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return null;
  const h = u.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z][a-z0-9-]*[a-z0-9]$/.test(h) || /\.(local|localhost|internal|lan|home|arpa|test|invalid|onion)$/.test(h) || /(^|\.)workers\.dev$/.test(h)) return null;
  return u;
}
async function wlFetch(u, accept, lang) {
  const jar = new Map(); let ref = '';
  const stop = AbortSignal.timeout(12000);
  for (let i = 0; i < 7; i++) {
    const h = { 'User-Agent': UA, 'Accept': accept, 'Accept-Language': lang };
    if (jar.size) h.Cookie = [...jar].map(([k, v]) => k + '=' + v).join('; ');
    if (ref) h.Referer = ref;
    const r = await fetch(u.toString(), { headers: h, redirect: 'manual', signal: stop });
    if (r.status < 300 || r.status > 399 || !r.headers.get('location')) return { r, u };
    const n = wlUrl(r.headers.get('location'), u); if (!n) return null;
    // куки одного магазина другому не передаём
    if (n.hostname !== u.hostname) jar.clear();
    else (r.headers.getSetCookie ? r.headers.getSetCookie() : []).forEach(c => { const m = c.match(/^([^=;\s]+)=([^;]*)/); if (m) jar.set(m[1], m[2]); });
    ref = n.origin === u.origin ? u.toString() : ''; u = n;
  }
  return null;
}
async function wlBytes(r, max) {
  const rd = r.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; if (n >= max) { rd.cancel().catch(() => {}); break; } }
  const out = new Uint8Array(n); let at = 0; parts.forEach(p => { out.set(p, at); at += p.length; }); return out;
}
function wlParse(html, page) {
  const o = { title: '', price: null, cur: '', img: '', site: '', op: null, v: '', vs: [], k: '' };
  const S = 'scr' + 'ipt', meta = {};
  for (const m of html.matchAll(/<meta\s[^>]*>/gi)) {
    const a = {}; for (const x of m[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) a[x[1].toLowerCase()] = x[2] || x[3] || x[4] || '';
    const k = (a.property || a.name || a.itemprop || '').toLowerCase(); if (k && a.content && !(k in meta)) meta[k] = wlDec(a.content).trim();
  }
  const pick = (...k) => { for (const x of k) if (meta[x]) return meta[x]; return ''; };
  // 1. разметка schema.org: её почти все магазины делают для Google
  const nodes = [], byId = {}, arr = v => Array.isArray(v) ? v : v == null ? [] : [v];
  const walk = (n, d) => { if (!n || typeof n !== 'object' || d > 6) return; if (Array.isArray(n)) { n.forEach(x => walk(x, d + 1)); return; } if (n['@type']) nodes.push(n); if (n['@id'] && Object.keys(n).length > 2) byId[n['@id']] = n; ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemOffered'].forEach(k => walk(n[k], d + 1)); };
  for (const m of html.matchAll(new RegExp('<' + S + '[^>]*type\\s*=\\s*["\']?application/ld\\+json["\']?[^>]*>([\\s\\S]*?)</' + S + '>', 'gi'))) {
    const raw = m[1].replace(/^\s*(<!--|\/\*<!\[CDATA\[\*\/|<!\[CDATA\[)|(-->|\/\*\]\]>\*\/|\]\]>)\s*;?\s*$/g, '').trim().replace(/;$/, '');
    try { walk(JSON.parse(raw), 0); } catch (e) { try { walk(JSON.parse(raw.replace(/[\u0000-\u001f]+/g, ' ')), 0); } catch (x) {} }
  }
  const is = (n, ...t) => arr(n['@type']).some(x => t.includes(String(x).replace(/^.*[/#:]/, '')));
  const products = nodes.filter(n => is(n, 'Product', 'ProductGroup', 'IndividualProduct', 'ProductModel', 'Book', 'Car', 'Vehicle', 'SoftwareApplication', 'VideoGame', 'Course') && (n.name || n.offers));
  const prod = products.find(n => n.offers || n.hasVariant) || products[0];
  const image = v => { const x = arr(v)[0]; return !x ? '' : typeof x === 'string' ? x : image(x.url || x.contentUrl || x.thumbnailUrl); };
  const res = x => x && x['@id'] && byId[x['@id']] && !x.price ? byId[x['@id']] : x;
  const offer = list => {
    const all = [];
    arr(list).map(res).forEach(x => {
      if (!x || typeof x !== 'object') return;
      // зачёркнутая старая цена и цена по карте клуба не нужны
      const specs = arr(x.priceSpecification).filter(s => s && !s.validForMemberTier), old = s => /StrikethroughPrice|ListPrice|SRP|MSRP|RegularPrice/i.test(String(s.priceType || ''));
      const spec = specs.find(s => !old(s)) || {}, was = wlNum((specs.find(old) || {}).price) || wlNum(x.highPrice && !x.lowPrice ? x.highPrice : null);
      const p = wlNum(x.price) || wlNum(x.lowPrice) || wlNum(spec.price);
      if (p) all.push({ p, w: was > p ? was : null, n: x._n || '', c: wlCur(x.priceCurrency || spec.priceCurrency) || wlCur(x.price), u: String(x.url || '') });
      else if (x.offers) { const y = offer(x.offers); if (y) all.push(y); }
    });
    if (!all.length) return null;
    // у ссылки на конкретный цвет или размер своя цена; иначе самая низкая
    const same = all.find(x => { const y = x.u && wlUrl(x.u, page); return y && y.search.length > 1 && y.pathname === page.pathname && [...y.searchParams].every(([k, v]) => page.searchParams.get(k) === v); });
    return same || all.reduce((a, b) => b.p < a.p ? b : a);
  };
  if (prod) {
    const vars = arr(prod.hasVariant).map(res).filter(Boolean);
    o.title = wlText(prod.name || (vars[0] && vars[0].name));
    const f = offer(prod.offers) || offer(vars.flatMap(v => arr(v.offers).map(res).map(x => x && typeof x === 'object' ? { ...x, url: x.url || v.url } : x)));
    if (f) { o.price = f.p; o.cur = f.c; o.op = f.w; }
    // варианты: объём, размер, цвет, у каждого своя цена
    const lab = v => { const a = [v.size, v.color].map(z => wlText(z && z.name || z)).filter(Boolean); if (a.length) return a.join(' / '); const n = wlText(v.name); return n && n !== o.title ? (n.startsWith(o.title) ? n.slice(o.title.length) : n).replace(/^[\s\-–—,/|(]+|[\s)]+$/g, '') : ''; };
    const own = vars.length ? vars : arr(prod.offers).map(res).filter(x => x && x.name && x.price);
    wlVars(o, own.map(v => { const y = offer(vars.length ? v.offers : v); return y ? { n: lab(v), p: y.p, op: y.w } : null; }));
    o.k = arr(prod.category).map(c => wlText(c && c.name || c)).join(' ');
    o.img = image(prod.image) || image((vars.find(v => v.image) || {}).image);
  }
  nodes.filter(n => is(n, 'BreadcrumbList')).forEach(n => { o.k += ' ' + arr(n.itemListElement).map(x => wlText(x && (x.name || x.item && x.item.name))).join(' '); });
  o.k = (o.k + ' ' + pick('product:category', 'og:product:category')).trim().slice(0, 300);
  // 2. мета-теги для превью ссылок
  if (!o.price) {
    o.price = wlNum(pick('product:sale_price:amount', 'product:price:amount', 'og:price:amount', 'og:product:price:amount', 'price', 'twitter:data1:price'));
    if (o.price) o.cur = wlCur(pick('product:sale_price:currency', 'product:price:currency', 'og:price:currency', 'og:product:price:currency', 'pricecurrency'));
    else if (/price|цена|preis|prix|ფასი/i.test(pick('twitter:label1')) && /\d/.test(pick('twitter:data1'))) { o.price = wlNum(pick('twitter:data1')); o.cur = wlCur(pick('twitter:data1')); }
  }
  // 3. микроразметка прямо в тегах
  if (!o.price) {
    const m = html.match(/<[^>]+itemprop\s*=\s*["']?(?:price|lowPrice)["'\s>][^>]*>\s*([^<]{0,40})/i);
    if (m) { const c = (m[0].match(/\scontent\s*=\s*["']([^"']+)/i) || [])[1]; o.price = wlNum(wlDec(c || m[1])); o.cur = wlCur((html.match(/itemprop\s*=\s*["']?priceCurrency["'\s][^>]*content\s*=\s*["']([^"']+)/i) || [])[1]) || wlCur(wlDec(m[1])); }
  }
  // 4. Amazon: разметки для Google у него нет
  if (/(^|\.)amazon\.[a-z.]+$/.test(page.hostname)) {
    const t = html.match(/id="productTitle"[^>]*>([\s\S]*?)</); if (t) o.title = wlText(t[1]);
    const at = html.search(/id="(corePrice|corePriceDisplay|apex)[^"]*"/), m = at >= 0 && html.slice(at, at + 12000).match(/class="a-offscreen">([^<]+)</);
    if (!o.price && m) { o.price = wlNum(wlDec(m[1])); o.cur = wlCur(wlDec(m[1])); }
    const g = html.match(/data-old-hires="(https:[^"]+)"/) || html.match(/id="landingImage"[^>]*src="(https:[^"]+)"/); if (g) o.img = wlDec(g[1]);
  }
  // обычные цены вариантов из данных страницы: Bagisto, Magento, WooCommerce
  const was = wlPairs(html); o.vs.forEach(v => { if (!v.op && was[v.p]) v.op = was[v.p]; });
  if (o.vs.every(v => /\d\s?(ml|мл|მლ|l|g|гр?|kg|oz)$/i.test(v.n))) o.vs.sort((a, b) => a.p - b.p);
  if (o.price && !o.op) o.op = was[o.price] || null;
  if (!o.v && prod) { const x = arr(prod.additionalProperty).map(y => wlText(y && y.value)).find(y => /^\d{1,4}([.,]\d+)?\s?(ml|мл|მლ)\b/i.test(y)); if (x) o.v = x.split('/')[0].trim(); }
  if (o.price && !o.op) o.op = wlNum(pick('product:original_price:amount', 'og:price:standard_amount')) || (pick('product:sale_price:amount') && wlNum(pick('product:price:amount'))) || wlWas(html, o.price);
  if (!(o.op > o.price * 1.005)) o.op = null;
  if (!o.title) o.title = wlText(pick('og:title', 'twitter:title')) || wlText((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]) || wlText((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  if (!o.img) o.img = pick('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src', 'image');
  o.site = wlText(pick('og:site_name')).slice(0, 40);
  const g = o.img && wlUrl(wlDec(o.img), page); if (g) g.protocol = 'https:'; o.img = g ? g.toString() : '';
  o.title = o.title.slice(0, 200); if (!o.price) o.cur = o.cur || '';
  return o;
}
// список вариантов без повторов; выбранный тот, чья цена показана на странице
function wlVars(o, list) {
  const seen = new Set(), vs = list.filter(x => x && x.p && x.n && x.n.length <= 40 && !seen.has(x.n.toLowerCase()) && seen.add(x.n.toLowerCase())).slice(0, 24).map(x => ({ n: x.n, p: x.p, op: x.op > x.p * 1.005 ? x.op : null }));
  if (!vs.length) return; o.vs = vs;
  const same = vs.filter(x => x.p === o.price); if (same.length === 1) { o.v = same[0].n; if (!o.op) o.op = same[0].op; }
}
// пары «цена сейчас → обычная». Если у одной цены нашлись разные обычные, не угадываем
function wlPairs(html) {
  const h = html.includes('display_regular_price') ? html.replace(/&quot;/g, '"') : html, out = {}, N = '"?([\\d.]+)"?';
  const put = (a, b) => { const p = wlNum(a), w = wlNum(b); if (p && w > p * 1.005) out[p] = p in out && out[p] !== w ? 0 : w; };
  for (const m of h.matchAll(new RegExp(`"regular":\\{"price":${N}[^{}]*\\},"final":\\{"price":${N}`, 'g'))) put(m[2], m[1]);
  for (const m of h.matchAll(new RegExp(`"oldPrice":\\{"amount":${N}[^{}]*\\}(?:,"\\w+":\\{[^{}]*\\}){0,3}?,"finalPrice":\\{"amount":${N}`, 'g'))) put(m[2], m[1]);
  for (const m of h.matchAll(new RegExp(`"display_price":${N},"display_regular_price":${N}`, 'g'))) put(m[1], m[2]);
  return out;
}
// зачёркнутая цена рядом с текущей: теги <del>/<s> или классы вроде old-price, line-through
function wlWas(html, p) {
  const body = html.replace(/<(script|style|svg|noscript)\b[\s\S]*?<\/\1>/gi, m => ' '.repeat(Math.min(m.length, 1)));
  const now = []; for (const m of body.matchAll(/>([^<>]{0,14}\d[\d\s.,\u00a0]*[^<>]{0,10})</g)) if (wlNum(wlDec(m[1])) === p) now.push(m.index);
  if (!now.length) return null;
  for (const m of body.matchAll(/<(del|s|strike)\b[^>]*>([\s\S]{0,300}?)<\/\1>|<\w+[^>]*class\s*=\s*["'][^"']*(?:line-through|old-?price|price-?old|price__old|compare-?at|was-?price|price-?was|regular-?price|crossed)[^"']*["'][^>]*>([\s\S]{0,300}?)<\//gi)) {
    const n = wlNum(wlText(m[2] || m[3])); if (n > p * 1.005 && n < p * 12 && Math.abs(m.index - now[0]) < 2500) return n;
  }
  return null;
}
// магазины на Shopify отдают все варианты отдельным файлом
async function wlShopify(o, u, html) {
  const m = u.pathname.match(/^(.*\/products\/[^/]+?)\/?$/); if (!m || o.vs.length || !/cdn\.shopify\.com|\/cdn\/shop\//.test(html)) return;
  const g = await wlFetch(new URL(m[1] + '.js', u), 'application/json', 'en'); if (!g || !g.r.ok) return;
  let d; try { d = JSON.parse(new TextDecoder().decode(await wlBytes(g.r, 2e6))); } catch (e) { return; }
  const id = u.searchParams.get('variant'), vs = (d.variants || []).map(v => ({ id: String(v.id), n: wlText(v.title), p: v.price / 100, op: v.compare_at_price ? v.compare_at_price / 100 : null })).filter(v => !/^default title$/i.test(v.n));
  // цены должны совпасть со страницей, иначе это другая валюта
  if (o.price && !(d.variants || []).some(v => v.price / 100 === o.price)) return;
  wlVars(o, vs); const s = id && vs.find(v => v.id === id); if (s) { o.v = s.n; o.price = s.p; o.op = s.op > s.p ? s.op : null; }
  o.k = (o.k + ' ' + wlText(d.type)).trim();
}
// страница «докажите, что вы не робот» вместо товара
const wlWall = (title, html) => /^(just a moment|attention required|access denied|access to this page|robot check|are you a (human|robot)|pardon our interruption|security check|captcha|verify you are|403 forbidden|error|service unavailable|sorry[,!]? |доступ ограничен|один момент|amazon\.[a-z.]+$)/i.test(title) || (!title && /captcha|cf-chl|px-captcha|datadome/i.test(html.slice(0, 60000)));
const wlPath = u => { const s = u.pathname + u.search; try { return decodeURIComponent(s); } catch (e) { return s; } };
async function wishRoute(q, json, cors) {
  const pic = q.get('wli'), u = wlUrl(pic || q.get('wl')); if (!u) return json({ ok: false, err: 'bad' });
  try {
    if (pic) {
      const g = await wlFetch(u, 'image/avif,image/webp,image/*;q=0.8', 'en;q=0.8');
      const type = g && (g.r.headers.get('content-type') || '').split(';')[0].trim();
      if (!g || !g.r.ok || !/^image\/(jpeg|jpg|png|webp|avif|gif)$/.test(type) || +(g.r.headers.get('content-length') || 0) > 12e6) return json({ ok: false, err: 'img' }, 404);
      return new Response(await wlBytes(g.r, 12e6), { headers: { ...cors, 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
    }
    const lang = /^(ka|ru|en|de)$/.test(q.get('l') || '') ? q.get('l') : 'en';
    const g = await wlFetch(u, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', lang === 'en' ? 'en-US,en;q=0.9' : `${lang},en;q=0.8`);
    if (!g) return json({ ok: false, err: 'redirect' });
    const type = g.r.headers.get('content-type') || '', url = g.u.toString();
    if (!g.r.ok || !/html/i.test(type)) return json({ ok: false, err: 'http' + g.r.status, url });
    const buf = await wlBytes(g.r, 4e6);
    const cs = (type.match(/charset=["']?([\w-]+)/i) || new TextDecoder('latin1').decode(buf.slice(0, 3000)).match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1] || 'utf-8';
    let html; try { html = new TextDecoder(cs).decode(buf); } catch (e) { html = new TextDecoder().decode(buf); }
    const o = wlParse(html, g.u);
    if (!o.price && wlWall(o.title, html)) return json({ ok: false, err: 'wall', url });
    if (!o.title && !o.img) return json({ ok: false, err: 'empty', url });
    try { await wlShopify(o, g.u, html); } catch (e) {}
    if (!o.v) { const m = (o.title + ' ' + wlPath(g.u).replace(/[-_]/g, ' ')).match(/(?:^|[^\d.,])(\d{1,4}(?:[.,]\d{1,2})?)\s?(ml|мл|მლ)(?![\p{L}])/iu); if (m) o.v = m[1] + ' ' + m[2]; }
    return json({ ok: true, url, ...o });
  } catch (e) { return json({ ok: false, err: e && e.name === 'TimeoutError' ? 'slow' : 'net' }); }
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
  payDo() { return this._pay || (this._pay = new Pay(this.ctx, this.env)); }
  // подписки участников уходят в сбор денег: напоминание придёт, даже если телефон был закрыт
  async paySubs() { if (!this.s.pay || !this.s.subs) return; try { await this.env.ROOMS.get(this.env.ROOMS.idFromName('pay:' + this.s.pay)).fetch('https://pay/payint/subs', { method: 'POST', body: JSON.stringify({ subs: this.s.subs }) }); } catch (e) {} }
  async load() { if (!this.s) this.s = (await this.ctx.storage.get('s')) || null; if (this.s && Date.now() - this.s.created > TTL) { await this.ctx.storage.deleteAll(); this.s = null; } return this.s; }
  async save() { await this.ctx.storage.put('s', this.s); }
  view(excl) {
    const online = [...new Set(this.ctx.getWebSockets().filter(w => w !== excl && w.readyState === 1).map(w => (w.deserializeAttachment() || {}).name).filter(Boolean))];
    return { code: this.s.code, host: this.s.host, items: this.s.items, members: this.s.members, photos: this.s.photos || {}, opts: this.s.opts || null, seen: this.s.seen || [], pay: this.s.pay || '', online, closed: !!this.s.closed };
  }
  send(ws, o) { try { ws.send(JSON.stringify(o)); } catch (e) {} }
  broadcast(excl) { const v = { t: 'state', s: this.view(excl) }; this.ctx.getWebSockets().forEach(w => { if (w !== excl) this.send(w, v); }); }
  async fetch(req) {
    const url = new URL(req.url);
    if (/^\/pay(int)?\//.test(url.pathname)) return this.payDo().handle(req);
    if (url.pathname === '/internal/push-send') { const b = await req.json(); return Response.json(await sendPush(b.sub, b.msg, await vapidKeys(this.ctx.storage))); } // только изнутри, снаружи этот путь недоступен
    if (url.pathname === '/live/save') return liveSave(this.ctx.storage, req);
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
      this.s.seen = this.s.seen || []; if (!this.s.seen.includes(name)) this.s.seen.push(name);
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
    // счёт ведёт только создатель комнаты, остальные смотрят
    if (!me.isHost && !['photo', 'sub'].includes(m.t)) return;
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
    } else if (m.t === 'unmember') { // вписанного по ошибке можно убрать, пока его телефона нет в комнате
      const name = cut(m.name, 24); if (name === s.host || !s.members.includes(name) || this.ctx.getWebSockets().some(w => (w.deserializeAttachment() || {}).name === name)) return;
      s.members = s.members.filter(x => x !== name); s.seen = (s.seen || []).filter(x => x !== name); s.items.forEach(it => { it.c = (it.c || []).filter(x => x !== name); });
      if (s.photos) delete s.photos[name]; if (s.subs) delete s.subs[name];
    } else if (m.t === 'qty') {
      const it = s.items.find(x => x.id === m.id); if (!own(it)) return;
      it.qty = Math.max(0, Math.min(99, it.qty + (m.d > 0 ? 1 : -1)));
      if (!it.qty) s.items = s.items.filter(x => x !== it);
    } else if (m.t === 'del') {
      const it = s.items.find(x => x.id === m.id); if (!own(it)) return;
      s.items = s.items.filter(x => x !== it);
    } else if (m.t === 'opts') {
      const n = v => Math.max(0, Math.min(1000, Math.round(Number(v) * 100) / 100 || 0));
      s.opts = { svc: Math.min(100, n(m.svc)), tip: n(m.tip), place: cut(m.place, 60), payer: s.members.includes(m.payer) ? m.payer : '' };
    } else if (m.t === 'sub') {
      if (!okSub(m.sub) || JSON.stringify(m.sub).length > 2000) return;
      s.subs = s.subs || {}; s.subs[me.name] = { sub: m.sub, lang: String(m.lang || '').slice(0, 2) }; await this.save(); await this.paySubs(); return;
    } else if (m.t === 'pay') {
      if (!me.isHost || !/^([a-f0-9]{20})?$/.test(m.id || '')) return;
      s.pay = m.id || ''; await this.paySubs();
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
  async alarm() { if (await this.ctx.storage.get('live')) return liveTick(this.ctx.storage, this.env); if (await this.ctx.storage.get('p')) return this.payDo().alarm(); await this.ctx.storage.deleteAll(); this.s = null; this.ctx.getWebSockets().forEach(w => { try { w.close(1000, 'expired'); } catch (e) {} }); }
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
  const p = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://zaqara-io.github.io/Kvela/' })));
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
    const r = await fetch(sub.endpoint, { method: 'POST', body, headers: { 'Authorization': await vapidAuth(sub.endpoint, k), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', 'TTL': String(msg.ttl || 86400), 'Urgency': msg.ttl ? 'high' : 'normal' } });
    return { status: r.status, text: r.ok ? '' : (await r.text()).slice(0, 200) };
  } catch (e) { return { status: 0, text: String(e && e.message || e) }; }
}
const okSub = s => s && typeof s.endpoint === 'string' && /^https:\/\//.test(s.endpoint) && s.keys && s.keys.p256dh && s.keys.auth;
async function pushHandle(st, path, req) {
  const J = (o, s = 200) => Response.json(o, { status: s });
  const k = await vapidKeys(st);
  if (path === '/push/key') return J({ ok: true, key: k.pub });
  if (path === '/push/cron') return J(await pushCron(st, k, null));
  if (path === '/push/sigcron') return J(await sigCron(st, k));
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
    const r = await sendPush(d.sub, { title: 'Kvela', body: TEST_TXT[d.lang] || TEST_TXT.ru, tag: 'test' }, k);
    return J({ ok: r.status >= 200 && r.status < 300, status: r.status, text: r.text });
  }
  if (path === '/push/sig/save') return J(await sigSave(st, id, lang, b));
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
          const r = await sendPush(d.sub, { title, body, tag: 'w-' + w.bc, url: './Kvela.html#sale=' + w.bc }, k);
          if (r.status === 404 || r.status === 410) { await st.delete(key); log.gone++; changed = false; break; }
          if (r.status >= 200 && r.status < 300) { d.sent[w.bc] = best.price; changed = true; log.sent++; } else log.errors++;
        }
      } else if (sent != null) { delete d.sent[w.bc]; changed = true; }
    }
    if (changed) await st.put(key, d);
  }
  return { ok: true, ...log };
}

// ---------- Сигналы о цене: курс валют и топливо ----------
// Запись sg:<id> = { sub, lang, sigs: [{ id, k: 'fx'|'fuel', c, side, self, m: 'up'|'down'|'drop', v, n }], st: { [sigId]: { on, at, p, src, base, upAt } } }
const SIG_CRON = '*/15 4-18 * * *'; // 08:00–22:45 по Тбилиси, ночью не будим
const SIG_API = 'https://api.aggregator.ge/api/v1/';
const SIG_FX = ['USD', 'EUR', 'GBP', 'RUB', 'TRY', 'AMD', 'AZN', 'PLN', 'UAH', 'ILS', 'CNY'];
const SIG_FUEL = ['Euro Regular', 'Premium', 'Super', 'Diesel', 'Euro Diesel', 'CNG', 'LPG'];
const SIG_TXT = {
  ru: { sell: 'Сдать дороже всего: ', buy: 'Купить дешевле всего: ', nbg: 'Курс Нацбанка', fuel: 'Дешевле всего: ', up: 'Ты ждал от ', down: 'Ты ждал до ', was: 'Было ' },
  ka: { sell: 'ყველაზე ძვირად იბარებს: ', buy: 'ყველაზე იაფად ყიდის: ', nbg: 'ეროვნული ბანკის კურსი', fuel: 'ყველაზე იაფი: ', up: 'შენი ზღვარი: მინიმუმ ', down: 'შენი ზღვარი: მაქსიმუმ ', was: 'იყო ' },
  en: { sell: 'Best place to sell: ', buy: 'Best place to buy: ', nbg: 'National Bank rate', fuel: 'Cheapest: ', up: 'You wanted at least ', down: 'You wanted at most ', was: 'It was ' },
  de: { sell: 'Am besten verkaufen: ', buy: 'Am günstigsten kaufen: ', nbg: 'Nationalbank-Kurs', fuel: 'Am günstigsten: ', up: 'Dein Ziel: mindestens ', down: 'Dein Ziel: höchstens ', was: 'Vorher ' }
};
const sigPos = v => { const n = parseFloat(v); return isFinite(n) && n > 0 ? n : null; };
const sigScale = g => (g.k === 'fx' && (g.c === 'RUB' || g.c === 'AMD') ? 100 : 1);
const sigKey = g => g.k + ':' + g.c;
const sigFmt = (g, v, lang) => {
  const s = g.k === 'fuel' ? v.toFixed(2) : (v * sigScale(g)).toFixed(4).replace(/0{1,2}$/, '');
  return (lang === 'en' ? s : s.replace('.', ',')) + ' ₾';
};
// Лучшая цена среди свежих строк: { p, src }. Старые строки и явные ошибки источника пропускаем.
function sigBest(g, rows, now) {
  let best = null;
  for (const r of Array.isArray(rows) ? rows : []) {
    const ts = Date.parse(r.updated_at || r.created_at || '');
    if (now - ts > (g.k === 'fx' ? 1 : 3) * 86400000) continue;
    let p, low;
    if (g.k === 'fx') {
      const nbg = sigPos(r.nbg_price);
      if (g.side === 'nbg') { if (nbg) return { p: nbg, src: '' }; continue; }
      low = g.side === 'buy';
      p = sigPos(low ? r.sell_price : r.buy_price);
      if (p && nbg && (low ? p < nbg * 0.9 : p > nbg * 1.1)) continue;
    } else {
      low = true;
      p = (g.self && r.provider !== 'Portal' && sigPos(r.price_self_service)) || sigPos(r.price_standard); // у Portal это цена по QR
    }
    if (p && (!best || (low ? p < best.p : p > best.p))) best = { p, src: r.source || r.provider || '' };
  }
  return best;
}
// Что делать с сигналом при новой цене. Меняет s, возвращает прежнюю цену/true, если пора уведомить.
function sigStep(g, s, p, now) {
  const E = 1e-6;
  if (g.m === 'drop') {
    if (s.base == null) { s.base = p; return null; }
    if (p < s.base - 0.004) return { was: s.base };
    if (p > s.base + 0.004) { // рост запоминаем, только если он держится 3 часа: источник мог ненадолго пропасть
      if (!s.upAt) s.upAt = now; else if (now - s.upAt >= 3 * 3600000) { s.base = p; delete s.upAt; }
    } else delete s.upAt;
    return null;
  }
  const hit = g.m === 'up' ? p >= g.v - E : p <= g.v + E;
  if (hit) return s.on ? null : {};
  // цена ушла обратно с запасом: сигнал снова ждёт, но не чаще раза в 6 часов
  if (s.on && now - (s.at || 0) > 6 * 3600000 && (g.m === 'up' ? p < g.v * 0.998 : p > g.v * 1.002)) s.on = false;
  return null;
}
function sigClean(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).slice(0, 30).map(x => {
    const k = x && x.k === 'fuel' ? 'fuel' : 'fx';
    const g = { id: String(x && x.id || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 16), k, c: String(x && x.c), m: ['up', 'down', 'drop'].includes(x && x.m) ? x.m : '', n: cut(x && x.n, 40) };
    if (k === 'fx') g.side = ['sell', 'buy', 'nbg'].includes(x.side) ? x.side : 'sell'; else g.self = !!x.self;
    if (g.m !== 'drop') g.v = +x.v;
    return g;
  }).filter(g => {
    if (!g.id || seen.has(g.id) || !g.m || !(g.k === 'fx' ? SIG_FX : SIG_FUEL).includes(g.c) || (g.m === 'drop' ? g.k !== 'fuel' : !(g.v > 0 && g.v < 1000))) return false;
    seen.add(g.id); return true;
  });
}
async function sigSave(st, id, lang, b) {
  const sigs = sigClean(b.sigs), key = 'sg:' + id;
  if (!sigs.length) { await st.delete(key); return { ok: true, n: 0, st: {} }; }
  if (!okSub(b.sub)) return { ok: false, err: 'sub' };
  const old = (await st.get(key)) || {}, keep = {};
  sigs.forEach(g => { if (old.st && old.st[g.id]) keep[g.id] = old.st[g.id]; });
  await st.put(key, { sub: b.sub, lang, sigs, st: keep, t: Date.now() });
  return { ok: true, n: sigs.length, st: keep };
}
async function sigCron(st, k) {
  const log = { users: 0, prices: 0, sent: 0, gone: 0, errors: 0 };
  const all = await st.list({ prefix: 'sg:' });
  const need = new Map();
  for (const d of all.values()) for (const g of d.sigs) need.set(sigKey(g), g);
  const rows = {};
  await Promise.all([...need].map(async ([key, g]) => {
    try {
      const r = await fetch(SIG_API + (g.k === 'fx' ? 'rates?currency=' : 'fuel?fuel_type=') + encodeURIComponent(g.c), { headers: { 'User-Agent': UA, 'Accept': 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('http ' + r.status);
      rows[key] = await r.json(); log.prices++;
    } catch (e) { log.errors++; }
  }));
  const now = Date.now();
  let budget = 28; // бесплатный тариф: до 50 запросов за запуск
  for (const key of all.keys()) {
    const d = await st.get(key); // пока качали цены, человек мог изменить список
    if (!d) continue;
    log.users++;
    const done = {}; let gone = false;
    for (const g of d.sigs) {
      const b = sigBest(g, rows[sigKey(g)], now); if (!b) continue;
      const s = { ...(d.st[g.id] || {}) }, before = JSON.stringify(s), hit = sigStep(g, s, b.p, now);
      if (hit) {
        if (budget <= 0) continue; // дойдёт в следующий запуск
        budget--;
        const T = SIG_TXT[d.lang] || SIG_TXT.ru, f = v => sigFmt(g, v, d.lang);
        const where = g.k === 'fuel' ? T.fuel + b.src : g.side === 'nbg' ? T.nbg : T[g.side] + b.src;
        const r = await sendPush(d.sub, {
          title: (g.n || g.c) + ': ' + f(b.p),
          body: where + '. ' + (g.m === 'drop' ? T.was + f(hit.was) : T[g.m] + f(g.v)),
          tag: 'sig-' + g.id, url: './Kvela.html#sig=' + g.k + ':' + encodeURIComponent(g.c)
        }, k);
        if (r.status === 404 || r.status === 410) { gone = true; break; }
        if (r.status < 200 || r.status >= 300) { log.errors++; continue; }
        log.sent++; s.at = now; s.p = b.p; s.src = b.src;
        if (g.m === 'drop') { s.base = b.p; delete s.upAt; } else s.on = true;
      }
      if (JSON.stringify(s) !== before) done[g.id] = s;
    }
    const cur = await st.get(key); if (!cur) continue;
    if (gone) { if (cur.sub.endpoint === d.sub.endpoint) { await st.delete(key); log.gone++; } continue; }
    let ch = false;
    cur.sigs.forEach(g => { if (done[g.id]) { cur.st[g.id] = done[g.id]; ch = true; } });
    if (ch) await st.put(key, cur);
  }
  return { ok: true, ...log };
}

// ---------- Напоминания о матчах и боях ----------
// Отдельный Durable Object «__live__»: a:<id> = { sub, lang, l: [выбор], nm: { имя: перевод } }, gs = что уже видели в ESPN.
// Будильник спит до ближайшего события и проверяет счёт раз в 40 секунд, только пока идёт нужный матч или турнир.
const liveStub = env => env.ROOMS.get(env.ROOMS.idFromName('__live__'));
const LV_API = 'https://site.api.espn.com/apis/site/v2/sports/', LV_MIN = 60e3, LV_POLL = 40e3, LV_FRESH = 20 * LV_MIN, LV_KEEP = 6 * 3600e3;
const LV_TXT = {
  ru: { pre: n => 'Начало через ' + n + ' мин.', start: 'Матч начался', ht: 'Перерыв', h2: 'Второй тайм начался', et: 'Дополнительное время', so: 'Серия пенальти', fight: 'Бой начинается', card: 'Кард начался', main: 'Главный кард начался' },
  ka: { pre: n => 'დაიწყება ' + n + ' წუთში', start: 'მატჩი დაიწყო', ht: 'შესვენება', h2: 'მეორე ტაიმი დაიწყო', et: 'დამატებითი დრო', so: 'პენალტების სერია', fight: 'ბრძოლა იწყება', card: 'კარდი დაიწყო', main: 'მთავარი კარდი დაიწყო' },
  en: { pre: n => 'Starts in ' + n + ' min', start: 'The match has started', ht: 'Half-time', h2: 'Second half has started', et: 'Extra time', so: 'Penalty shoot-out', fight: 'The fight is starting', card: 'The card has started', main: 'The main card has started' },
  de: { pre: n => 'Beginnt in ' + n + ' Min.', start: 'Das Spiel hat begonnen', ht: 'Halbzeitpause', h2: 'Zweite Halbzeit hat begonnen', et: 'Verlängerung', so: 'Elfmeterschießen', fight: 'Der Kampf beginnt', card: 'Die Card hat begonnen', main: 'Die Main Card hat begonnen' }
};
const LV_PH = { 1: ['start', 's'], 2: ['ht', 'h'], 3: ['h2', 'h'], 4: ['et', 'x'], 5: ['so', 'x'] }; // этап матча: текст и какой переключатель за него отвечает
const lvNorm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(fc|cf|afc|sc|ac|as|ssc|cd|rcd|club|ud|bc|calcio)\b/g, '').replace(/\s+/g, ' ').trim();
const lvNum = v => /^\d{1,15}$/.test(String(v || '')) ? String(v) : '';
const lvDay = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms).replace(/-/g, '');
const lvArr = x => Array.isArray(x) ? x : [];
async function lvGet(path) {
  const r = await fetch(LV_API + path, { headers: { 'User-Agent': UA, 'Accept': 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
}
function lvGame(e, slug) {
  const c = lvArr(e && e.competitions)[0]; if (!c) return null;
  const st = c.status || e.status || {}, ty = st.type || {}, g = { id: lvNum(e.id), d: Date.parse(c.date || e.date), l: (e.league || {}).slug || slug, st: ty.state || 'pre', x: ty.name || '', p: +st.period || 0 };
  lvArr(c.competitors).forEach(q => { const t = q.team || {}, s = q.score; g[q.homeAway === 'away' ? 'a' : 'h'] = { i: String(t.id || ''), n: String(t.displayName || t.name || ''), s: s == null ? '' : String(typeof s === 'object' ? s.displayValue ?? '' : s) }; });
  return g.id && g.d && g.h && g.a ? g : null;
}
const lvPhase = g => /postpon|cancel|abandon/i.test(g.x) || g.st === 'post' ? 99 : g.st !== 'in' ? 0 : /shootout/i.test(g.x) || g.p >= 5 ? 5 : g.p >= 3 || /overtime|extra/i.test(g.x) ? 4 : /half_?time/i.test(g.x) ? 2 : g.p === 2 ? 3 : 1;
const lvOver = f => f.st === 'post' || f.st === 'off', lvBegan = f => f.st === 'in' || f.st === 'post';
function lvEvent(e) {
  const f = lvArr(e.competitions).map(c => {
    const w = lvArr(c.competitors).slice().sort((x, y) => (x.order || 0) - (y.order || 0)).map(q => String(((q.athlete || {}).displayName) || ''));
    return { id: lvNum(c.id), d: Date.parse(c.date || e.date) || 0, a: w[0] || '', b: w[1] || '', st: /cancel|postpon/i.test(((c.status || {}).type || {}).name || '') ? 'off' : ((c.status || {}).type || {}).state || 'pre' };
  }).filter(x => x.id && x.a && x.b);
  const last = Math.max(...f.map(x => x.d)); f.forEach(x => { x.m = x.d === last; }); // главный кард начинается последним
  return { id: lvNum(e.id), n: String(e.name || 'UFC').slice(0, 80), d: Math.min(Date.parse(e.date) || Infinity, ...f.map(x => x.d)), f };
}
function lvClean(list, now) {
  const seen = new Set();
  return lvArr(list).slice(0, 60).map(x => {
    if (!x || typeof x !== 'object') return null;
    const one = x.m === 'one', d = +x.d || 0;
    if (x.k === 'ft') return { k: 'ft', id: lvNum(x.id), m: one ? 'one' : 'all', ...(one ? { g: lvNum(x.g), d, l: /^[a-z0-9._]{3,40}$/.test(x.l || '') ? x.l : 'all' } : {}), s: !!x.s, h: !!x.h, x: !!x.x };
    if (x.k === 'fm') return { k: 'fm', id: lvNum(x.id), g: lvNum(x.id), m: 'one', d, l: /^[a-z0-9._]{3,40}$/.test(x.l || '') ? x.l : 'all', s: !!x.s, h: !!x.h, x: !!x.x };
    if (x.k === 'uc') return { k: 'uc', id: lvNum(x.id), m: 'one', c: x.c === 'main' ? 'main' : 'card', d };
    if (x.k === 'uf') return { k: 'uf', id: lvNum(x.id), m: 'one', d };
    return null;
  }).filter(x => {
    if (!x || !x.id || (x.k === 'ft' && x.m === 'one' && !x.g) || (x.m === 'one' && !(x.d > now - DAY && x.d < now + 400 * DAY))) return false;
    const k = x.k + x.id; if (seen.has(k)) return false; seen.add(k); return true;
  });
}
async function liveSave(st, req) {
  const b = await req.json().catch(() => ({})), id = String(b.id || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 40), now = Date.now();
  if (id.length < 8) return Response.json({ ok: false, err: 'id' }, { status: 400 });
  const l = lvClean(b.l, now);
  if (!l.length) { await st.delete('a:' + id); return Response.json({ ok: true, n: 0 }); }
  if (!okSub(b.sub)) return Response.json({ ok: false, err: 'sub' }, { status: 400 });
  const nm = {}; Object.entries(b.nm && typeof b.nm === 'object' ? b.nm : {}).slice(0, 200).forEach(([k, v]) => { if (typeof v === 'string' && v) nm[k.slice(0, 40)] = v.slice(0, 40); });
  await st.put({ live: 1, poke: now, ['a:' + id]: { sub: b.sub, lang: LV_TXT[b.lang] ? b.lang : 'ru', l, nm, t: now } });
  await st.setAlarm(now + 300);
  return Response.json({ ok: true, n: l.length });
}
async function liveTick(st, env) {
  const t0 = Date.now(); let next = t0 + LV_MIN; // если что-то сломается, попробуем через минуту
  try { next = await liveRun(st, env, t0); } catch (e) { console.error('live', e && e.message || e); }
  if (next == null) return;
  if ((await st.get('poke')) >= t0) next = Math.min(next, Date.now() + 1000); // пока проверяли, человек изменил выбор
  await st.setAlarm(Math.max(next, Date.now() + 1000));
}
async function liveRun(st, env, now) {
  const subs = await st.list({ prefix: 'a:' });
  if (!subs.size) { await st.delete('gs'); return null; }
  const gs = (await st.get('gs')) || { g: {}, tm: {}, uf: null }, out = []; // out: [ключ подписки, уведомление]
  let next = now + LV_KEEP; const wake = t => { next = Math.min(next, t); };
  const each = fn => { for (const [key, d] of subs) d.l.forEach(x => fn(x, d, key)); };

  // 1. расписания команд, раз в 6 часов
  const teams = new Set(); let ufc = false; each(x => { if (x.k === 'ft') teams.add(x.id); else if (x.k !== 'fm') ufc = true; });
  Object.keys(gs.tm).forEach(k => { if (!teams.has(k)) delete gs.tm[k]; });
  const stale = [...teams].filter(k => !gs.tm[k] || now - gs.tm[k].at >= LV_KEEP);
  await Promise.all(stale.slice(0, 8).map(async k => {
    try {
      const j = await lvGet('soccer/all/teams/' + k + '/schedule?fixture=true');
      gs.tm[k] = { at: now, l: lvArr(j.events).map(e => lvGame(e, 'all')).filter(g => g && g.d > now - DAY && g.d < now + 21 * DAY).slice(0, 12).map(g => ({ id: g.id, d: g.d, l: g.l, h: g.h, a: g.a })) };
    } catch (e) { gs.tm[k] = { at: now - LV_KEEP + 10 * LV_MIN, l: (gs.tm[k] || {}).l || [] }; }
  }));
  if (stale.length > 8) wake(now + 2000);
  Object.values(gs.tm).forEach(x => wake(x.at + LV_KEEP));

  // 2. какие матчи нужны и кому
  const games = new Map(), want = new Map();
  each((x, d, key) => {
    if (x.k !== 'ft' && x.k !== 'fm') return; const l = (gs.tm[x.id] || { l: [] }).l;
    (x.m === 'all' ? l : [l.find(g => g.id === x.g) || { id: x.g, d: x.d, l: x.l }]).forEach(g => {
      games.set(g.id, g); const w = want.get(g.id) || want.set(g.id, new Map()).get(g.id), o = w.get(key) || {}; w.set(key, { s: o.s || x.s, h: o.h || x.h, x: o.x || x.x });
    });
  });
  const board = new Map(), active = [];
  for (const g of games.values()) {
    const s = gs.g[g.id]; if (s && s.d && Math.abs(s.d0 - g.d) > LV_KEEP) delete gs.g[g.id]; // матч перенесли на другой день
    const z = gs.g[g.id] || {}, d = z.d || g.d; if (z.ph === 99 || now > d + 4.5 * 3600e3) continue;
    if (now < d - 15 * LV_MIN) { wake(d - 15 * LV_MIN); continue; }
    active.push(g); const k = g.l + '|' + lvDay(g.d); if (!board.has(k)) board.set(k, null);
  }
  await Promise.all([...board.keys()].slice(0, 20).map(async k => {
    const [l, day] = k.split('|');
    try { const m = new Map(); lvArr((await lvGet('soccer/' + l + '/scoreboard?limit=400&dates=' + day)).events).forEach(e => { const g = lvGame(e, l); if (g) m.set(g.id, g); }); board.set(k, m); } catch (e) {}
  }));
  for (const g of active) {
    const b = (board.get(g.l + '|' + lvDay(g.d)) || new Map()).get(g.id), d1 = ((gs.g[g.id] || {}).d) || g.d;
    if (!b) { wake(now < d1 - LV_MIN ? now + LV_MIN : now + LV_POLL); continue; }
    const z = gs.g[g.id] || (gs.g[g.id] = { d0: g.d }), ph = lvPhase(b), was = z.ph, ok = was != null && now - z.at < LV_FRESH; let ev = null;
    z.d = b.d; z.at = now;
    if (ph === 0) {
      const left = Math.round((b.d - now) / LV_MIN);
      if (!z.p && left >= 1 && left <= 15) { z.p = 1; ev = ['pre', '', left]; }
      wake(now < b.d - 15 * LV_MIN ? b.d - 15 * LV_MIN : now < b.d - LV_MIN ? Math.min(b.d - LV_MIN, now + 14 * LV_MIN) : now + LV_POLL);
    } else if (ph < 99) { if (ok && ph > was) ev = LV_PH[ph]; wake(now + LV_POLL); }
    z.ph = was != null && ph < was ? was : ph; // источник иногда на миг возвращается назад
    if (!ev) continue;
    for (const [key, o] of want.get(g.id)) {
      if (ev[1] && !o[ev[1]]) continue;
      const s = subs.get(key), T = LV_TXT[s.lang], n = q => s.nm[lvNorm(q.n)] || q.n, txt = ev[0] === 'pre' ? T.pre(ev[2]) : T[ev[0]];
      out.push([key, { title: n(b.h) + ' – ' + n(b.a), body: txt + (ph > 1 && b.h.s !== '' ? ' · ' + b.h.s + ':' + b.a.s : ''), tag: 'ft-' + g.id + '-' + ev[0], url: './Kvela.html#sport=ft.' + g.id + '.' + lvDay(b.d), ttl: ev[0] === 'pre' ? 840 : 900 }]);
    }
  }
  Object.keys(gs.g).forEach(k => { if (now - gs.g[k].at > 3 * DAY) delete gs.g[k]; });

  // 3. UFC: расписание раз в 6 часов, во время турнира каждые 40 секунд
  if (!ufc) gs.uf = null;
  else {
    const U = gs.uf || (gs.uf = { at: 0, ev: [] }), old = id => U.ev.find(e => e.id === id), on = e => now > e.d - 10 * LV_MIN && now < e.d + 14 * 3600e3 && !e.f.every(lvOver);
    if (now - U.at >= LV_KEEP) {
      try {
        const l = lvArr((await lvGet('mma/ufc/scoreboard?limit=100&dates=' + lvDay(now - DAY) + '-' + lvDay(now + 150 * DAY))).events).map(lvEvent).filter(e => e.id && e.f.length);
        l.forEach(e => { const o = old(e.id); if (o) { e.s1 = o.s1; e.s2 = o.s2; } if (o && o.at) { e.at = o.at; e.f.forEach(f => { const p = o.f.find(x => x.id === f.id); if (p) { f.st = p.st; f.m = p.m; } }); } });
        U.ev = l; U.at = now;
      } catch (e) { U.at = now - LV_KEEP + 10 * LV_MIN; }
    }
    wake(U.at + LV_KEEP);
    for (const e of U.ev) {
      if (now <= e.d - 10 * LV_MIN) wake(e.d - 10 * LV_MIN + 1);
      if (!on(e)) continue;
      const mine = []; each((x, d, key) => { if (x.k === 'uc' && x.id === e.id && !(x.c === 'main' ? e.s2 : e.s1) || x.k === 'uf' && e.f.some(f => f.id === x.id)) mine.push([x, key]); });
      if (!mine.length) continue;
      wake(now + LV_POLL);
      let n; try { n = lvArr((await lvGet('mma/ufc/scoreboard?limit=100&dates=' + lvDay(e.d))).events).map(lvEvent).find(x => x.id === e.id); } catch (q) {}
      if (!n || !n.f.length) continue;
      const fresh = e.at && now - e.at < LV_FRESH, name = e.n.split(':')[0], tell = (keys, title, body, tag, url) => { if (fresh) new Set(keys).forEach(key => out.push([key, { title, body: body(LV_TXT[subs.get(key).lang]), tag, url: './Kvela.html#sport=' + url, ttl: 900 }])); };
      n.f.forEach(f => { const p = e.f.find(x => x.id === f.id); if (p) f.m = p.m; if (p && p.st === 'pre' && f.st === 'in') tell(mine.filter(([x]) => x.k === 'uf' && x.id === f.id).map(x => x[1]), f.a + ' – ' + f.b, T => T.fight + ' · ' + name, 'uf-' + f.id, 'uf.' + f.id + '.' + e.id); });
      // кард и главный кард: одно уведомление, когда начался первый их бой
      [['s1', 'card', () => true], ['s2', 'main', f => f.m]].forEach(([s, c, is]) => { if (e[s] || !n.f.some(f => is(f) && lvBegan(f))) return; e[s] = 1; tell(mine.filter(([x]) => x.k === 'uc' && x.c === c).map(x => x[1]), e.n, T => T[c], 'uc-' + e.id + '-' + c, 'uc.' + e.id + '.' + e.id); });
      e.f = n.f; e.at = now;
    }
  }
  await st.put('gs', gs); // сначала запоминаем, потом отправляем: лучше пропустить одно уведомление, чем прислать дважды

  // 4. отправка: ключи подписи лежат в объекте __push__
  const gone = new Set(), one = async () => { while (out.length) { const [key, msg] = out.shift(); if (gone.has(key)) continue; for (let i = 0; i < 2; i++) { const r = await pushStub(env).fetch('https://push/internal/push-send', { method: 'POST', body: JSON.stringify({ sub: subs.get(key).sub, msg }) }).then(x => x.json()).catch(() => ({ status: 0 })); if (r.status === 404 || r.status === 410) gone.add(key); if (r.status && r.status < 500) break; } } };
  await Promise.all([one(), one(), one(), one(), one(), one()]);

  // 5. разовые напоминания, которые уже отработали
  const evs = gs.uf ? gs.uf.ev : [], done = x => {
    if (x.k === 'uc' && x.id === '*') return true; // «всегда» было только в 7.4
    if (x.m !== 'one') return false; if (x.d < now - DAY) return true;
    if (x.k === 'ft' || x.k === 'fm') return (gs.g[x.g] || {}).ph === 99;
    if (x.k === 'uc') return evs.some(e => e.id === x.id && (x.c === 'main' ? e.s2 : e.s1));
    return evs.some(e => e.f.some(f => f.id === x.id && lvOver(f)));
  };
  for (const [key, d] of subs) {
    if (!gone.has(key) && !d.l.some(done)) continue;
    const c = await st.get(key); if (!c || c.t !== d.t) continue;
    const l = c.l.filter(x => !done(x)); if (gone.has(key) || !l.length) await st.delete(key); else await st.put(key, { ...c, l });
  }
  return next;
}

// ---------- Сбор денег по общему счёту: кто сколько должен, отметки об оплате, напоминания ----------
// Каждый сбор живёт в своём Durable Object «pay:ID» (класс Room), поэтому не зависит от того, закрыли ли комнату.
const PAY_FROM = 10 - 4, PAY_TO = 23 - 4; // напоминаем с 10:00 до 23:00 по Тбилиси (UTC+4)
const PAY_DAILY = 15; // 19:00 в Тбилиси
const HOUR = 3600e3, DAY = 24 * HOUR;
const PAY_TITLE = 'Чертила, ничего не забыл ? 🤨';
const PAY_TXT = {
  ru: { wait: (n, s) => n + ' ждёт ' + s, sent: 'Перевод отмечен', sentB: (n, s) => n + ': ' + s },
  ka: { wait: (n, s) => n + ' გელოდება: ' + s, sent: 'გადარიცხვა მონიშნულია', sentB: (n, s) => n + ' — გადარიცხა ' + s },
  en: { wait: (n, s) => n + ' is waiting for ' + s, sent: 'Transfer marked', sentB: (n, s) => n + ' marked a transfer: ' + s },
  de: { wait: (n, s) => n + ' wartet auf ' + s, sent: 'Überweisung markiert', sentB: (n, s) => n + ' hat eine Überweisung markiert: ' + s }
};
const payKey = b => { const a = crypto.getRandomValues(new Uint8Array(b)); return Array.from(a, x => x.toString(16).padStart(2, '0')).join(''); };
const low = s => String(s == null ? '' : s).trim().toLowerCase();
const gel = v => { const r = Math.round(v * 100) / 100; return (Number.isInteger(r) ? String(r) : r.toFixed(2)) + ' ₾'; };

async function payRoute(req, env, url, json, origin) {
  if (origin && !ORIGINS.includes(origin) && !(env.DEV_ANY_ORIGIN === '1')) return json({ ok: false, e: 'origin' }, 403);
  if (req.method !== 'POST') return json({ ok: false, e: 'method' }, 405);
  const body = await req.text(); if (body.length > 60000) return json({ ok: false, e: 'big' }, 413);
  let id = url.pathname.split('/')[2] || ''; const fresh = id === 'new';
  if (fresh) id = payKey(10);
  if (!/^[a-f0-9]{20}$/.test(id)) return json({ ok: false, e: 'nf' }, 404);
  const r = await env.ROOMS.get(env.ROOMS.idFromName('pay:' + id)).fetch('https://pay/pay/' + (fresh ? 'create' : 'ops') + '?id=' + id, { method: 'POST', body });
  return json(await r.json(), r.status);
}

class Pay {
  constructor(ctx, env) { this.st = ctx.storage; this.ctx = ctx; this.env = env; this.p = null; }
  async load() { if (!this.p) this.p = (await this.st.get('p')) || null; return this.p; }
  save() { return this.st.put('p', this.p); }
  view() { const p = this.p; return { id: p.id, host: p.host, payer: p.payer, phone: p.phone, place: p.place, made: p.made, rows: p.rows, push: Object.keys(p.subs) }; }
  set(o) {
    const p = this.p, num = v => Math.max(0, Math.min(1e6, Math.round(Number(v) * 100) / 100 || 0));
    p.payer = cut(o.payer, 24) || p.host; p.phone = cut(o.phone, 40); p.place = cut(o.place, 60);
    const old = p.rows || [];
    p.rows = (Array.isArray(o.rows) ? o.rows : []).slice(0, 40).map(r => {
      const n = cut(r.p, 24), t = num(r.t), was = old.find(x => low(x.p) === low(n));
      // сумма изменилась после отметки: просим отметить заново
      return was && Math.abs(was.t - t) < 0.011 ? { ...was, p: n, t } : { p: n, t, v: !was && r.v ? 1 : 0, w: '', at: 0 };
    }).filter(r => r.p);
  }
  open() { const p = this.p; return p.rows.filter(r => !r.v && r.t > 0.004 && low(r.p) !== low(p.payer)); }
  sub(name, b) { if (okSub(b.sub)) this.p.subs[low(name)] = { sub: { endpoint: String(b.sub.endpoint).slice(0, 1000), keys: { p256dh: String(b.sub.keys.p256dh).slice(0, 200), auth: String(b.sub.keys.auth).slice(0, 100) } }, lang: PAY_TXT[b.lang] ? b.lang : 'ru' }; }
  async handle(req) {
    const url = new URL(req.url), J = (o, s = 200) => Response.json(o, { status: s });
    const b = await req.json().catch(() => null); if (!b || typeof b !== 'object') return J({ ok: false, e: 'bad' }, 400);
    if (url.pathname === '/pay/create') {
      if (await this.load()) return J({ ok: false, e: 'busy' }, 503);
      const host = cut(b.name, 24); if (!host) return J({ ok: false, e: 'name' }, 400);
      this.p = { id: url.searchParams.get('id'), key: payKey(16), host, made: Date.now(), rows: [], subs: {}, ng: {}, last: 0 };
      this.set(b); await this.save(); await this.plan();
      return J({ ok: true, key: this.p.key, v: this.view() });
    }
    if (!(await this.load())) return J({ ok: false, e: 'nf' }, 404);
    if (url.pathname === '/payint/subs') { Object.entries(b.subs || {}).forEach(([n, x]) => this.sub(n, x)); await this.save(); return J({ ok: true }); }
    const p = this.p, me = low(cut(b.name, 24)), host = b.key === p.key, boss = host || (me && me === low(p.payer)), res = [];
    if (!host && !p.rows.some(r => low(r.p) === me) && !boss) return J({ ok: false, e: 'out' }, 403);
    let told = 0;
    for (const o of (Array.isArray(b.ops) ? b.ops : []).slice(0, 80)) {
      if (o.t === 'set' && host) { this.set(o); res.push('ok'); }
      else if (o.t === 'cancel' && host) { await this.st.deleteAlarm(); await this.st.deleteAll(); this.p = null; return J({ ok: true, gone: true }); }
      else if (o.t === 'sub') { this.sub(me, o); res.push('ok'); }
      else if (o.t === 'phone' && me === low(p.payer)) { p.phone = cut(o.phone, 40); res.push('ok'); }
      else if (o.t === 'mark' && (boss || low(o.p) === me)) {
        const r = p.rows.find(x => low(x.p) === low(o.p)), v = o.v ? 1 : 0;
        if (r && r.v !== v) { r.v = v; r.w = me; r.at = Date.now(); if (v && me === low(r.p) && !boss) told += r.t; }
        res.push('ok');
      } else if (o.t === 'nudge' && boss) {
        const r = this.open().find(x => low(x.p) === low(o.p)), k = low(o.p);
        if (!r) res.push('none'); else if (!p.subs[k]) res.push('nosub'); else if (Date.now() - (p.ng[k] || 0) < HOUR) res.push('wait');
        else { p.ng[k] = Date.now(); const ok = await this.remind(r); if (!ok) delete p.ng[k]; res.push(ok ? 'sent' : p.subs[k] ? 'fail' : 'nosub'); }
      } else res.push('no');
    }
    if (res.length) { await this.save(); await this.plan(); }
    if (told) this.ctx.waitUntil((async () => { const k = low(p.payer), s = p.subs[k]; if (!s) return; const T = PAY_TXT[s.lang], n = (p.rows.find(r => low(r.p) === me) || {}).p; await this.push(k, { title: T.sent, body: T.sentB(n, gel(told)), tag: 'sent-' + Date.now() }); })());
    return J({ ok: true, res, v: this.view() });
  }
  async push(k, msg) {
    const s = this.p && this.p.subs[k]; if (!s) return false;
    const r = await pushStub(this.env).fetch('https://push/internal/push-send', { method: 'POST', body: JSON.stringify({ sub: s.sub, msg: { ...msg, url: './Kvela.html#pay=' + this.p.id } }) }).then(x => x.json()).catch(() => ({ status: 0 }));
    if ((r.status === 404 || r.status === 410) && this.p && this.p.subs[k] === s) { delete this.p.subs[k]; await this.save(); }
    return r.status >= 200 && r.status < 300;
  }
  remind(r) { const s = this.p.subs[low(r.p)], T = PAY_TXT[(s || {}).lang] || PAY_TXT.ru; return this.push(low(r.p), { title: PAY_TITLE, body: T.wait(this.p.payer, gel(r.t)) + (this.p.place ? ' · ' + this.p.place : ''), tag: 'debt-' + Date.now() }); }
  // первый раз через час после итога (ночью ждём до 10:00), потом каждый день в 19:00, две недели
  next() {
    const p = this.p, now = Date.now(); if (!this.open().length || now > p.made + 14 * DAY) return p.made + 30 * DAY;
    const d = new Date(p.last ? p.last + 12 * HOUR : p.made + HOUR);
    if (p.last) { const h = new Date(d); h.setUTCHours(PAY_DAILY, 0, 0, 0); if (h < d) h.setTime(h.getTime() + DAY); return Math.max(h.getTime(), now + 60e3); }
    if (d.getUTCHours() < PAY_FROM) d.setUTCHours(PAY_FROM, 0, 0, 0);
    else if (d.getUTCHours() >= PAY_TO) { d.setTime(d.getTime() + DAY); d.setUTCHours(PAY_FROM, 0, 0, 0); }
    return Math.max(d.getTime(), now + 60e3);
  }
  async plan() { await this.st.setAlarm(this.next()); }
  async alarm() {
    const p = await this.load(); if (!p) return;
    if (Date.now() > p.made + 29 * DAY) { await this.st.deleteAll(); this.p = null; return; }
    if (Date.now() < this.next() - 61e3) { await this.plan(); return; }
    p.last = Date.now(); await this.save();
    for (const r of this.open()) await this.remind(r);
    await this.plan();
  }
}
