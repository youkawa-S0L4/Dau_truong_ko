const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 3000;
const GRACE = +process.env.GRACE || 12000;      // thời gian giữ chỗ khi rớt mạng (ms)
const MAX_ROOMS = 400;

// ---- file tĩnh: nạp sẵn một lần, nén sẵn, có ETag; trang chính và service worker luôn kiểm tra bản mới ----
const ROOT = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
const TEXTY = new Set(['.html', '.js', '.json', '.webmanifest', '.svg', '.txt']);
const files = new Map();
(function load(dir, rel) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name), r = rel + '/' + e.name;
    if (e.isDirectory()) { load(p, r); continue; }
    const body = fs.readFileSync(p), ext = path.extname(e.name).toLowerCase();
    const ent = { body, type: MIME[ext] || 'application/octet-stream', etag: '"' + crypto.createHash('sha1').update(body).digest('hex').slice(0, 16) + '"', html: ext === '.html',
      cache: ext === '.png' ? 'public, max-age=604800' : 'no-cache' };
    if (TEXTY.has(ext)) {
      ent.br = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } });
      ent.gz = zlib.gzipSync(body, { level: 9 });
    }
    files.set(r, ent);
    if (r === '/index.html') files.set('/', ent);
    else if (ext === '.html') files.set(r.slice(0, -5), ent);   // /privacy.html cũng truy cập được bằng /privacy
  }
})(ROOT, '');

const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' ws: wss: https://fonts.googleapis.com https://fonts.gstatic.com; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()', 'Cross-Origin-Opener-Policy': 'same-origin' };

const clientIp = req => { const x = req.headers['x-forwarded-for']; return (x ? String(x).split(',')[0].trim() : req.socket.remoteAddress) || '?'; };
const logRate = new Map();                                   // ip -> {n, t0}
const ipConns = new Map();                                   // ip -> số kết nối websocket đang mở
const MAX_PER_IP = +process.env.MAX_PER_IP || 6;
const ALLOWED = String(process.env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
const okOrigin = (o, host) => {
  if (!o) return true;                                       // app gốc / công cụ không gửi Origin
  try { const h = new URL(o).host; if (h === host || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h)) return true; } catch (e) { return false; }
  return ALLOWED.includes(o);
};

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/healthz') { res.writeHead(200, { 'Cache-Control': 'no-store' }); return res.end('ok'); }
  // nhận báo cáo lỗi ngắn từ game (không chứa thông tin cá nhân)
  if (url === '/log' && req.method === 'POST') {
    const ip = clientIp(req), now = Date.now();
    let r = logRate.get(ip); if (!r || now - r.t0 > 60000) { r = { n: 0, t0: now }; logRate.set(ip, r); }
    if (++r.n > 20) { res.writeHead(429); return res.end(); }
    let b = ''; req.on('data', c => { b += c; if (b.length > 1500) req.destroy(); });
    req.on('end', () => { try { const o = JSON.parse(b); console.log('[client-error]', JSON.stringify({ m: String(o.m || '').slice(0, 300), v: String(o.v || '').slice(0, 20), s: String(o.s || '').slice(0, 400), ua: String(req.headers['user-agent'] || '').slice(0, 120) })); } catch (e) {} res.writeHead(204); res.end(); });
    req.on('error', () => {});
    return;
  }
  const f = files.get(url);
  if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(url === '/favicon.ico' ? 204 : 404, SEC); return res.end(); }
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, { ETag: f.etag }); return res.end(); }
  const ae = String(req.headers['accept-encoding'] || '');
  const h = { 'Content-Type': f.type, 'Cache-Control': f.cache, ETag: f.etag, Vary: 'Accept-Encoding', ...SEC };
  if (f.html || url === '/sw.js') h['Content-Security-Policy'] = CSP;
  if (url === '/sw.js') h['Service-Worker-Allowed'] = '/';
  let body = f.body;
  if (f.br && /\bbr\b/.test(ae)) { h['Content-Encoding'] = 'br'; body = f.br; }
  else if (f.gz && /\bgzip\b/.test(ae)) { h['Content-Encoding'] = 'gzip'; body = f.gz; }
  h['Content-Length'] = body.length;
  res.writeHead(200, h);
  res.end(req.method === 'HEAD' ? undefined : body);
});

const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: false, maxPayload: 8192 });
// phòng: { slots: Map(id -> {id, tk, ws, pres, timer}) }
const rooms = new Map();
let nextId = 1;

const live = (room, except) => [...room.slots.values()].filter(s => s !== except && s.ws && s.ws.readyState === 1);
const put = (ws, o) => { if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(o)); } catch (e) {} } };
const reject = (ws, t) => { put(ws, { t }); setTimeout(() => { try { ws.close(); } catch (e) {} }, 50); };

function dropSlot(name, room, slot) {
  clearTimeout(slot.timer);
  room.slots.delete(slot.id);
  for (const o of live(room)) put(o.ws, { t: 'left', peer: slot.id });
  if (!room.slots.size) rooms.delete(name);
}

wss.on('connection', (ws, req) => {
  if (!okOrigin(req.headers.origin, req.headers.host)) return ws.close(1008);
  const ip = clientIp(req);
  if ((ipConns.get(ip) || 0) >= MAX_PER_IP) return ws.close(1013);
  ipConns.set(ip, (ipConns.get(ip) || 0) + 1);
  ws.on('close', () => { const n = (ipConns.get(ip) || 1) - 1; if (n > 0) ipConns.set(ip, n); else ipConns.delete(ip); });
  const q = new URL(req.url, 'http://x').searchParams;
  let name = (q.get('room') || '').slice(0, 40); const tk = q.get('tk') || '', mode = q.get('mode') || 'join';
  if (!/^[a-z0-9]{3,40}$/i.test(name)) return ws.close();
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});

  let room = rooms.get(name), slot = null, resumed = false, created = false;
  if (tk) {
    // nối lại sau khi rớt mạng
    slot = room && [...room.slots.values()].find(s => s.tk === tk);
    if (!slot) return reject(ws, 'none');
    clearTimeout(slot.timer);
    if (slot.ws && slot.ws !== ws) { slot.ws.removeAllListeners('close'); try { slot.ws.terminate(); } catch (e) {} }
    slot.ws = ws; resumed = true;
  } else {
    if (mode === 'quick') {
      // đấu nhanh: vào phòng công khai đang chờ 1 người, không có thì mở phòng mới
      const w = [...rooms.entries()].find(([n, r]) => r.pub && r.slots.size === 1 && live(r).length === 1);
      if (w) { name = w[0]; room = w[1]; room.pub = false; }
      else {
        if (rooms.size >= MAX_ROOMS) return reject(ws, 'busy');
        name = 'q' + crypto.randomBytes(5).toString('hex'); room = { slots: new Map(), pub: true }; rooms.set(name, room); created = true;
      }
    } else if (mode === 'create') {
      if (room) return reject(ws, 'taken');
      if (rooms.size >= MAX_ROOMS) return reject(ws, 'busy');
      room = { slots: new Map() }; rooms.set(name, room);
    } else if (!room) return reject(ws, 'none');
    if (mode === 'create') created = true;
    if (room.slots.size >= 2) return reject(ws, 'full');
    slot = { id: 'p' + nextId++, tk: crypto.randomBytes(9).toString('hex'), ws, pres: {}, timer: 0, n: 0, t0: Date.now() };
    room.slots.set(slot.id, slot);
  }

  put(ws, { t: 'hi', id: slot.id, tk: slot.tk, resumed, room: name, host: created });
  for (const o of room.slots.values()) if (o !== slot) put(ws, { t: 'pres', peer: o.id, p: o.pres });
  for (const o of live(room, slot)) put(o.ws, resumed ? { t: 'back', peer: slot.id } : { t: 'pres', peer: slot.id, p: slot.pres });

  ws.on('message', raw => {
    if (slot.ws !== ws) return;
    const now = Date.now();                                   // chặn spam
    if (now - slot.t0 > 1000) { slot.t0 = now; slot.n = 0; }
    if (++slot.n > 400) return ws.terminate();
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'emit' && typeof m.topic === 'string' && m.topic.length < 32) {
      const out = JSON.stringify({ t: 'emit', topic: m.topic, data: m.data, peer: slot.id });
      for (const o of live(room, slot)) o.ws.send(out);
    } else if (m.t === 'pres' && m.p && typeof m.p === 'object') {
      Object.assign(slot.pres, m.p);
      const out = JSON.stringify({ t: 'pres', peer: slot.id, p: m.p });
      for (const o of live(room, slot)) o.ws.send(out);
    } else if (m.t === 'bye') {                               // chủ động thoát: giải phóng ngay
      slot.ws = null; dropSlot(name, room, slot); try { ws.close(); } catch (e) {}
    }
  });

  ws.on('close', () => {
    if (slot.ws !== ws) return;                               // đã bị kết nối mới thay thế
    slot.ws = null;
    for (const o of live(room, slot)) put(o.ws, { t: 'away', peer: slot.id });
    slot.timer = setTimeout(() => { if (rooms.get(name) === room && room.slots.get(slot.id) === slot) dropSlot(name, room, slot); }, GRACE);
  });
});

// dọn kết nối chết, giữ kết nối sống qua proxy, và báo "còn sống" cho client (bắt socket treo khi đổi mạng)
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
}, 20000);
setInterval(() => { for (const ws of wss.clients) put(ws, { t: 'k' }); }, 3000);

// gói miễn phí của Render ngủ sau ~15 phút không có người truy cập: tự gọi mình để khỏi phải chờ "thức dậy"
if (process.env.RENDER_EXTERNAL_URL && process.env.KEEPALIVE !== '0') {
  setInterval(() => { try { require(process.env.RENDER_EXTERNAL_URL.startsWith('https') ? 'https' : 'http').get(process.env.RENDER_EXTERNAL_URL + '/healthz', r => r.resume()).on('error', () => {}); } catch (e) {} }, 10 * 60 * 1000);
}

server.listen(PORT, () => console.log('Đấu Trường K.O. online chạy ở cổng ' + PORT));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { console.log('đang tắt…'); for (const ws of wss.clients) try { ws.close(1001); } catch (e) {} server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
