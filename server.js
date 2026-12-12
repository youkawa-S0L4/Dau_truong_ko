const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 3000;
const GRACE = +process.env.GRACE || 12000;      // thời gian giữ chỗ khi rớt mạng (ms)
const MAX_ROOMS = 400;

// ---- trang web: nén sẵn một lần, có ETag để lần sau chỉ tải lại khi đổi ----
const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
const etag = '"' + crypto.createHash('sha1').update(html).digest('hex').slice(0, 16) + '"';
const br = zlib.brotliCompressSync(html, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } });
const gz = zlib.gzipSync(html, { level: 9 });

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/healthz') { res.writeHead(200, { 'Cache-Control': 'no-store' }); return res.end('ok'); }
  if (url !== '/' && url !== '/index.html') { res.writeHead(url === '/favicon.ico' ? 204 : 404); return res.end(); }
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
  const ae = String(req.headers['accept-encoding'] || '');
  const h = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ETag: etag, Vary: 'Accept-Encoding' };
  let body = html;
  if (/\bbr\b/.test(ae)) { h['Content-Encoding'] = 'br'; body = br; }
  else if (/\bgzip\b/.test(ae)) { h['Content-Encoding'] = 'gzip'; body = gz; }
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
  const q = new URL(req.url, 'http://x').searchParams;
  const name = (q.get('room') || '').slice(0, 40), tk = q.get('tk') || '', mode = q.get('mode') || 'join';
  if (!/^[a-z0-9]{3,40}$/i.test(name)) return ws.close();
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});

  let room = rooms.get(name), slot = null, resumed = false;
  if (tk) {
    // nối lại sau khi rớt mạng
    slot = room && [...room.slots.values()].find(s => s.tk === tk);
    if (!slot) return reject(ws, 'none');
    clearTimeout(slot.timer);
    if (slot.ws && slot.ws !== ws) { slot.ws.removeAllListeners('close'); try { slot.ws.terminate(); } catch (e) {} }
    slot.ws = ws; resumed = true;
  } else {
    if (mode === 'create') {
      if (room) return reject(ws, 'taken');
      if (rooms.size >= MAX_ROOMS) return reject(ws, 'busy');
      room = { slots: new Map() }; rooms.set(name, room);
    } else if (!room) return reject(ws, 'none');
    if (room.slots.size >= 2) return reject(ws, 'full');
    slot = { id: 'p' + nextId++, tk: crypto.randomBytes(9).toString('hex'), ws, pres: {}, timer: 0, n: 0, t0: Date.now() };
    room.slots.set(slot.id, slot);
  }

  put(ws, { t: 'hi', id: slot.id, tk: slot.tk, resumed });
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
