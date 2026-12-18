// Kulak Kabarığı — sunucu
// Yapımcı: Arda Avşar
import express from 'express';
import http from 'http';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = process.env.PORT || 3000;
const BASE_URL = (process.env.BASE_URL || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');
const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID;
const CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
const REDIRECT_URI = `${BASE_URL}/callback`;
const SECURE = BASE_URL.startsWith('https');
const TOTAL_ROUNDS = 10; // çift sayı olmalı: roller sırayla değişir
const MIN_ARTISTS = 6;

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('HATA: SPOTIFY_CLIENT_ID ve SPOTIFY_CLIENT_SECRET ortam değişkenleri tanımlı değil.');
  process.exit(1);
}

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const sessions = new Map(); // sid -> oyuncu oturumu
const rooms = new Map(); // oda kodu -> oda
const pendingStates = new Map(); // OAuth state -> { room, t }

const rnd = (n) => crypto.randomInt(n);

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function newRoomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => A[rnd(A.length)]).join('');
  } while (rooms.has(code));
  return code;
}

async function spotify(pathname, token) {
  const r = await fetch('https://api.spotify.com/v1' + pathname, {
    headers: { Authorization: 'Bearer ' + token },
  });
  if (!r.ok) {
    const e = new Error('spotify ' + r.status);
    e.status = r.status;
    throw e;
  }
  return r.json();
}

/* ------------------------------ Spotify girişi ------------------------------ */

app.get('/login', (req, res) => {
  const room = String(req.query.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const state = crypto.randomBytes(16).toString('hex');
  pendingStates.set(state, { room, t: Date.now() });
  const url = new URL('https://accounts.spotify.com/authorize');
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    scope: 'user-top-read', // sadece en çok dinlenen sanatçıları okumak için
    redirect_uri: REDIRECT_URI,
    state,
  }).toString();
  res.redirect(url.toString());
});

app.get('/callback', async (req, res) => {
  const { code, state, error } = req.query;
  const pending = pendingStates.get(state);
  pendingStates.delete(state);
  const back = (extra = {}) => {
    const q = new URLSearchParams(extra);
    if (pending?.room) q.set('room', pending.room);
    res.redirect('/?' + q.toString());
  };

  if (error) return back({ error: error === 'access_denied' ? 'denied' : 'login' });
  if (!code || !pending) return back({ error: 'login' });

  try {
    const tr = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: 'Basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64'),
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: REDIRECT_URI,
      }),
    });
    if (!tr.ok) throw new Error('token ' + tr.status);
    const { access_token } = await tr.json();

    const me = await spotify('/me', access_token);
    const top = await spotify('/me/top/artists?limit=50&time_range=medium_term', access_token);
    // Erişim anahtarı burada biter: saklanmaz, yalnızca sanatçı listesi tutulur.

    const artists = (top.items || []).map((a) => ({
      id: a.id,
      name: a.name,
      image: ((a.images && (a.images[1] || a.images[0])) || {}).url || null,
    }));

    const old = parseCookies(req.headers.cookie).sid;
    const previous = old && sessions.get(old);
    const sid = crypto.randomBytes(24).toString('hex');
    sessions.set(sid, {
      sid,
      id: me.id,
      name: me.display_name || me.id,
      avatar: (me.images && me.images[0] && me.images[0].url) || null,
      artists,
      roomCode: previous ? previous.roomCode : null,
      socketId: null,
      online: false,
      created: Date.now(),
    });
    if (old) sessions.delete(old);

    res.cookie('sid', sid, { httpOnly: true, sameSite: 'lax', secure: SECURE, maxAge: 24 * 3600 * 1000 });
    return back();
  } catch (e) {
    console.error('Giriş hatası:', e.message);
    return back({ error: e.status === 403 ? 'notallowed' : 'spotify' });
  }
});

app.get('/logout', (req, res) => {
  const sid = parseCookies(req.headers.cookie).sid;
  const sess = sid && sessions.get(sid);
  if (sess) {
    leaveRoom(sess);
    sessions.delete(sid);
  }
  res.clearCookie('sid');
  res.redirect('/');
});

app.get('/healthz', (_req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public')));

/* --------------------------------- Oyun mantığı --------------------------------- */

function makeQuestion(room, subject) {
  const list = subject.artists;
  const used = (room.used[subject.id] ||= new Set());
  const minGap = list.length >= 12 ? 3 : 1;
  let pick = null;
  for (let tries = 0; tries < 400 && !pick; tries++) {
    const i = rnd(list.length);
    const j = rnd(list.length);
    if (i === j) continue;
    const gapOk = tries < 250 ? Math.abs(i - j) >= minGap : true;
    const freshOk = tries < 300 ? !used.has(list[i].id) && !used.has(list[j].id) : true;
    if (gapOk && freshOk) pick = [i, j];
  }
  const [i, j] = pick;
  used.add(list[i].id);
  used.add(list[j].id);
  return {
    subjectId: subject.id,
    options: [list[i], list[j]],
    ranks: [i + 1, j + 1], // 1 = en çok dinlenen
    correct: i < j ? 0 : 1, // Spotify'a göre daha çok dinlenen
  };
}

function startRound(room) {
  const subject = room.players[room.round % 2];
  room.q = makeQuestion(room, subject);
  room.answers = {};
  room.result = null;
  room.phase = 'question';
}

function viewFor(room, sess) {
  const hostId = room.players[0].id;
  const v = {
    code: room.code,
    phase: room.phase,
    me: sess.id,
    total: TOTAL_ROUNDS,
    round: room.round,
    inviteUrl: `${BASE_URL}/?room=${room.code}`,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      online: p.online,
      score: room.scores[p.id] || 0,
      isHost: p.id === hostId,
    })),
  };
  if (room.phase === 'question' || room.phase === 'reveal') {
    v.subjectId = room.q.subjectId;
    v.role = sess.id === room.q.subjectId ? 'subject' : 'guesser';
    v.options = room.q.options.map((a) => ({ id: a.id, name: a.name, image: a.image }));
    v.answered = room.answers[sess.id] !== undefined;
    v.myChoice = room.answers[sess.id];
  }
  if (room.phase === 'reveal') v.result = room.result;
  return v;
}

function broadcast(room) {
  room.last = Date.now();
  for (const p of room.players) {
    if (p.socketId) io.to(p.socketId).emit('state', viewFor(room, p));
  }
}

function leaveRoom(sess) {
  const room = rooms.get(sess.roomCode);
  sess.roomCode = null;
  if (!room) return;
  if (sess.socketId) io.sockets.sockets.get(sess.socketId)?.leave(room.code);
  room.players = room.players.filter((p) => p.id !== sess.id);
  if (room.players.length === 0) {
    rooms.delete(room.code);
    return;
  }
  room.phase = 'lobby';
  room.scores = {};
  room.q = null;
  room.answers = {};
  room.result = null;
  broadcast(room);
}

io.on('connection', (socket) => {
  const sid = parseCookies(socket.handshake.headers.cookie).sid;
  const sess = sid && sessions.get(sid);
  if (!sess) {
    socket.emit('auth', { loggedIn: false });
    return;
  }
  sess.socketId = socket.id;
  sess.online = true;
  socket.emit('auth', { loggedIn: true, name: sess.name, avatar: sess.avatar });

  const existing = rooms.get(sess.roomCode);
  if (existing) {
    socket.join(existing.code);
    broadcast(existing);
  }

  const err = (code, extra = {}) => socket.emit('err', { code, ...extra });
  const myRoom = () => rooms.get(sess.roomCode);

  socket.on('room:create', () => {
    leaveRoom(sess);
    const code = newRoomCode();
    const room = {
      code,
      players: [sess],
      phase: 'lobby',
      round: 0,
      scores: {},
      used: {},
      q: null,
      answers: {},
      result: null,
      last: Date.now(),
    };
    rooms.set(code, room);
    sess.roomCode = code;
    socket.join(code);
    broadcast(room);
  });

  socket.on('room:join', (payload) => {
    const code = String((payload && payload.code) || '').toUpperCase();
    const room = rooms.get(code);
    if (!room) return err('no_room');
    const idx = room.players.findIndex((p) => p.id === sess.id);
    if (idx >= 0) {
      room.players[idx] = sess; // aynı kişi başka cihazdan / yeniden girdi
    } else {
      if (room.players.length >= 2) return err('full');
      if (room.phase !== 'lobby') return err('started');
      if (sess.roomCode && sess.roomCode !== code) leaveRoom(sess);
      room.players.push(sess);
    }
    sess.roomCode = code;
    socket.join(code);
    broadcast(room);
  });

  socket.on('room:leave', () => {
    leaveRoom(sess);
    socket.emit('left');
  });

  socket.on('game:start', () => {
    const room = myRoom();
    if (!room || room.phase !== 'lobby') return;
    if (room.players[0].id !== sess.id) return err('not_host');
    if (room.players.length < 2) return err('need_two');
    const few = room.players.find((p) => p.artists.length < MIN_ARTISTS);
    if (few) return err('few_artists', { name: few.name });
    room.scores = {};
    room.used = {};
    room.round = 0;
    startRound(room);
    broadcast(room);
  });

  socket.on('answer', (payload) => {
    const room = myRoom();
    if (!room || room.phase !== 'question') return;
    const choice = payload && payload.choice;
    if (choice !== 0 && choice !== 1) return;
    if (room.answers[sess.id] !== undefined) return;
    room.answers[sess.id] = choice;

    if (Object.keys(room.answers).length === 2) {
      const subject = room.players.find((p) => p.id === room.q.subjectId);
      const guesser = room.players.find((p) => p.id !== room.q.subjectId);
      const match = room.answers[subject.id] === room.answers[guesser.id];
      if (match) room.scores[guesser.id] = (room.scores[guesser.id] || 0) + 1;
      room.result = {
        answers: { ...room.answers },
        correct: room.q.correct,
        ranks: room.q.ranks,
        subjectId: subject.id,
        guesserId: guesser.id,
        match,
        spotifyAgree: room.answers[subject.id] === room.q.correct,
      };
      room.phase = 'reveal';
    }
    broadcast(room);
  });

  socket.on('next', (payload) => {
    const room = myRoom();
    if (!room || room.phase !== 'reveal') return;
    if (!payload || payload.round !== room.round) return; // çift tıklamaya karşı
    room.round += 1;
    if (room.round >= TOTAL_ROUNDS) {
      room.phase = 'final';
    } else {
      startRound(room);
    }
    broadcast(room);
  });

  socket.on('rematch', () => {
    const room = myRoom();
    if (!room || room.phase !== 'final') return;
    room.phase = 'lobby';
    room.scores = {};
    room.round = 0;
    room.q = null;
    room.result = null;
    broadcast(room);
  });

  socket.on('disconnect', () => {
    if (sess.socketId !== socket.id) return; // yeni bağlantı zaten devraldı
    sess.online = false;
    sess.socketId = null;
    const room = myRoom();
    if (room) broadcast(room);
  });
});

// Eski kayıtları temizle
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of pendingStates) if (now - v.t > 15 * 60 * 1000) pendingStates.delete(k);
  for (const [k, s] of sessions) {
    if (!s.online && now - s.created > 24 * 3600 * 1000) {
      leaveRoom(s);
      sessions.delete(k);
    }
  }
  for (const [code, r] of rooms) {
    if (r.players.every((p) => !p.online) && now - r.last > 60 * 60 * 1000) rooms.delete(code);
  }
}, 5 * 60 * 1000).unref();

server.listen(PORT, () => {
  console.log(`Kulak Kabarığı çalışıyor → ${BASE_URL}`);
  console.log(`Spotify yönlendirme adresi (Redirect URI): ${REDIRECT_URI}`);
});
