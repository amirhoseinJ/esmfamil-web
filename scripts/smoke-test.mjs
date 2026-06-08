import { spawn } from 'node:child_process';
import net from 'node:net';

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function start(script, env) {
  return spawn(process.execPath, [script], { env, stdio: 'inherit' });
}

let children = {
  server: null,
  client: null,
};

async function main() {
  const apiPort = await getFreePort();
  const clientPort = await getFreePort();
  const env = {
    ...process.env,
    CLIENT_PORT: String(clientPort),
    API_PORT: String(apiPort),
    API_ORIGIN: `http://localhost:${apiPort}`,
    CLIENT_ORIGIN: `http://localhost:${clientPort}`,
    ALLOWED_ORIGIN: `http://localhost:${clientPort}`,
  };
  children.server = start('server/index.js', env);
  children.client = start('client/server.js', env);

  await sleep(1200);

  const health = await fetch(`http://localhost:${apiPort}/api/health`).then((res) => res.json());
  if (!health.ok) throw new Error('health check failed');

  const create = await fetch(`http://localhost:${apiPort}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'tester',
      settings: { roundsCount: 3, roundDurationSec: 45, manualLetterChoice: false, aiMode: true, chatEnabled: true, soundEnabled: true, maxPlayers: 4 },
    }),
  }).then((res) => res.json());

  const state1 = await fetch(`http://localhost:${apiPort}/api/rooms/${create.roomCode}/state?token=${create.token}`).then((res) => res.json());
  if (state1.snapshot.phase !== 'lobby') throw new Error('room should be in lobby');

  const join = await fetch(`http://localhost:${apiPort}/api/rooms/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomCodeOrUrl: create.roomCode, name: 'tester 2' }),
  }).then((res) => res.json());

  await fetch(`http://localhost:${apiPort}/api/actions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomCode: create.roomCode, token: create.token, type: 'start', payload: {} }),
  }).then(async (res) => {
    if (!res.ok) throw new Error(await res.text());
  });

  await sleep(300);
  const state2 = await fetch(`http://localhost:${apiPort}/api/rooms/${create.roomCode}/state?token=${create.token}`).then((res) => res.json());
  if (state2.snapshot.phase !== 'round') throw new Error('game should be in round');
  if (state2.snapshot.players.length !== 4) throw new Error('room should be filled to max players');
  if (state2.snapshot.players.filter((player) => !player.isAI).length !== 2) throw new Error('human player count mismatch');
  if (state2.snapshot.players.filter((player) => player.isAI).length !== 2) throw new Error('AI fill count mismatch');

  const state2b = await fetch(`http://localhost:${apiPort}/api/rooms/${create.roomCode}/state?token=${join.token}`).then((res) => res.json());
  if (state2b.snapshot.players.length !== 4) throw new Error('joined player should also see a full room');

  await fetch(`http://localhost:${apiPort}/api/actions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      roomCode: create.roomCode,
      token: create.token,
      type: 'draft',
      payload: {
        draft: {
          firstName: 'alpha',
          lastName: 'atlas',
          city: 'athens',
          country: 'argentina',
          animal: 'ant',
          object: 'arrow',
          fruit: 'apple',
          job: 'actor',
          bodyPart: 'arm',
          flower: 'aster',
        },
      },
    }),
  }).then(async (res) => {
    if (!res.ok) throw new Error(await res.text());
  });

  await fetch(`http://localhost:${apiPort}/api/actions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomCode: create.roomCode, token: create.token, type: 'stop', payload: {} }),
  }).then(async (res) => {
    if (!res.ok) throw new Error(await res.text());
  });

  await sleep(300);
  const reviewState = await fetch(`http://localhost:${apiPort}/api/rooms/${create.roomCode}/state?token=${create.token}`).then((res) => res.json());
  if (reviewState.snapshot.phase !== 'review') throw new Error('game should be in review');

  await fetch(`http://localhost:${apiPort}/api/actions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomCode: create.roomCode, token: create.token, type: 'confirm', payload: {} }),
  }).then(async (res) => {
    if (!res.ok) throw new Error(await res.text());
  });

  await sleep(300);
  const nextState = await fetch(`http://localhost:${apiPort}/api/rooms/${create.roomCode}/state?token=${create.token}`).then((res) => res.json());
  if (!['round', 'finished'].includes(nextState.snapshot.phase)) throw new Error('game did not advance');

  const html = await fetch(`http://localhost:${clientPort}/`).then((res) => res.text());
  if (!html.includes('<div id="app"></div>')) throw new Error('frontend not serving HTML');

  console.log('\n[SMOKE OK] core server and client flows passed.');
}

main()
  .catch((error) => {
    console.error('[SMOKE FAIL]', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sleep(300);
    children.server?.kill('SIGTERM');
    children.client?.kill('SIGTERM');
  });
