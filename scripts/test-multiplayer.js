/* Simulates two clients joining a room and one finishing. */
const { io } = require('socket.io-client');
const http = require('http');

function post(path) {
  return new Promise((res, rej) => {
    const req = http.request({ hostname: 'localhost', port: 3000, path, method: 'POST' }, (r) => {
      let data = '';
      r.on('data', c => data += c);
      r.on('end', () => res(JSON.parse(data)));
    });
    req.on('error', rej);
    req.end();
  });
}

(async () => {
  const { roomId } = await post('/api/create-room');
  console.log('Created room:', roomId);

  const log = (who, ev, payload) =>
    console.log(`[${who}]`, ev, payload ? JSON.stringify(payload).slice(0, 200) : '');

  const a = io('http://localhost:3000');
  const b = io('http://localhost:3000');

  const wins = new Set();
  let updates = 0;
  for (const [name, sock] of [['Alice', a], ['Bob', b]]) {
    sock.on('room:update', (r) => { updates++; log(name, 'room:update', { players: r.players.map(p => ({n:p.name, fc: p.foundationCount, fin: p.finishedAt})) }); });
    sock.on('room:start', (s) => log(name, 'room:start', s));
    sock.on('room:winner', (w) => { wins.add(name); log(name, 'room:winner', w); });
  }

  await new Promise((r) => a.on('connect', r));
  await new Promise((r) => b.on('connect', r));

  await new Promise((res) => a.emit('room:join', { roomId, name: 'Alice' }, (ack) => { log('Alice', 'join ack', ack); res(); }));
  await new Promise((res) => b.emit('room:join', { roomId, name: 'Bob' },   (ack) => { log('Bob',   'join ack', ack); res(); }));

  a.emit('room:ready');
  b.emit('room:ready');

  await new Promise((r) => setTimeout(r, 200));

  // Alice plays a few cards.
  a.emit('progress', { foundationCount: 5, moves: 10 });
  b.emit('progress', { foundationCount: 3, moves: 8 });
  await new Promise((r) => setTimeout(r, 100));

  // Bob finishes first.
  b.emit('finish', { moves: 30, elapsedMs: 1234 });
  await new Promise((r) => setTimeout(r, 300));

  console.log('Winners notified to:', [...wins].join(', '));
  a.close();
  b.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
