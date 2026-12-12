'use strict';
const http = require('http');
const https = require('https');
const dns = require('dns').promises;
const crypto = require('crypto');
const ipaddr = require('ipaddr.js');

const PORT = process.env.PORT || 10000;
const ORIGIN = process.env.ALLOWED_ORIGIN || 'https://galaxstream-player.onrender.com';
const PUBLIC_BASE = (process.env.PUBLIC_BASE_URL || 'https://galaxstream-xc-proxy.onrender.com').replace(/\/$/, '');
const API = 'https://becjnlcjrodcznucnaeg.supabase.co/functions/v1/galaxstream-api';
const API_KEY = process.env.GALAX_API_KEY || 'sb_publishable_xKGmWjayJ1aYXhb1YK15Gw_vOJCnCpN';
const XC_FIXED_SERVER = (process.env.XC_FIXED_SERVER || '').trim();

const SESSION_TTL_MS = 12 * 3600 * 1000;
const MAX_SESSIONS = 30;
const MAX_LINKS_PER_SESSION = 200000;
const MAX_REQ_PER_MIN = 20;
const MAX_BODY_BYTES = 8192;
const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
const MAX_SYNC_BYTES = 64 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const MAX_ACTIVE_IMPORTS = 4;
const MAX_ACTIVE_STREAMS = 12;
const MAX_STREAMS_PER_SESSION = 6;

const SPORTS_LEAGUES = [
  'bra.1', 'bra.2', 'bra.copa_do_brasil', 'conmebol.libertadores', 'conmebol.sudamericana',
  'uefa.champions', 'uefa.europa', 'eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'por.1', 'fifa.world'
];

const SAFE_MESSAGES = new Set([
  'Destino não permitido', 'URL inválida', 'Credenciais necessárias', 'Lista inválida',
  'Limite excedido', 'Timeout', 'Redirecionamentos excessivos'
]);

const NET_MESSAGES = {
  ENOTFOUND: 'Servidor não encontrado (DNS)',
  EAI_AGAIN: 'DNS temporariamente indisponível',
  ECONNREFUSED: 'Servidor recusou conexão',
  ECONNRESET: 'Conexão interrompida pelo fornecedor',
  ETIMEDOUT: 'Tempo de conexão excedido',
  ENETUNREACH: 'Rede do fornecedor inacessível',
  EHOSTUNREACH: 'Host do fornecedor inacessível',
  ERR_INVALID_IP_ADDRESS: 'Falha na resolução do endereço IP',
  ERR_INVALID_ARG_TYPE: 'Falha interna na conexão do proxy'
};

const sessions = new Map();
const limits = new Map();
let activeImports = 0;
let activeStreams = 0;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessions) {
    if (s.exp < now) sessions.delete(id);
  }
  limits.clear();
}, 60000).unref();

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function token() {
  return crypto.randomBytes(24).toString('hex');
}

function newSession() {
  return { id: token(), links: new Map(), exp: Date.now() + SESSION_TTL_MS, active: 0 };
}

// Ao lotar, remove uma sessão ociosa (ou a mais antiga) em vez de recusar todos.
function addSession(s) {
  if (sessions.size >= MAX_SESSIONS) {
    let victim = null;
    for (const v of sessions.values()) {
      if (v.active === 0) { victim = v; break; }
    }
    if (!victim) throw new HttpError(429, 'Todas as sessões estão ocupadas');
    sessions.delete(victim.id);
  }
  sessions.set(s.id, s);
}

function link(s, url) {
  const k = crypto.createHash('sha256').update(url).digest('hex').slice(0, 48);
  if (!s.links.has(k) && s.links.size >= MAX_LINKS_PER_SESSION) throw new HttpError(413, 'Limite de links');
  s.links.set(k, url);
  return '/stream/' + s.id + '/' + k;
}

function formatFor(url) {
  if (/\.m3u8(?:$|[?#])/i.test(url)) return 'm3u8';
  if (/\.mp4(?:$|[?#])/i.test(url)) return 'mp4';
  if (/\.flv(?:$|[?#])/i.test(url)) return 'flv';
  return 'mpegts';
}

// X-Forwarded-For: o proxy do Render acrescenta o IP real no fim da lista.
// Confirme essa regra na documentação do Render antes de publicar.
function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  return (xff.length ? xff[xff.length - 1] : req.socket.remoteAddress) || 'unknown';
}

function rateOk(req) {
  const ip = clientIp(req);
  const n = (limits.get(ip) || 0) + 1;
  limits.set(ip, n);
  if (n > MAX_REQ_PER_MIN) throw new HttpError(429, 'Limite temporário');
}

// Cabeçalho Origin não é autenticação; é só um filtro extra.
function checkOrigin(req) {
  if (req.headers.origin !== ORIGIN) throw new HttpError(403, 'Origem inválida');
}

async function readBody(stream, max) {
  if (!stream) return '';
  let n = 0;
  const parts = [];
  for await (const chunk of stream) {
    const c = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    n += c.length;
    if (n > max) {
      if (typeof stream.destroy === 'function') stream.destroy();
      throw new Error('Limite excedido');
    }
    parts.push(c);
  }
  return Buffer.concat(parts).toString('utf8');
}

async function readJson(req) {
  const text = await readBody(req, MAX_BODY_BYTES);
  let body;
  try {
    body = JSON.parse(text || '{}');
  } catch (_) {
    throw new HttpError(400, 'Requisição inválida');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Requisição inválida');
  return body;
}

function callApi(path, body, timeoutMs) {
  return fetch(API + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: API_KEY },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs)
  });
}

// Confirma no Supabase que o aparelho existe e devolve as listas dele.
async function authorizeDevice(b) {
  if (typeof b.mac_address !== 'string' || typeof b.device_key !== 'string' || !b.mac_address || !b.device_key) {
    throw new HttpError(400, 'Identificação necessária');
  }
  const res = await callApi('/sync', { mac_address: b.mac_address, device_key: b.device_key }, 30000);
  if (!res.ok) throw new HttpError(403, 'Dispositivo não autorizado');
  let data;
  try {
    data = JSON.parse(await readBody(res.body, MAX_SYNC_BYTES));
  } catch (_) {
    throw new HttpError(502, 'Resposta inválida da nuvem');
  }
  if (!data || !data.success || !Array.isArray(data.playlists)) throw new HttpError(403, 'Dispositivo não autorizado');
  return data.playlists;
}

function looksLikeM3U(raw) {
  return /^\s*#EXTM3U/i.test(raw) || /^\s*#EXTINF:/im.test(raw);
}

function publicIP(ip) {
  try {
    return ipaddr.process(ip).range() === 'unicast';
  } catch (_) {
    return false;
  }
}

async function target(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch (_) {
    throw new Error('URL inválida');
  }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.hash) throw new Error('URL inválida');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ips = await dns.lookup(host, { all: true });
  if (!ips.length || ips.some(x => !publicIP(x.address))) throw new Error('Destino não permitido');
  return { u, ip: ips.find(x => x.family === 4) || ips[0] };
}

// Conecta no IP já validado, para evitar troca de DNS depois da checagem.
async function upstream(raw, range) {
  const { u, ip } = await target(raw);
  return new Promise((resolve, reject) => {
    const client = u.protocol === 'https:' ? https : http;
    const req = client.get(u, {
      family: ip.family,
      autoSelectFamily: false,
      lookup: (hostname, opts, cb) => (opts && opts.all ? cb(null, [ip]) : cb(null, ip.address, ip.family)),
      headers: { 'User-Agent': 'Galaxstream/1.0', ...(range ? { Range: range } : {}) }
    }, res => resolve({ req, res, u }));
    req.setTimeout(20000, () => req.destroy(new Error('Timeout')));
    req.on('error', reject);
  });
}

async function follow(raw, range) {
  let current = raw;
  for (let i = 0; i < 5; i++) {
    const x = await upstream(current, range);
    const code = x.res.statusCode;
    if (code >= 300 && code < 400 && x.res.headers.location) {
      current = new URL(x.res.headers.location, x.u).href;
      x.res.destroy();
      continue;
    }
    return x;
  }
  throw new Error('Redirecionamentos excessivos');
}

async function fetchListText(href) {
  const x = await follow(href);
  if (x.res.statusCode !== 200) {
    const status = x.res.statusCode;
    x.res.destroy();
    throw new Error('Fornecedor retornou HTTP ' + status);
  }
  const raw = (await readBody(x.res, MAX_IMPORT_BYTES)).replace(/^\uFEFF/, '');
  if (!looksLikeM3U(raw)) throw new Error('Lista inválida');
  return raw;
}

async function withImportSlot(fn) {
  if (activeImports >= MAX_ACTIVE_IMPORTS) throw new HttpError(429, 'Muitas importações em andamento');
  activeImports++;
  try {
    return await fn();
  } finally {
    activeImports--;
  }
}

// Monta as linhas da lista que o cliente recebe, trocando cada URL pela rota do proxy.
function proxyLines(raw, s, sourceHref) {
  if (/^#EXT-X-/im.test(raw)) {
    return ['#EXTM3U', '#EXTINF:-1,Transmissão HLS', PUBLIC_BASE + link(s, sourceHref) + '?format=m3u8'];
  }
  return raw.split(/\r?\n/).map(line => {
    const t = line.trim();
    if (!/^https?:\/\//i.test(t)) return line;
    return PUBLIC_BASE + link(s, t) + '?format=' + formatFor(t);
  });
}

async function loadPayload(b, p) {
  if (p.payload.startsWith('#GALAXSTREAM_SOURCE:')) {
    const q = await callApi('/playlists/stream', {
      mac_address: b.mac_address,
      device_key: b.device_key,
      playlist_id: String(p.id)
    }, 90000);
    if (!q.ok) throw new HttpError(502, 'Lista indisponível na nuvem');
    return (await readBody(q.body, MAX_IMPORT_BYTES)).replace(/^\uFEFF/, '');
  }
  const trimmed = p.payload.trim();
  if (/^https?:\/\//i.test(trimmed)) return fetchListText(trimmed);
  return p.payload;
}

async function handleSports(req, res) {
  const q = new URL(req.url, 'http://localhost').searchParams;
  const league = q.get('league');
  const dates = q.get('dates') || '';
  if (!SPORTS_LEAGUES.includes(league) || !/^\d{8}-\d{8}$/.test(dates)) throw new HttpError(400, 'Consulta inválida');
  for (const host of ['site.api.espn.com', 'site.api.espn.com.br']) {
    try {
      const response = await fetch(
        `https://${host}/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${dates}&limit=100`,
        {
          signal: AbortSignal.timeout(12000),
          redirect: 'error',
          headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' }
        }
      );
      if (!response.ok) {
        console.warn('Sports HTTP', host, response.status);
        continue;
      }
      const data = await response.json();
      if (!Array.isArray(data.events)) throw new Error('Invalid scoreboard');
      return json(res, 200, { events: data.events });
    } catch (e) {
      console.warn('Sports failure', host, (e.cause && e.cause.code) || e.name);
    }
  }
  throw new HttpError(502, 'Calendário indisponível');
}

// TMDB: only fixed upstream, exact title matches, no playback URLs or credentials returned.
function tmdbMatch(rows, title, type, year) {
  const norm = v => String(v || '').normalize('NFKC').trim().toLowerCase();
  const matches = rows.filter(r => r && [r.title,r.original_title,r.name,r.original_name].some(v => norm(v) === norm(title)) && (!year || String(type === 'movie' ? r.release_date : r.first_air_date).slice(0,4) === year));
  if (matches.length !== 1) return null;
  const r = matches[0];
  return { title: String(r.title || r.name || '').slice(0,300), overview: String(r.overview || '').slice(0,4000), year: String(r.release_date || r.first_air_date || '').slice(0,4), rating: Number.isFinite(r.vote_average) && r.vote_count > 0 ? r.vote_average : null, poster: /^\/[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(r.poster_path || '') ? 'https://image.tmdb.org/t/p/w500'+r.poster_path : null };
}
const tmdbCache = new Map();
async function handleTmdb(req,res) {
  checkOrigin(req); rateOk(req);
  const b = await readJson(req);
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  if (!title || title.length > 200 || !['movie','tv'].includes(b.type)) throw new HttpError(400,'Consulta inválida');
  const year = /^\d{4}$/.test(b.year || '') ? String(b.year) : '';
  const lang = ({pt:'pt-BR',en:'en-US',hy:'hy-AM',ar:'ar-SA',de:'de-DE',fr:'fr-FR',es:'es-ES',pl:'pl-PL',it:'it-IT',sq:'sq-AL'})[b.language] || 'pt-BR';
  const token = (process.env.TMDB_READ_TOKEN || '').trim();
  if (!token) throw new HttpError(503,'TMDB não configurado');
  await authorizeDevice(b);
  const key = JSON.stringify([title,b.type,year,lang]);
  const cached = tmdbCache.get(key);
  if (cached && cached.exp > Date.now()) return json(res,200,{metadata:cached.value});
  const url = new URL('https://api.themoviedb.org/3/search/'+b.type);
  url.search = new URLSearchParams({query:title,language:lang,include_adult:'false',page:'1'}).toString();
  if (year) url.searchParams.set(b.type === 'movie' ? 'year' : 'first_air_date_year',year);
  const response = await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw new HttpError(502,'TMDB indisponível');
  const data = JSON.parse(await readBody(response.body,1024*1024));
  const value = tmdbMatch(Array.isArray(data.results)?data.results:[],title,b.type,year);
  if (tmdbCache.size >= 500) tmdbCache.delete(tmdbCache.keys().next().value);
  tmdbCache.set(key,{value,exp:Date.now()+3600000});
  return json(res,200,{metadata:value});
}

async function handleCloud(req, res) {
  checkOrigin(req);
  rateOk(req);
  const b = await readJson(req);
  if (!b.playlist_id) throw new HttpError(400, 'Identificação necessária');
  const playlists = await authorizeDevice(b);
  const p = playlists.find(v => String(v.id) === String(b.playlist_id));
  if (!p || typeof p.payload !== 'string') throw new HttpError(403, 'Lista não autorizada');
  const raw = await withImportSlot(() => loadPayload(b, p));
  if (!looksLikeM3U(raw)) throw new HttpError(422, 'Lista inválida');
  const s = newSession();
  for (const line of raw.split(/\r?\n/)) {
    const url = line.trim();
    if (/^https?:\/\//i.test(url)) link(s, url);
  }
  if (!s.links.size) throw new HttpError(422, 'Lista sem transmissões');
  addSession(s);
  json(res, 200, { session: s.id });
}

// Só aceita uma URL que já esteja em uma lista do próprio aparelho.
async function handleM3u(req, res) {
  checkOrigin(req);
  rateOk(req);
  const b = await readJson(req);
  const playlists = await authorizeDevice(b);
  const source = typeof b.url === 'string' ? b.url.trim() : '';
  if (!/^https?:\/\//i.test(source)) throw new HttpError(400, 'URL inválida');
  const owned = playlists.some(p => typeof p.payload === 'string' && p.payload.trim() === source);
  if (!owned) throw new HttpError(403, 'Lista não autorizada');
  const raw = await withImportSlot(() => fetchListText(source));
  const s = newSession();
  const lines = proxyLines(raw, s, source);
  addSession(s);
  json(res, 200, { playlist: lines.join('\n') });
}

// Servidor XC fixo pela variável XC_FIXED_SERVER; o cliente não escolhe o host.
async function handleXc(req, res) {
  checkOrigin(req);
  rateOk(req);
  const b = await readJson(req);
  await authorizeDevice(b);
  if (!XC_FIXED_SERVER) throw new HttpError(503, 'Servidor XC não configurado');
  if (typeof b.user !== 'string' || typeof b.pass !== 'string' || !b.user || !b.pass) {
    throw new HttpError(400, 'Credenciais necessárias');
  }
  const base = new URL(XC_FIXED_SERVER);
  if (typeof b.server !== 'string' || b.server.replace(/\/+$/, '') !== base.href.replace(/\/+$/, '')) throw new HttpError(400, 'Servidor XC diferente do configurado');
  const endpoint = new URL(base.href.replace(/\/$/, '') + '/get.php');
  endpoint.search = new URLSearchParams({
    username: b.user,
    password: b.pass,
    type: 'm3u_plus',
    output: 'mpegts'
  }).toString();
  const result = await withImportSlot(() => fetchXcList(endpoint, b.output));
  const s = newSession();
  const lines = proxyLines(result.raw, s, result.href);
  addSession(s);
  json(res, 200, { playlist: lines.join('\n') });
}

// EPG XC: host fixo, autenticação do dispositivo e limite de resposta.
function xcEpgEndpoint(b, configured) {
  if (!configured) throw new HttpError(503, 'Servidor XC não configurado');
  const base = new URL(configured);
  if (typeof b.server !== 'string' || b.server.replace(/\/+$/, '') !== base.href.replace(/\/+$/, '')) throw new HttpError(400, 'Servidor XC diferente do configurado');
  if (typeof b.user !== 'string' || typeof b.pass !== 'string' || !b.user || !b.pass) throw new HttpError(400, 'Credenciais necessárias');
  const endpoint = new URL(base.href.replace(/\/$/, '') + '/xmltv.php');
  endpoint.search = new URLSearchParams({username:b.user,password:b.pass}).toString();
  return endpoint;
}
async function handleXcEpg(req, res) {
  checkOrigin(req);
  rateOk(req);
  const b = await readJson(req);
  await authorizeDevice(b);
  const endpoint = xcEpgEndpoint(b, XC_FIXED_SERVER);
  const xml = await withImportSlot(async () => {
    // Não seguir redirecionamentos de uma requisição com credenciais.
    const x = await upstream(endpoint.href);
    if (x.res.statusCode !== 200) { x.res.destroy(); throw new HttpError(502, 'EPG indisponível'); }
    const raw = await readBody(x.res, 8000000);
    if (/<!DOCTYPE/i.test(raw) || !/<tv(?:\s|>)/i.test(raw)) throw new HttpError(422, 'XMLTV inválido');
    return raw;
  });
  res.writeHead(200, {'Content-Type':'application/xml; charset=utf-8'});
  res.end(xml);
}

// External EPG: exact administrator-approved URLs, never an open proxy.
function externalEpgEndpoint(raw, configured) {
  let u;
  try { u = new URL(raw); } catch (_) { throw new HttpError(400, 'URL EPG inválida'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.hash) throw new HttpError(400, 'URL EPG inválida');
  const allowed = String(configured || '').split(/\r?\n/).map(v => v.trim());
  if (!allowed.includes(u.href)) throw new HttpError(403, 'EPG não autorizado');
  return u;
}
async function handleExternalEpg(req, res) {
  checkOrigin(req);
  rateOk(req);
  const b = await readJson(req);
  await authorizeDevice(b);
  const endpoint = externalEpgEndpoint(b.url, process.env.EPG_ALLOWED_URLS);
  const xml = await withImportSlot(async () => {
    const x = await upstream(endpoint.href);
    if (x.res.statusCode !== 200) { x.res.destroy(); throw new HttpError(502, 'EPG indisponível'); }
    const raw = await readBody(x.res, 8000000);
    if (/<!DOCTYPE/i.test(raw) || !/<tv(?:\s|>)/i.test(raw)) throw new HttpError(422, 'XMLTV inválido');
    return raw;
  });
  res.writeHead(200, {'Content-Type':'application/xml; charset=utf-8'});
  res.end(xml);
}

async function fetchXcList(endpoint, preference) {
  const outputs = preference === 'm3u8' ? ['m3u8','mpegts','ts'] : preference === 'ts' ? ['ts','mpegts','m3u8'] : ['mpegts','ts','m3u8'];
  let lastError = null;
  for (const output of outputs) {
    const u = new URL(endpoint.href);
    u.searchParams.set('output', output);
    try {
      const raw = await fetchListText(u.href);
      return { raw, href: u.href };
    } catch (e) {
      lastError = e;
      const retryable = /^Fornecedor retornou HTTP (400|404|415|422)$/.test(e.message) || e.message === 'Lista inválida';
      if (!retryable) throw e;
    }
  }
  throw lastError;
}

async function handleStream(req, res, m) {
  const s = sessions.get(m[1]);
  const url = s ? s.links.get(m[2]) : null;
  if (!url || s.exp < Date.now()) throw new HttpError(401, 'Sessão expirada');
  if (activeStreams >= MAX_ACTIVE_STREAMS || s.active >= MAX_STREAMS_PER_SESSION) {
    throw new HttpError(429, 'Limite de conexões');
  }
  s.exp = Date.now() + SESSION_TTL_MS;
  activeStreams++;
  s.active++;
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      activeStreams--;
      s.active--;
    }
  };
  res.on('close', release);

  let x;
  try {
    x = await follow(url, req.headers.range);
  } catch (e) {
    release();
    throw e;
  }
  if (res.destroyed) {
    x.req.destroy();
    x.res.destroy();
    release();
    return;
  }
  res.on('close', () => {
    x.req.destroy();
    x.res.destroy();
  });

  const status = x.res.statusCode;
  if (status >= 400) {
    x.res.destroy();
    throw new HttpError(status, 'Fornecedor retornou HTTP ' + status);
  }

  const type = String(x.res.headers['content-type'] || '');
  if (/mpegurl/i.test(type) || /\.m3u8(?:$|\?)/i.test(x.u.href)) {
    const raw = await readBody(x.res, MAX_MANIFEST_BYTES);
    const rewrite = v => {
      if (v.startsWith('data:')) return v;
      const u = new URL(v, x.u);
      if (!['http:', 'https:'].includes(u.protocol)) throw new HttpError(400, 'URL inválida');
      return link(s, u.href);
    };
    const body = raw.split(/\r?\n/).map(line => {
      if (line.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_, v) => 'URI="' + rewrite(v) + '"');
      }
      const t = line.trim();
      return t ? rewrite(t) : line;
    }).join('\n');
    res.writeHead(status, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    return res.end(body);
  }

  const headers = {};
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    if (x.res.headers[k]) headers[k] = x.res.headers[k];
  }
  res.writeHead(status, headers);
  x.res.on('error', () => res.destroy());
  x.res.pipe(res);
}

function sendError(res, e) {
  const message = e && e.message ? String(e.message) : '';
  const code = String((e && (e.code || (e.cause && e.cause.code) || e.name)) || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '');
  let status = 502;
  let msg;
  if (e instanceof HttpError) {
    status = e.status;
    msg = e.message;
  } else if (SAFE_MESSAGES.has(message) || /^Fornecedor retornou HTTP \d{3}$/.test(message)) {
    msg = message;
  } else {
    msg = NET_MESSAGES[e && e.code] || 'Falha na conexão com fornecedor';
  }
  if (msg === 'Lista inválida') status = 422;
  console.warn('Request failed:', msg, 'code:', code);
  if (res.destroyed) return;
  if (res.headersSent) {
    res.destroy();
    return;
  }
  json(res, status, { error: msg });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', ORIGIN);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
    res.end();
    return;
  }

  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/health' && req.method === 'GET') return json(res, 200, { ok: true });
    if (pathname === '/sports' && req.method === 'GET') { rateOk(req); return await handleSports(req, res); }
    if (pathname === '/tmdb' && req.method === 'POST') return await handleTmdb(req, res);
    if (pathname === '/cloud' && req.method === 'POST') return await handleCloud(req, res);
    if (pathname === '/m3u' && req.method === 'POST') return await handleM3u(req, res);
    if (pathname === '/epg' && req.method === 'POST') return await handleExternalEpg(req, res);
    if (pathname === '/xc/epg' && req.method === 'POST') return await handleXcEpg(req, res);
    if (pathname === '/xc' && req.method === 'POST') return await handleXc(req, res);
    const m = pathname.match(/^\/stream\/([a-f0-9]{48})\/([a-f0-9]{48})$/);
    if (m && req.method === 'GET') return await handleStream(req, res, m);
    return json(res, 404, { error: 'Não encontrado' });
  } catch (e) {
    sendError(res, e);
  }
});

server.listen(PORT, () => {
  console.log('Galaxstream proxy ouvindo na porta ' + PORT);
});