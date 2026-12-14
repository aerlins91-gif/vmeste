'use strict';
const $ = (id) => document.getElementById(id);
const ALPH = 'abcdefghijkmnpqrstuvwxyz23456789';
const rnd = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => ALPH[x % ALPH.length]).join('');
const uid = localStorage.getItem('uid') || (localStorage.setItem('uid', rnd(12)), localStorage.getItem('uid'));
let myName = localStorage.getItem('name') || '';

/* ---------------- утилиты ---------------- */
function loadScript(src) {
  return new Promise((ok, err) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = err;
    document.head.appendChild(s);
  });
}
function fmt(t) {
  t = Math.max(0, Math.floor(t || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}
function color(str) {
  let h = 0;
  for (const c of str) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 70% 62%)`;
}
let toastT;
function toast(text) {
  const el = $('toast');
  el.textContent = text; el.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2600);
}
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  return Promise.resolve();
}

/* ---------------- разбор ссылок ---------------- */
function parseTime(v) {
  if (!v) return 0;
  if (/^\d+$/.test(v)) return +v;
  const m = v.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/);
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
}
function parseSrc(text) {
  text = text.trim();
  let m = text.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/)([\w-]{11})/);
  if (m) {
    const t = text.match(/[?&](?:t|start)=([\dhms]+)/);
    return { src: { type: 'yt', id: m[1] }, time: parseTime(t && t[1]) };
  }
  // VK: код вставки или прямая ссылка на video_ext.php
  m = text.match(/video_ext\.php\?([^"'\s<>]+)/);
  if (m) {
    const p = new URLSearchParams(m[1].replace(/&amp;/g, '&'));
    if (p.get('oid') && p.get('id')) return { src: { type: 'vk', oid: p.get('oid'), id: p.get('id'), hash: p.get('hash') || '' }, time: parseTime(p.get('t')) };
  }
  // VK: vk.com/video-123_456, vkvideo.ru/video-123_456, ?z=video-123_456, clip-123_456
  m = text.match(/(?:vk\.com|vkvideo\.ru|vk\.ru)\S*?(?:video|clip)(-?\d+)_(\d+)/);
  if (m) {
    const h = text.match(/[?&]hash=(\w+)/);
    return { src: { type: 'vk', oid: m[1], id: m[2], hash: h ? h[1] : '' }, time: 0 };
  }
  if (/^https?:\/\/\S+\.(mp4|webm|mov|ogg|m4v)(\?\S*)?$/i.test(text)) return { src: { type: 'file', url: text }, time: 0 };
  return null;
}
const srcKey = (s) => (s ? `${s.type}:${s.id || ''}:${s.oid || ''}:${s.url || ''}` : '');

/* ---------------- плееры ---------------- */
let ytApiP, vkApiP;
function ytApi() {
  if (!ytApiP) ytApiP = new Promise((ok, err) => {
    if (window.YT && YT.Player) return ok();
    window.onYouTubeIframeAPIReady = ok;
    loadScript('https://www.youtube.com/iframe_api').catch(err);
  });
  return ytApiP;
}
function vkApi() {
  if (!vkApiP) vkApiP = window.VK && VK.VideoPlayer ? Promise.resolve() : loadScript('https://vk.com/js/api/videoplayer.js');
  return vkApiP;
}

class YTPlayer {
  constructor(host, src, h) {
    this.ready = false; this.st = -1;
    const div = document.createElement('div');
    host.appendChild(div);
    ytApi().then(() => {
      this.p = new YT.Player(div, {
        videoId: src.id,
        // fs: 0 — прячем кнопку полноэкранного режима YouTube, вместо неё наша ⛶ (с чатом поверх)
        playerVars: { playsinline: 1, rel: 0, autoplay: 0, fs: 0, enablejsapi: 1, origin: location.origin },
        events: {
          onReady: () => {
            this.ready = true; h.ready();
            const d = this.p.getVideoData && this.p.getVideoData();
            if (d && d.title) h.title(d.title);
          },
          onStateChange: (e) => {
            const prev = this.st; this.st = e.data;
            if (e.data === 1) h.play();
            else if (e.data === 2 && prev !== 2) h.pause();
          },
          onError: (e) => h.error(e.data === 101 || e.data === 150 ? 'Автор запретил показывать это видео на других сайтах' : 'YouTube не может показать это видео'),
        },
      });
    }).catch(() => h.error('Не загрузился YouTube'));
  }
  play() { this.p && this.p.playVideo(); }
  pause() { this.p && this.p.pauseVideo(); }
  seek(t) { this.p && this.p.seekTo(t, true); }
  mute() { this.p && this.p.mute(); }
  unmute() { this.p && this.p.unMute(); }
  isMuted() { return this.p ? this.p.isMuted() : false; }
  time() { return this.ready ? this.p.getCurrentTime() || 0 : 0; }
  duration() { return this.ready ? this.p.getDuration() || 0 : 0; }
  isPlaying() { return this.st === 1; }
  wantsPlay() { return this.st === 1 || this.st === 3; }
  destroy() { try { this.p && this.p.destroy(); } catch {} }
}

class VKPlayer {
  constructor(host, src, h) {
    this.ready = false; this.st = 'unstarted'; this.t = 0; this.d = 0; this.muted = false;
    const f = document.createElement('iframe');
    f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture; screen-wake-lock';
    f.setAttribute('allowfullscreen', '');
    f.src = `https://vk.com/video_ext.php?oid=${src.oid}&id=${src.id}${src.hash ? '&hash=' + src.hash : ''}&js_api=1`;
    host.appendChild(f);
    const fallback = setTimeout(() => {
      if (!this.ready) { this.ready = true; h.ready(); h.error('VK не ответил — синхронизация может работать хуже. Если видео не видно, возьми код через «Поделиться → Экспортировать»'); }
    }, 9000);
    vkApi().then(() => {
      this.p = VK.VideoPlayer(f);
      this.p.on('inited', () => {
        clearTimeout(fallback);
        if (!this.ready) { this.ready = true; h.ready(); }
      });
      if (window.__dbg) for (const ev of ['inited', 'started', 'resumed', 'paused', 'ended', 'error', 'timeupdate']) this.p.on(ev, (e) => { if (ev !== 'timeupdate' || Math.random() < 0.05) window.__dbg('vk:' + ev, e && typeof e.time === 'number' ? e.time.toFixed(1) : ''); });
      this.p.on('started', () => { this.st = 'playing'; h.play(); });
      this.p.on('resumed', () => { this.st = 'playing'; h.play(); });
      this.p.on('paused', () => { this.st = 'paused'; h.pause(); });
      this.p.on('ended', () => { this.st = 'ended'; });
      this.p.on('timeupdate', (e) => { if (e && typeof e.time === 'number') this.t = e.time; });
      this.p.on('error', () => h.error('VK не может показать это видео здесь (возможно, встраивание запрещено)'));
    }).catch(() => h.error('Не загрузился плеер VK'));
  }
  call(fn, ...a) { try { return this.p && this.p[fn] ? this.p[fn](...a) : undefined; } catch { return undefined; } }
  play() { this.call('play'); }
  pause() { this.call('pause'); }
  seek(t) { this.call('seek', t); this.t = t; }
  mute() { this.call('mute'); this.muted = true; }
  unmute() { this.call('unmute'); this.muted = false; }
  isMuted() { return this.muted; }
  time() { const v = this.call('getCurrentTime'); return typeof v === 'number' ? v : this.t; }
  duration() { const v = this.call('getDuration'); return typeof v === 'number' ? v : this.d; }
  isPlaying() { const s = this.call('getState'); if (typeof s === 'string') this.st = s; return this.st === 'playing'; }
  wantsPlay() { return this.isPlaying(); }
  destroy() { try { this.p && this.p.destroy && this.p.destroy(); } catch {} }
}

class FilePlayer {
  constructor(host, src, h) {
    const v = this.v = document.createElement('video');
    v.src = src.url; v.controls = true; v.playsInline = true; v.preload = 'auto';
    host.appendChild(v);
    this.ready = false;
    v.addEventListener('loadedmetadata', () => { if (!this.ready) { this.ready = true; h.ready(); } });
    v.addEventListener('play', () => h.play());
    v.addEventListener('pause', () => h.pause());
    v.addEventListener('error', () => h.error('Видео по ссылке не открывается'));
  }
  play() { const p = this.v.play(); if (p && p.catch) p.catch(() => {}); }
  pause() { this.v.pause(); }
  seek(t) { this.v.currentTime = t; }
  mute() { this.v.muted = true; }
  unmute() { this.v.muted = false; }
  isMuted() { return this.v.muted; }
  time() { return this.v.currentTime || 0; }
  duration() { return this.v.duration || 0; }
  isPlaying() { return !this.v.paused && !this.v.ended && this.v.readyState > 2; }
  wantsPlay() { return !this.v.paused; }
  destroy() { this.v.pause(); this.v.removeAttribute('src'); this.v.load(); }
}

/* ---------------- лобби ---------------- */
function showLobby() {
  $('lobby').hidden = false;
  $('createBtn').onclick = () => { location.href = '/r/' + rnd(6); };
  $('joinForm').onsubmit = (e) => {
    e.preventDefault();
    const v = $('joinCode').value.trim().toLowerCase();
    const m = v.match(/\/r\/([a-z0-9]{4,16})/) || v.match(/^([a-z0-9]{4,16})$/);
    if (m) location.href = '/r/' + m[1]; else toast('Не похоже на код комнаты');
  };
}

/* ---------------- комната ---------------- */
function showRoom(roomId) {
  $('room').hidden = false;
  document.title = 'Вместе — комната ' + roomId;

  let es = null, state = null, offset = 0, player = null, curKey = null;
  let suppressUntil = 0, lastT = null, lastAt = 0, lastPlaying = false, pauseTimer = null, blockTimer = null, seeking = false;
  const now = () => Date.now() + offset;
  const expected = () => (!state ? 0 : state.playing ? state.time + Math.max(0, now() - state.at) / 1000 : state.time);
  // Пауза, которую телефон сам ставит при входе в полный экран, выходе из него или повороте,
  // не нажата человеком: её не рассылаем всем, а продолжаем смотреть
  // ВРЕМЕННО: журнал событий, уходит на сервер, читается по /dbg/<комната>
  let fsGuardUntil = 0;
  const dbgQ = [], t0 = Date.now();
  const dbg = (e, d = '') => {
    const pt = player && player.ready ? (+player.time() || 0).toFixed(1) : '-';
    dbgQ.push(`+${((Date.now() - t0) / 1000).toFixed(1)}s ${e} ${d} | room:${state ? (state.playing ? 'play' : 'pause') : '?'} pl:${pt} guard:${Date.now() < fsGuardUntil ? 1 : 0} sup:${Date.now() < suppressUntil ? 1 : 0} fs:${$('room').classList.contains('fs') ? 1 : 0} kb:${$('room').classList.contains('kb') ? 1 : 0}`);
  };
  const caller = () => ((new Error().stack || '').split('\n').slice(2, 4).map((l) => l.replace(/^.*?(\w*)@.*:(\d+):\d+.*$/, '$1:$2').replace(/^\s*at (\S+).*:(\d+):\d+\)?$/, '$1:$2')).join(' < '));
  window.__dbg = dbg;
  setInterval(() => { if (dbgQ.length) post({ type: 'dbg', items: dbgQ.splice(0, 50) }); }, 2000);
  dbg('open', navigator.userAgent.slice(0, 120) + ' ' + innerWidth + 'x' + innerHeight);
  setInterval(() => dbg('beat', player && player.ready ? 'playing:' + player.isPlaying() : ''), 10000);
  document.addEventListener('visibilitychange', () => dbg('visibility', document.visibilityState));
  addEventListener('pagehide', () => dbg('pagehide'));
  addEventListener('blur', () => dbg('win-blur', document.activeElement && document.activeElement.tagName));
  addEventListener('focus', () => dbg('win-focus'));
  addEventListener('resize', () => dbg('resize', innerWidth + 'x' + innerHeight));
  addEventListener('orientationchange', () => dbg('orientation'));
  let lastTouch = 0;
  document.addEventListener('touchstart', (e) => { if (Date.now() - lastTouch < 300) return; lastTouch = Date.now(); const t = e.target; dbg('touch', (t.id || t.className || t.tagName || '').toString().slice(0, 40)); }, { passive: true, capture: true });
  const guardFs = () => { fsGuardUntil = Date.now() + 2500; };
  const suppress = (ms) => { suppressUntil = Math.max(suppressUntil, Date.now() + ms); lastT = null; };
  const status = (t) => { $('status').textContent = t || ''; };

  async function syncClock() {
    let best = null;
    for (let i = 0; i < 3; i++) {
      try {
        const t0 = Date.now();
        const r = await (await fetch('/time', { cache: 'no-store' })).json();
        const t1 = Date.now();
        if (!best || t1 - t0 < best.rtt) best = { rtt: t1 - t0, off: r.now - (t0 + t1) / 2 };
      } catch {}
    }
    if (best) offset = best.off;
  }

  function post(a) {
    return fetch('/api/' + roomId, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ uid }, a)),
    }).catch(() => toast('Нет связи с сервером'));
  }

  // Действие пользователя: сразу применяем у себя и отправляем всем
  function act(type, time, extra) {
    dbg('ACT:' + type, (+time || 0).toFixed(1) + ' from ' + caller());
    if (!state) return;
    if (type === 'play') state = Object.assign({}, state, { playing: true, time, at: now() });
    if (type === 'pause') state = Object.assign({}, state, { playing: false, time, at: now() });
    if (type === 'seek') state = Object.assign({}, state, { time, at: now() });
    apply();
    post(Object.assign({ type, time }, extra));
  }

  /* --- подключение --- */
  function connect() {
    if (es) es.close();
    es = new EventSource(`/events?room=${roomId}&uid=${uid}&name=${encodeURIComponent(myName)}`);
    es.addEventListener('init', (e) => {
      const d = JSON.parse(e.data);
      status('');
      renderUsers(d.users);
      $('chat').innerHTML = '';
      d.chat.forEach((m) => addMsg(m, false));
      onState(d.state);
    });
    es.addEventListener('state', (e) => onState(JSON.parse(e.data).state));
    es.addEventListener('chat', (e) => addMsg(JSON.parse(e.data).msg));
    es.addEventListener('users', (e) => renderUsers(JSON.parse(e.data).users));
    es.addEventListener('react', (e) => { const d = JSON.parse(e.data); floatReact(d.emoji, d.name); });
    es.onerror = () => { dbg('sse-error'); status('Связь потеряна, переподключаюсь…'); };
  }

  function onState(s) {
    dbg('state-in', (s.playing ? 'play' : 'pause') + ' t=' + (+s.time).toFixed(1) + (s.by === uid ? ' (я)' : ' (другой)'));
    state = s;
    const key = srcKey(s.src);
    if (key !== curKey) { curKey = key; mount(s.src); }
    else apply();
    paintButtons();
  }

  function mount(src) {
    if (player) player.destroy();
    player = null;
    $('playerHost').innerHTML = '';
    $('tapJoin').hidden = true;
    $('emptyState').hidden = !!src;
    $('fsBtn').hidden = !src;
    $('fsBtn').classList.toggle('vk', !!src && src.type === 'vk');
    status('');
    if (!src) return;
    const h = {
      ready: () => { status(''); apply(); },
      play: onLocalPlay,
      pause: onLocalPause,
      error: (msg) => status('⚠ ' + msg),
      title: (t) => { if (state && state.src && !state.src.title) post({ type: 'title', title: t }); },
    };
    const P = src.type === 'yt' ? YTPlayer : src.type === 'vk' ? VKPlayer : FilePlayer;
    player = new P($('playerHost'), src, h);
  }

  // Привести плеер к общему состоянию комнаты
  function apply() {
    dbg('apply', caller());
    paintButtons();
    if (!player || !player.ready || !state) return;
    suppress(1500);
    const exp = expected();
    if (Math.abs(player.time() - exp) > 1) player.seek(exp);
    if (state.playing) { player.play(); watchBlocked(); }
    else { player.pause(); $('tapJoin').hidden = true; }
  }

  // Телефон может не дать запустить видео без нажатия: тогда сначала без звука, потом кнопка
  function watchBlocked() {
    clearTimeout(blockTimer);
    blockTimer = setTimeout(() => {
      if (!state || !state.playing || !player) return;
      if (player.wantsPlay()) { if (player.isMuted()) showTap('🔇 Нажми, чтобы включить звук'); return; }
      player.mute(); player.play();
      blockTimer = setTimeout(() => {
        if (!state.playing || !player) return;
        showTap(player.wantsPlay() ? '🔇 Нажми, чтобы включить звук' : '▶ Нажми, чтобы смотреть со всеми');
      }, 1500);
    }, 1800);
  }
  function showTap(text) { $('tapJoin').textContent = text; $('tapJoin').hidden = false; }
  $('tapJoin').onclick = () => {
    $('tapJoin').hidden = true;
    if (!player) return;
    player.unmute();
    suppress(1500);
    player.seek(expected());
    player.play();
    setTimeout(() => { if (state && state.playing && player && !player.wantsPlay()) { status('Если видео стоит — нажми ▶ в самом плеере'); } }, 2000);
  };

  function onLocalPlay() {
    dbg('local-play');
    $('tapJoin').hidden = !(player && player.isMuted());
    if (!state || Date.now() < suppressUntil) return;
    if (!state.playing) act('play', player.time());
    else if (Math.abs(player.time() - expected()) > 1.5) { suppress(1200); player.seek(expected()); }
  }
  function onLocalPause() {
    dbg('local-pause');
    if (!state || Date.now() < suppressUntil) return;
    if (Date.now() < fsGuardUntil) {
      clearTimeout(pauseTimer);
      pauseTimer = setTimeout(() => { if (state.playing && player && !player.wantsPlay()) apply(); }, 300);
      return;
    }
    clearTimeout(pauseTimer);
    pauseTimer = setTimeout(() => {
      if (player && state.playing && !player.wantsPlay() && Date.now() >= suppressUntil) act('pause', player.time());
    }, 400);
  }

  // Каждые полсекунды: заметить перемотку в самом плеере и подтянуть отставание
  setInterval(() => {
    if (!player || !player.ready || !state) return;
    const t = player.time();
    const pnow = performance.now();
    paintTime(t);
    if (Date.now() < suppressUntil) { lastT = null; return; }
    if (lastT !== null && pnow - lastAt < 1500) {
      const pred = lastT + (lastPlaying ? (pnow - lastAt) / 1000 : 0);
      if (Math.abs(t - pred) > 2.5) { // пользователь перемотал прямо в плеере
        act('seek', t, { playing: state.playing });
        return;
      }
    }
    const exp = expected();
    if (state.playing && player.isPlaying() && Math.abs(t - exp) > 1.5) { suppress(1200); player.seek(exp); return; }
    if (!state.playing && !player.wantsPlay() && Math.abs(t - exp) > 1) { suppress(800); player.seek(exp); return; }
    lastT = t; lastAt = pnow; lastPlaying = player.isPlaying();
  }, 500);

  /* --- кнопки управления --- */
  function paintButtons() { $('playBtn').textContent = state && state.playing ? '❚❚' : '▶'; }
  function paintTime(t) {
    const d = player ? player.duration() : 0;
    $('timeNow').textContent = fmt(t);
    $('timeDur').textContent = fmt(d);
    if (!seeking && d) $('seekBar').value = Math.round((t / d) * 1000);
  }
  const cur = () => expected();
  $('playBtn').onclick = () => {
    if (!state || !state.src) return toast('Сначала вставь ссылку на видео');
    act(state.playing ? 'pause' : 'play', cur());
  };
  $('backBtn').onclick = () => state && state.src && act('seek', Math.max(0, cur() - 10));
  $('fwdBtn').onclick = () => state && state.src && act('seek', cur() + 10);
  $('syncBtn').onclick = () => { suppress(0); apply(); toast('Догнали всех'); };
  $('seekBar').addEventListener('input', () => {
    seeking = true;
    const d = player ? player.duration() : 0;
    $('timeNow').textContent = fmt((($('seekBar').value) / 1000) * d);
  });
  $('seekBar').addEventListener('change', () => {
    seeking = false;
    const d = player ? player.duration() : 0;
    if (d && state && state.src) act('seek', ($('seekBar').value / 1000) * d);
  });

  $('srcForm').onsubmit = (e) => {
    e.preventDefault();
    const r = parseSrc($('srcInput').value);
    if (!r) return toast('Не понял ссылку. Нужна ссылка YouTube или VK Video');
    $('srcInput').value = '';
    $('srcInput').blur();
    post({ type: 'load', src: r.src, time: r.time });
  };

  /* --- люди и чат --- */
  function renderUsers(users) {
    const box = $('people');
    box.innerHTML = '';
    for (const u of users) {
      const el = document.createElement('div');
      el.className = 'person' + (u.uid === uid ? ' me' : '');
      const av = document.createElement('span');
      av.className = 'avatar'; av.style.background = color(u.uid); av.textContent = (u.name[0] || '?').toUpperCase();
      el.append(av, document.createTextNode(u.name + (u.uid === uid ? ' (ты)' : '')));
      if (u.uid === uid) { el.style.cursor = 'pointer'; el.title = 'Сменить имя'; el.onclick = askName; }
      box.appendChild(el);
    }
  }
  /* --- ответы на сообщения --- */
  let replyTo = null;
  function startReply(m, focus = true) {
    replyTo = m;
    $('rbName').textContent = 'Ответ: ' + m.name;
    $('rbText').textContent = m.text;
    $('replyBar').hidden = false;
    if (focus) $('chatInput').focus();
  }
  function cancelReply() { replyTo = null; $('replyBar').hidden = true; }
  $('replyCancel').onclick = cancelReply;

  function jumpTo(id) {
    const el = document.querySelector(`.msg[data-id="${id}"]`);
    if (!el) return toast('Это сообщение уже не в истории');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }

  // Свайп вправо по сообщению — ответить (как в Telegram)
  function addSwipe(row, bubble, m) {
    let x0 = null, y0 = 0, dx = 0;
    row.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; }, { passive: true });
    row.addEventListener('touchmove', (e) => {
      if (x0 === null) return;
      dx = e.touches[0].clientX - x0;
      if (Math.abs(e.touches[0].clientY - y0) > 30) { x0 = null; bubble.style.transform = ''; return; }
      if (dx > 0) bubble.style.transform = `translateX(${Math.min(dx, 70)}px)`;
    }, { passive: true });
    row.addEventListener('touchend', () => {
      if (x0 !== null && dx > 55) { startReply(m); if (navigator.vibrate) navigator.vibrate(15); }
      x0 = null; bubble.style.transform = '';
    });
  }

  // Время отправки по часам этого телефона
  function stamp(m) {
    const t = document.createElement('span');
    t.className = 'tm';
    if (m.ts) t.textContent = new Date(m.ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    return t;
  }
  function addMsg(m, live = true) {
    const box = $('chat');
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (m.sys) {
      const el = document.createElement('div');
      el.className = 'msg sys'; el.textContent = m.text;
      box.appendChild(el);
    } else {
      const mine = m.uid === uid;
      const row = document.createElement('div');
      row.className = 'msg-row' + (mine ? ' mine' : '');
      const el = document.createElement('div');
      el.className = 'msg' + (mine ? ' mine' : '');
      el.dataset.id = m.id;
      const who = document.createElement('div');
      who.className = 'who'; who.style.color = color(m.uid); who.textContent = m.name;
      who.appendChild(stamp(m));
      el.appendChild(who);
      if (m.reply) {
        const q = document.createElement('div');
        q.className = 'quote';
        q.style.borderLeftColor = color(m.reply.uid || '');
        const qn = document.createElement('div'); qn.className = 'q-name'; qn.textContent = m.reply.name;
        const qt = document.createElement('div'); qt.className = 'q-text'; qt.textContent = m.reply.text;
        q.append(qn, qt);
        q.onclick = () => jumpTo(m.reply.id);
        el.appendChild(q);
      }
      const tx = document.createElement('div'); tx.textContent = m.text;
      el.appendChild(tx);
      const rb = document.createElement('button');
      rb.className = 'reply-btn'; rb.type = 'button'; rb.title = 'Ответить'; rb.textContent = '↩';
      rb.onclick = () => startReply(m);
      el.ondblclick = () => startReply(m);
      row.append(el, rb);
      addSwipe(row, el, m);
      box.appendChild(row);
      if (live) fsShow(m);
    }
    if (nearBottom || m.uid === uid) box.scrollTop = box.scrollHeight;
  }
  $('chatForm').onsubmit = (e) => {
    e.preventDefault();
    const text = $('chatInput').value.trim();
    if (!text) return;
    $('chatInput').value = '';
    post({ type: 'chat', text, replyTo: replyTo ? replyTo.id : undefined });
    cancelReply();
  };
  $('reactBar').onclick = (e) => { if (e.target.tagName === 'BUTTON') post({ type: 'react', emoji: e.target.textContent }); };
  function floatReact(emoji, name) {
    const el = document.createElement('div');
    el.className = 'float';
    el.style.left = 8 + Math.random() * 80 + '%';
    el.textContent = emoji;
    const s = document.createElement('small'); s.textContent = name;
    el.appendChild(s);
    $('reactLayer').appendChild(el);
    setTimeout(() => el.remove(), 2700);
  }

  $('inviteBtn').onclick = async () => {
    const link = location.origin + '/r/' + roomId;
    if (navigator.share && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try { await navigator.share({ title: 'Смотрим вместе', text: 'Заходи смотреть вместе:', url: link }); return; } catch {}
    }
    await copyText(link);
    toast('Ссылка скопирована — отправь её другу');
  };

  /* --- имя --- */
  function askName() {
    $('nameModal').hidden = false;
    $('nameInput').value = myName || 'Гость ' + (Math.floor(Math.random() * 900) + 100);
    setTimeout(() => $('nameInput').select(), 50);
  }
  $('nameForm').onsubmit = (e) => {
    e.preventDefault();
    const n = $('nameInput').value.trim().slice(0, 24);
    if (!n) return;
    const first = !myName || !es;
    myName = n; localStorage.setItem('name', n);
    $('nameModal').hidden = true;
    if (first) connect();
    else { post({ type: 'rename', name: n }); connect(); }
  };

  /* --- клавиатура на телефоне: комната занимает только видимую часть экрана --- */
  const vv = window.visualViewport;
  const isPhone = () => window.matchMedia('(max-width: 860px)').matches;
  function fitViewport() {
    if (!vv) return;
    document.documentElement.style.setProperty('--vvh', vv.height + 'px');
    document.documentElement.style.setProperty('--vvtop', vv.offsetTop + 'px');
  }
  if (vv) { vv.addEventListener('resize', () => { guardFs(); fitViewport(); }); vv.addEventListener('scroll', fitViewport); fitViewport(); }
  // Клавиатура открывается и закрывается — телефон может сам поставить видео на паузу
  for (const id of ['chatInput', 'fsInput']) { $(id).addEventListener('focus', () => { dbg('focus', id); guardFs(); }); $(id).addEventListener('blur', () => { dbg('blur', id); guardFs(); }); }
  // В полном экране на телефоне: пока печатаешь, видео и сообщения остаются над клавиатурой
  const touch = () => matchMedia('(pointer: coarse)').matches;
  $('fsInput').addEventListener('focus', () => { if (touch()) { $('room').classList.add('kb'); setTimeout(fitViewport, 300); } });
  $('fsInput').addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== $('fsInput') && document.activeElement !== $('chatInput')) $('room').classList.remove('kb'); fitViewport(); }, 150));
  $('chatInput').addEventListener('focus', () => {
    if (!isPhone()) return;
    $('room').classList.add('kb');
    setTimeout(() => { fitViewport(); $('chat').scrollTop = $('chat').scrollHeight; }, 300);
  });
  $('chatInput').addEventListener('blur', () => {
    // если нажали «отправить», фокус вернётся — не дёргаем раскладку
    setTimeout(() => { if (document.activeElement !== $('chatInput')) $('room').classList.remove('kb'); fitViewport(); }, 150);
  });
  // После отправки оставляем клавиатуру открытой
  $('chatForm').addEventListener('submit', () => { if (isPhone()) $('chatInput').focus(); });

  /* --- полный экран с сообщениями поверх (как в Rave) --- */
  const wrap = $('playerWrap');
  const isFs = () => $('room').classList.contains('fs');
  const isApp = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let idleTimer, hintShown = false;
  function wake() {
    $('room').classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (isFs()) $('room').classList.add('idle'); }, 3000);
  }
  ['touchstart', 'mousemove', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { if (isFs()) wake(); }, { passive: true }));

  // Если браузер не пустил в настоящий полный экран — подсказываем, как сделать
  function fsHint() {
    if (hintShown || localStorage.getItem('fsHintSeen') || isApp() || document.fullscreenElement || document.webkitFullscreenElement) return;
    if (!isPhone() && !isIOS()) return;
    hintShown = true;
    localStorage.setItem('fsHintSeen', '1'); // показываем один раз, больше не мешает
    $('fsHint').innerHTML = isIOS()
      ? 'iPhone не даёт сайтам убирать панели Safari.<br><b>Поверни телефон боком</b> — станет почти весь экран.<br>А чтобы панелей не было совсем: <b>Поделиться → На экран «Домой»</b> и открывай «Вместе» оттуда, как приложение.'
      : 'Браузер не дал включить полный экран.<br><b>Поверни телефон боком</b>, а лучше: меню <b>⋮ → Добавить на главный экран</b> и открывай «Вместе» оттуда — без панелей браузера.';
    $('fsHint').hidden = false;
    setTimeout(() => { $('fsHint').hidden = true; }, 9000);
  }
  $('fsHint').onclick = () => { $('fsHint').hidden = true; };

  function enterFs() {
    dbg('enterFs');
    guardFs();
    $('room').classList.add('fs');
    wake();
    const req = wrap.requestFullscreen || wrap.webkitRequestFullscreen;
    if (req) {
      try {
        Promise.resolve(req.call(wrap, { navigationUI: 'hide' })).then(() => {
          if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
        }).catch(() => {});
      } catch {}
    }
    setTimeout(fsHint, 700);
  }
  function exitFs() {
    dbg('exitFs', caller());
    guardFs();
    $('room').classList.remove('fs', 'idle');
    clearTimeout(idleTimer);
    $('fsHint').hidden = true;
    $('fsForm').hidden = true; $('fsReply').hidden = true;
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    }
    if (screen.orientation && screen.orientation.unlock) try { screen.orientation.unlock(); } catch {}
  }
  $('fsBtn').onclick = () => (isFs() ? exitFs() : enterFs());
  ['orientationchange', 'resize'].forEach((ev) => addEventListener(ev, guardFs));
  const onFsChange = () => {
    dbg('fullscreenchange', String(!!(document.fullscreenElement || document.webkitFullscreenElement)));
    guardFs();
    if (!document.fullscreenElement && !document.webkitFullscreenElement && isFs()) exitFs();
  };
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);

  function fsOpenInput() {
    $('fsForm').hidden = false;
    $('fsReply').hidden = !replyTo;
    if (replyTo) $('fsReply').textContent = '↩ ' + replyTo.name + ': ' + replyTo.text;
    $('fsInput').focus();
  }
  $('fsMsgBtn').onclick = () => ($('fsForm').hidden ? fsOpenInput() : ($('fsForm').hidden = true, $('fsReply').hidden = true));
  $('fsForm').onsubmit = (e) => {
    e.preventDefault();
    const text = $('fsInput').value.trim();
    if (!text) return;
    $('fsInput').value = '';
    post({ type: 'chat', text, replyTo: replyTo ? replyTo.id : undefined });
    cancelReply();
    $('fsForm').hidden = true; $('fsReply').hidden = true;
    $('fsInput').blur();
  };

  // Сообщение всплывает поверх видео на 8 секунд; нажми на него — ответить
  function fsShow(m) {
    if (!isFs()) return;
    const box = $('fsChat');
    const el = document.createElement('div');
    el.className = 'fs-msg';
    const who = document.createElement('div');
    who.className = 'who'; who.style.color = color(m.uid); who.textContent = m.name;
    who.appendChild(stamp(m));
    el.appendChild(who);
    if (m.reply) {
      const q = document.createElement('div'); q.className = 'fq';
      q.textContent = m.reply.name + ': ' + m.reply.text;
      el.appendChild(q);
    }
    const tx = document.createElement('div'); tx.textContent = m.text;
    el.appendChild(tx);
    if (m.uid !== uid) el.onclick = () => { startReply(m, false); fsOpenInput(); };
    box.appendChild(el);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(() => el.classList.add('out'), 8000);
    setTimeout(() => el.remove(), 8700);
  }

  syncClock().then(() => setInterval(syncClock, 60000));
  if (myName) connect(); else askName();
}

/* ---------------- старт ---------------- */
const m = location.pathname.match(/^\/r\/([a-z0-9]{4,16})\/?$/);
if (m) showRoom(m[1]); else showLobby();
