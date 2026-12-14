// «Вместе» — сервер совместного просмотра. Без зависимостей: Node.js + Server-Sent Events.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const ROOM_RE = /^[a-z0-9]{4,16}$/;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

const rooms = new Map();

function getRoom(id) {
  let r = rooms.get(id);
  if (!r) {
    r = {
      id,
      clients: new Map(), // connId -> {uid, name, res}
      state: { src: null, playing: false, time: 0, at: Date.now(), by: null, v: 0 },
      chat: [],
      emptySince: null,
    };
    rooms.set(id, r);
  }
  return r;
}

function send(res, ev, data) { res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`); }
function broadcast(room, ev, data) {
  data.now = Date.now();
  for (const c of room.clients.values()) send(c.res, ev, data);
}
function userList(room) {
  const seen = new Map();
  for (const c of room.clients.values()) seen.set(c.uid, { uid: c.uid, name: c.name });
  return [...seen.values()];
}
function sys(room, text) { pushChat(room, { sys: true, text }); }
function pushChat(room, msg) {
  msg.id = crypto.randomBytes(4).toString('hex');
  msg.ts = Date.now();
  room.chat.push(msg);
  if (room.chat.length > 100) room.chat.shift();
  broadcast(room, 'chat', { msg });
}
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const num = (x) => (Number.isFinite(+x) && +x >= 0 ? +x : 0);

function cleanSrc(src) {
  if (!src || typeof src !== 'object') return null;
  const type = ['yt', 'vk', 'file'].includes(src.type) ? src.type : null;
  if (!type) return null;
  const out = { type, title: clean(src.title, 120) };
  if (type === 'yt') { if (!/^[\w-]{11}$/.test(src.id)) return null; out.id = src.id; }
  if (type === 'vk') {
    if (!/^-?\d+$/.test(src.oid) || !/^\d+$/.test(src.id)) return null;
    out.oid = src.oid; out.id = src.id; out.hash = /^[\w]{0,40}$/.test(src.hash || '') ? src.hash || '' : '';
  }
  if (type === 'file') { if (!/^https?:\/\//.test(src.url)) return null; out.url = clean(src.url, 1000); }
  return out;
}

function handleAction(room, uid, a) {
  const c = [...room.clients.values()].find((x) => x.uid === uid);
  const name = c ? c.name : 'Кто-то';
  const st = room.state;
  const setState = (patch) => {
    Object.assign(st, patch, { at: Date.now(), by: uid, v: st.v + 1 });
    broadcast(room, 'state', { state: st });
  };
  switch (a.type) {
    case 'load': {
      const src = cleanSrc(a.src);
      if (!src) return;
      setState({ src, playing: false, time: num(a.time) });
      sys(room, `${name} включает видео${src.title ? ': ' + src.title : ''}`);
      break;
    }
    case 'play': setState({ playing: true, time: num(a.time) }); break;
    case 'pause': setState({ playing: false, time: num(a.time) }); break;
    case 'seek': setState({ time: num(a.time), playing: a.playing === undefined ? st.playing : !!a.playing }); break;
    case 'title': if (st.src && !st.src.title) { st.src.title = clean(a.title, 120); } break;
    case 'chat': {
      const text = clean(a.text, 500);
      if (!text) break;
      const msg = { uid, name, text };
      const orig = a.replyTo && room.chat.find((m) => m.id === a.replyTo && !m.sys);
      if (orig) msg.reply = { id: orig.id, uid: orig.uid, name: orig.name, text: orig.text.slice(0, 140) };
      pushChat(room, msg);
      break;
    }
    case 'dbg': { // ВРЕМЕННО: журнал событий телефона для поиска паузы
      if (!Array.isArray(a.items)) break;
      const log = (room.dbg ||= []);
      for (const it of a.items.slice(0, 60)) log.push(clean(name, 24) + ' ' + clean(it, 300));
      if (log.length > 1500) log.splice(0, log.length - 1500);
      break;
    }
    case 'react': {
      const e = clean(a.emoji, 8);
      if (e) broadcast(room, 'react', { emoji: e, name });
      break;
    }
    case 'rename': {
      const nn = clean(a.name, 24);
      if (!nn) return;
      const old = name;
      for (const x of room.clients.values()) if (x.uid === uid) x.name = nn;
      broadcast(room, 'users', { users: userList(room) });
      if (old !== nn) sys(room, `${old} теперь ${nn}`);
      break;
    }
  }
}

function serveStatic(req, res, file) {
  const p = path.normalize(path.join(PUB, file));
  if (!p.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(p, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);

  // Поток событий комнаты
  if (url.pathname === '/events') {
    const id = url.searchParams.get('room') || '';
    const uid = clean(url.searchParams.get('uid'), 40);
    const name = clean(url.searchParams.get('name'), 24) || 'Гость';
    if (!ROOM_RE.test(id) || !uid) { res.writeHead(400); return res.end(); }
    const room = getRoom(id);
    const connId = crypto.randomBytes(6).toString('hex');
    res.writeHead(200, {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    const known = (room.seen ||= new Set());
    const wasHere = userList(room).some((u) => u.uid === uid) || (known.has(uid) && !room.left?.has(uid));
    known.add(uid);
    room.left?.delete(uid);
    room.clients.set(connId, { uid, name, res });
    room.emptySince = null;
    send(res, 'init', { state: room.state, chat: room.chat, users: userList(room), now: Date.now() });
    broadcast(room, 'users', { users: userList(room) });
    if (!wasHere) sys(room, `${name} заходит в комнату`);
    const ping = setInterval(() => { res.write(`: ping\n\n`); send(res, 'tick', { now: Date.now() }); }, 15000);
    req.on('close', () => {
      clearInterval(ping);
      room.clients.delete(connId);
      broadcast(room, 'users', { users: userList(room) });
      // Сообщаем о выходе, только если человек не вернулся за 8 секунд (обновил страницу — не считается)
      setTimeout(() => {
        if (!userList(room).some((u) => u.uid === uid) && !room.left?.has(uid)) {
          (room.left ||= new Set()).add(uid);
          sys(room, `${name} выходит`);
        }
      }, 8000);
      if (room.clients.size === 0) room.emptySince = Date.now();
    });
    return;
  }

  // Действия: POST /api/<room>
  if (parts[0] === 'api' && req.method === 'POST') {
    const id = parts[1] || '';
    if (!ROOM_RE.test(id) || !rooms.has(id)) { res.writeHead(404); return res.end(); }
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 10000) req.destroy(); });
    req.on('end', () => {
      try {
        const a = JSON.parse(body);
        handleAction(rooms.get(id), clean(a.uid, 40), a);
        res.writeHead(204); res.end();
      } catch { res.writeHead(400); res.end(); }
    });
    return;
  }

  // ВРЕМЕННО: журнал событий комнаты
  if (parts[0] === 'dbg' && ROOM_RE.test(parts[1] || '')) {
    const room = rooms.get(parts[1]);
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(room && room.dbg ? room.dbg.join('\n') : '(пусто)');
  }
  if (url.pathname === '/time') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ now: Date.now() }));
  }

  // Страницы
  if (url.pathname === '/' || parts[0] === 'r') return serveStatic(req, res, 'index.html');
  return serveStatic(req, res, url.pathname);
});

// Удаляем пустые комнаты через 30 минут
setInterval(() => {
  const now = Date.now();
  for (const [id, r] of rooms) if (r.clients.size === 0 && r.emptySince && now - r.emptySince > 30 * 60e3) rooms.delete(id);
}, 60e3);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`«Вместе» запущен: http://localhost:${PORT}`);
  const nets = require('os').networkInterfaces();
  for (const list of Object.values(nets)) for (const n of list || [])
    if (n.family === 'IPv4' && !n.internal) console.log(`  в домашней сети: http://${n.address}:${PORT}`);
});
