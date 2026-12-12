// Gastos do Mês — servidor de notificações (Cloudflare Worker, plano grátis)
// - /vapid    GET  : chave pública para o app se inscrever
// - /register POST : salva a inscrição do celular + as contas fixas (exige login do Firebase)
// - /sync     POST : atualiza só as contas fixas (pagas/a pagar)
// - /test     POST : manda uma notificação de teste para o próprio usuário
// - cron (a cada hora): às 9h de Dublin avisa as contas que vencem no dia e não foram pagas
// Precisa de um KV ligado com o nome KV. As chaves VAPID são criadas sozinhas no 1º uso.

const PROJECT = 'gastos-do-mes-3dcb1';
const ALLOWED = ['felipeperoniluiz@gmail.com', 'renatabecker13@gmail.com']; // só o casal usa o servidor
const ORIGINS = ['https://felipeperoniluiz-droid.github.io'];
const HOUR = 9, TZ = 'Europe/Dublin';
const WD = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const te = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ub64 = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

function cors(req, res) {
  const o = req.headers.get('Origin');
  const h = new Headers(res.headers);
  if (ORIGINS.includes(o)) { h.set('Access-Control-Allow-Origin', o); h.set('Vary', 'Origin'); }
  h.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  h.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  return new Response(res.body, { status: res.status, headers: h });
}
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });

/* ---------- chaves VAPID (criadas uma vez, guardadas no KV) ---------- */
async function vapid(env) {
  let k = await env.KV.get('vapid', 'json');
  if (!k) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const pub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
    k = { priv, pub };
    await env.KV.put('vapid', JSON.stringify(k));
  }
  return k;
}

/* ---------- login do Firebase (token do usuário) ---------- */
async function firebaseUid(req) {
  const t = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const [h, p, s] = t.split('.');
  if (!s) throw new Error('sem token');
  const head = JSON.parse(new TextDecoder().decode(ub64(h))), body = JSON.parse(new TextDecoder().decode(ub64(p)));
  const now = Math.floor(Date.now() / 1000);
  if (body.aud !== PROJECT || body.iss !== 'https://securetoken.google.com/' + PROJECT || body.exp < now || !body.sub) throw new Error('token inválido');
  if (!ALLOWED.includes(String(body.email || '').toLowerCase())) throw new Error('usuário não autorizado');
  const jwks = await (await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com', { cf: { cacheTtl: 3600 } })).json();
  const jwk = (jwks.keys || []).find(k => k.kid === head.kid);
  if (!jwk) throw new Error('chave desconhecida');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, ub64(s), te.encode(h + '.' + p));
  if (!ok) throw new Error('assinatura inválida');
  return body.sub;
}

/* ---------- Web Push (RFC 8291 aes128gcm + VAPID) ---------- */
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
export async function encrypt(sub, payload) {
  const uaPub = ub64(sub.keys.p256dh), auth = ub64(sub.keys.auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(auth, secret, cat(te.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(te.encode(payload), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]);
  return cat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}
async function vapidAuth(env, endpoint) {
  const k = await vapid(env);
  const aud = new URL(endpoint).origin;
  const h = b64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const c = b64u(te.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:felipeperoniluiz@gmail.com' })));
  const key = await crypto.subtle.importKey('jwk', k.priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(h + '.' + c));
  return `vapid t=${h}.${c}.${b64u(sig)}, k=${k.pub}`;
}
async function sendPush(env, sub, msg) {
  const body = await encrypt(sub, JSON.stringify(msg));
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '43200', Urgency: 'high', Authorization: await vapidAuth(env, sub.endpoint) },
    body,
  });
  return r.status;
}
async function pushUser(env, uid, msg) {
  const u = await env.KV.get('u:' + uid, 'json');
  if (!u || !u.subs || !u.subs.length) return { sent: 0 };
  let sent = 0; const keep = [];
  for (const s of u.subs) {
    const st = await sendPush(env, s, msg).catch(() => 0);
    if (st === 404 || st === 410) continue; // inscrição expirou
    keep.push(s); if (st >= 200 && st < 300) sent++;
  }
  if (keep.length !== u.subs.length) { u.subs = keep; await env.KV.put('u:' + uid, JSON.stringify(u)); }
  return { sent };
}

/* ---------- quais contas vencem hoje ---------- */
function dublinNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  const iso = `${p.year}-${p.month}-${p.day}`;
  return { iso, hour: +p.hour, wday: new Date(iso + 'T12:00:00Z').getUTCDay(), day: +p.day, days: new Date(+p.year, +p.month, 0).getDate() };
}
function fmt(v, cur) { try { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: cur || 'EUR' }).format(v); } catch (_) { return v + ' ' + cur; } }
function parcN(b, iso) { const [y, mo] = b.start.split('-').map(Number); return ((+iso.slice(0, 4) - y) * 12 + (+iso.slice(5, 7) - mo) + 1) + '/' + b.n; }
function dueToday(bills, n) {
  const m = n.iso.slice(0, 7);
  const inParc = b => { if (b.freq !== 'parcelado') return true; const [y, mo] = String(b.start || '').split('-').map(Number); if (!y) return false;
    const idx = (+m.slice(0, 4) - y) * 12 + (+m.slice(5) - mo); return idx >= 0 && idx < (+b.n || 0); };
  return (bills || []).filter(inParc).filter(b => b.freq === 'semanal'
    ? +b.wday === n.wday && !(b.paidWeeks || []).includes(n.iso)
    : (+b.day === n.day || (+b.day > n.days && n.day === n.days)) && !(b.paidMonths || []).includes(m));
}
async function runDaily(env, force) {
  const n = dublinNow();
  if (!force && n.hour !== HOUR) return { skipped: n };
  if (!force && (await env.KV.get('ran:' + n.iso))) return { already: n.iso };
  const list = await env.KV.list({ prefix: 'u:' });
  const out = [];
  for (const k of list.keys) {
    const u = await env.KV.get(k.name, 'json'); if (!u) continue;
    const due = dueToday(u.bills, n);
    if (!due.length) continue;
    const area = b => b.area === 'rb' ? 'RB · ' : b.area === 'casal' ? 'Casal · ' : '';
    const msg = due.length === 1
      ? { title: '🔔 ' + area(due[0]) + due[0].name + ' vence hoje', body: fmt(due[0].amount, due[0].currency) + (due[0].freq === 'semanal' ? ' · toda ' + WD[+due[0].wday] : due[0].freq === 'parcelado' ? ' · parcela ' + parcN(due[0], n.iso) : '') + ' — toque para marcar como pago', url: due[0].area === 'rb' ? '?v=rbfix' : '?v=fixos' }
      : { title: '🔔 ' + due.length + ' contas vencem hoje', body: due.map(b => area(b) + b.name + ' ' + fmt(b.amount, b.currency)).join(' · '), url: due.some(b => b.area === 'rb') ? '?v=rbfix' : '?v=fixos' };
    msg.tag = 'fixos-' + n.iso;
    out.push({ uid: k.name, ...(await pushUser(env, k.name.slice(2), msg)) });
  }
  if (!force) await env.KV.put('ran:' + n.iso, '1', { expirationTtl: 3 * 86400 });
  return { day: n.iso, out };
}

const cleanBills = a => (Array.isArray(a) ? a : []).slice(0, 60).map(b => ({
  id: String(b.id || '').slice(0, 40), name: String(b.name || '').slice(0, 60), amount: +b.amount || 0, currency: String(b.currency || 'EUR').slice(0, 3),
  freq: ['semanal', 'parcelado'].includes(b.freq) ? b.freq : 'mensal', wday: +b.wday || 0, day: +b.day || 1,
  start: String(b.start || '').slice(0, 7), n: Math.min(240, +b.n || 0), area: ['rb', 'casal', 'eu'].includes(b.area) ? b.area : 'eu',
  paidWeeks: (b.paidWeeks || []).slice(-60).map(String), paidMonths: (b.paidMonths || []).slice(-24).map(String),
}));

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return cors(req, new Response(null, { status: 204 }));
    const url = new URL(req.url);
    try {
      if (url.pathname === '/vapid') return cors(req, json({ key: (await vapid(env)).pub }));
      if (url.pathname === '/rate') { // cotação para euros (reserva, caso o navegador não alcance o serviço direto)
        const from = (url.searchParams.get('from') || '').replace(/[^A-Za-z]/g, '').slice(0, 3).toLowerCase();
        const date = (url.searchParams.get('date') || '').replace(/[^0-9-]/g, '').slice(0, 10);
        if (!from) return cors(req, json({ error: 'moeda' }, 400));
        const r = await fetch(`https://api.frankfurter.dev/v2/rate/${from}/eur${date ? '?date=' + date : ''}`, { cf: { cacheTtl: 86400 } });
        return cors(req, new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json' } }));
      }
      if (req.method !== 'POST') return cors(req, json({ ok: true, app: 'gastos-push' }));
      const uid = await firebaseUid(req);
      const data = await req.json().catch(() => ({}));
      const k = 'u:' + uid, u = (await env.KV.get(k, 'json')) || { subs: [], bills: [] };
      if (url.pathname === '/register') {
        const s = data.sub;
        if (!s || !s.endpoint || !s.keys || !s.keys.p256dh || !s.keys.auth || !/^https:\/\//.test(s.endpoint)) return cors(req, json({ error: 'inscrição inválida' }, 400));
        u.subs = [...u.subs.filter(x => x.endpoint !== s.endpoint), { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }].slice(-5);
        if (data.bills) u.bills = cleanBills(data.bills);
        await env.KV.put(k, JSON.stringify(u));
        return cors(req, json({ ok: true, devices: u.subs.length }));
      }
      if (url.pathname === '/sync') {
        const nb = JSON.stringify(cleanBills(data.bills));
        if (nb !== JSON.stringify(u.bills)) { u.bills = JSON.parse(nb); await env.KV.put(k, JSON.stringify(u)); }
        return cors(req, json({ ok: true }));
      }
      if (url.pathname === '/unregister') {
        u.subs = u.subs.filter(x => x.endpoint !== (data.endpoint || ''));
        await env.KV.put(k, JSON.stringify(u));
        return cors(req, json({ ok: true }));
      }
      if (url.pathname === '/budget') { // alerta de orçamento: 80% e 100%
        const space = ['eu', 'casal', 'rb'].includes(data.space) ? data.space : 'eu', level = +data.level === 100 ? 100 : 80;
        const month = String(data.month || '').slice(0, 7), cur = String(data.cur || 'EUR').slice(0, 3), spent = +data.spent || 0, budget = +data.budget || 0;
        if (!/^\d{4}-\d{2}$/.test(month) || !(budget > 0)) return cors(req, json({ error: 'dados' }, 400));
        const dk = 'al:' + (space === 'casal' ? 'casal' : uid + ':' + space) + ':' + month + ':' + cur + ':' + level;
        if (await env.KV.get(dk)) return cors(req, json({ ok: true, dup: true }));
        await env.KV.put(dk, '1', { expirationTtl: 45 * 86400 });
        const nome = { eu: 'pessoal', casal: 'do casal', rb: 'da RB' }[space];
        const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
        const mesNome = MESES[+month.slice(5) - 1];
        const msg = level === 100
          ? { title: '🚨 Orçamento ' + nome + ' estourado', body: fmt(spent, cur) + ' de ' + fmt(budget, cur) + ' em ' + mesNome + ' — passou ' + fmt(spent - budget, cur) + '.' }
          : { title: '⚠️ Orçamento ' + nome + ': ' + Math.floor(spent / budget * 100) + '% usado', body: fmt(spent, cur) + ' de ' + fmt(budget, cur) + ' em ' + mesNome + ' — restam ' + fmt(budget - spent, cur) + '.' };
        msg.url = space === 'rb' ? '?v=rb' : space === 'casal' ? '?v=casal' : '?v=eu'; msg.tag = 'orc-' + space + '-' + month;
        let targets = [uid];
        if (space === 'casal') targets = (await env.KV.list({ prefix: 'u:' })).keys.map(k => k.name.slice(2));
        let sent = 0; for (const t of targets) sent += (await pushUser(env, t, msg)).sent;
        return cors(req, json({ ok: true, sent }));
      }
      if (url.pathname === '/backup') { // cópia semanal dos dados (sem fotos); guarda ~9 semanas
        const body = JSON.stringify(data);
        if (body.length > 20 * 1024 * 1024) return cors(req, json({ error: 'backup grande demais' }, 413));
        const day = new Date().toISOString().slice(0, 10);
        await env.KV.put('bk:' + uid + ':' + day, body, { expirationTtl: 63 * 86400 });
        return cors(req, json({ ok: true, day, bytes: body.length }));
      }
      if (url.pathname === '/test') {
        const r = await pushUser(env, uid, { title: '🔔 Notificações ativadas', body: 'Você vai receber aqui o aviso das contas fixas no dia do vencimento, às 9h.', url: '?v=rbfix', tag: 'teste' });
        return cors(req, json({ ok: true, ...r }));
      }
      return cors(req, json({ error: 'rota desconhecida' }, 404));
    } catch (e) {
      return cors(req, json({ error: String(e.message || e) }, 401));
    }
  },
  async scheduled(ev, env, ctx) { ctx.waitUntil(runDaily(env, false)); },
};
