/*
 * Solitaire Race — server
 *
 * Hosts the static frontend, manages multiplayer rooms over Socket.IO, and
 * keeps a background-filled queue of verified-winnable Klondike seeds so
 * every room is guaranteed to be solvable.
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const { isWinnableSeed } = require('./lib/solver');

const PORT = process.env.PORT || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// ─── Seed queue ──────────────────────────────────────────────────────────────

const SEEDS_FILE = path.join(__dirname, 'seeds.json');
const MIN_QUEUE = 20;       // keep at least this many seeds ready
const MAX_QUEUE = 100;      // stop generating when we have this many
const SOLVE_BUDGET = 200000; // states explored per candidate

let seedQueue = [];
if (fs.existsSync(SEEDS_FILE)) {
  try {
    seedQueue = JSON.parse(fs.readFileSync(SEEDS_FILE, 'utf8'));
    console.log(`Loaded ${seedQueue.length} verified seeds from ${SEEDS_FILE}.`);
  } catch (e) {
    console.warn('Failed to read seeds.json, starting empty.', e);
  }
}

function persistSeeds() {
  try {
    fs.writeFileSync(SEEDS_FILE, JSON.stringify(seedQueue, null, 2));
  } catch (e) {
    console.warn('Could not persist seeds.json:', e.message);
  }
}

let generating = false;
function topUpSeeds() {
  if (generating) return;
  if (seedQueue.length >= MAX_QUEUE) return;
  generating = true;
  setImmediate(generateOne);
}

function generateOne() {
  if (seedQueue.length >= MAX_QUEUE) {
    generating = false;
    return;
  }
  const candidate = (Math.random() * 0x7fffffff) >>> 0;
  const t0 = Date.now();
  let ok = false;
  try {
    ok = isWinnableSeed(candidate, SOLVE_BUDGET);
  } catch (e) {
    console.warn('Solver error on seed', candidate, e.message);
  }
  const dt = Date.now() - t0;
  if (ok && !seedQueue.includes(candidate)) {
    seedQueue.push(candidate);
    persistSeeds();
    if (seedQueue.length % 5 === 0 || seedQueue.length <= 10) {
      console.log(`Seed queue: ${seedQueue.length} (added ${candidate} in ${dt}ms)`);
    }
  }
  // Yield to the event loop so the server stays responsive.
  setImmediate(generateOne);
}

function takeSeed() {
  // Pop oldest so seeds rotate; trigger refill if low.
  const seed = seedQueue.length > 0
    ? seedQueue.shift()
    : null;
  persistSeeds();
  if (seedQueue.length < MIN_QUEUE) topUpSeeds();
  return seed;
}

// Kick off background generation at boot.
topUpSeeds();

// ─── Rooms ───────────────────────────────────────────────────────────────────
//
// rooms[roomId] = {
//   id, seed, createdAt, startedAt|null, winner|null,
//   players: { [socketId]: { name, foundationCount, faceUpRevealed, moves, finishedAt|null } }
// }

const rooms = new Map();

function generateRoomId() {
  // 5-char alphanumeric, ambiguous chars removed.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id;
  do {
    id = '';
    for (let i = 0; i < 5; i++) id += alphabet[Math.floor(Math.random() * alphabet.length)];
  } while (rooms.has(id));
  return id;
}

function roomSnapshot(room) {
  return {
    id: room.id,
    seed: room.seed,
    createdAt: room.createdAt,
    startedAt: room.startedAt,
    winner: room.winner,
    players: Object.entries(room.players).map(([sid, p]) => ({
      id: sid,
      name: p.name,
      foundationCount: p.foundationCount,
      moves: p.moves,
      finishedAt: p.finishedAt,
    })),
  };
}

function broadcastRoom(room) {
  io.to(room.id).emit('room:update', roomSnapshot(room));
}

// ─── REST: create-room ───────────────────────────────────────────────────────

app.post('/api/create-room', (req, res) => {
  const seed = takeSeed();
  if (seed === null) {
    return res.status(503).json({
      error: 'No verified deals ready yet. The server is generating one — try again in a few seconds.',
    });
  }
  const id = generateRoomId();
  rooms.set(id, {
    id,
    seed,
    createdAt: Date.now(),
    startedAt: null,
    winner: null,
    players: {},
  });
  res.json({ roomId: id });
});

app.get('/api/queue-status', (_req, res) => {
  res.json({ ready: seedQueue.length, target: MAX_QUEUE });
});

// ─── Sockets ─────────────────────────────────────────────────────────────────

io.on('connection', (socket) => {
  let joinedRoomId = null;

  socket.on('room:join', ({ roomId, name }, ack) => {
    const room = rooms.get((roomId || '').toUpperCase());
    if (!room) return ack && ack({ ok: false, error: 'Room not found.' });
    if (Object.keys(room.players).length >= 2 && !room.players[socket.id]) {
      return ack && ack({ ok: false, error: 'Room is full.' });
    }
    const cleanName = (name || 'Player').toString().slice(0, 20).trim() || 'Player';
    room.players[socket.id] = room.players[socket.id] || {
      name: cleanName,
      foundationCount: 0,
      moves: 0,
      finishedAt: null,
    };
    room.players[socket.id].name = cleanName;
    socket.join(room.id);
    joinedRoomId = room.id;
    ack && ack({ ok: true, room: roomSnapshot(room) });
    broadcastRoom(room);
  });

  socket.on('room:ready', () => {
    if (!joinedRoomId) return;
    const room = rooms.get(joinedRoomId);
    if (!room) return;
    // Once both players are present we record the official start time so the
    // race timer is identical on both sides.
    if (!room.startedAt && Object.keys(room.players).length >= 2) {
      room.startedAt = Date.now();
      io.to(room.id).emit('room:start', { startedAt: room.startedAt });
    }
    broadcastRoom(room);
  });

  socket.on('progress', ({ foundationCount, moves }) => {
    if (!joinedRoomId) return;
    const room = rooms.get(joinedRoomId);
    if (!room) return;
    const p = room.players[socket.id];
    if (!p) return;
    if (typeof foundationCount === 'number') p.foundationCount = foundationCount;
    if (typeof moves === 'number') p.moves = moves;
    broadcastRoom(room);
  });

  socket.on('finish', ({ moves, elapsedMs }) => {
    if (!joinedRoomId) return;
    const room = rooms.get(joinedRoomId);
    if (!room) return;
    const p = room.players[socket.id];
    if (!p || p.finishedAt) return;
    p.finishedAt = Date.now();
    p.foundationCount = 52;
    if (typeof moves === 'number') p.moves = moves;
    if (!room.winner) {
      room.winner = {
        socketId: socket.id,
        name: p.name,
        moves: p.moves,
        elapsedMs: elapsedMs || (p.finishedAt - (room.startedAt || room.createdAt)),
      };
      io.to(room.id).emit('room:winner', room.winner);
    }
    broadcastRoom(room);
  });

  socket.on('chat', ({ text }) => {
    if (!joinedRoomId) return;
    const room = rooms.get(joinedRoomId);
    if (!room) return;
    const p = room.players[socket.id];
    if (!p) return;
    const clean = (text || '').toString().slice(0, 200);
    if (!clean) return;
    io.to(room.id).emit('chat', { from: p.name, text: clean, ts: Date.now() });
  });

  socket.on('disconnect', () => {
    if (!joinedRoomId) return;
    const room = rooms.get(joinedRoomId);
    if (!room) return;
    delete room.players[socket.id];
    if (Object.keys(room.players).length === 0) {
      // Empty rooms expire after a delay so players can refresh / reconnect.
      setTimeout(() => {
        const r = rooms.get(joinedRoomId);
        if (r && Object.keys(r.players).length === 0) rooms.delete(joinedRoomId);
      }, 5 * 60 * 1000);
    } else {
      broadcastRoom(room);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Solitaire Race listening on http://localhost:${PORT}`);
});
