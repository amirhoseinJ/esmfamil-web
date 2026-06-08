import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { URL } from 'node:url';
import {
  DEFAULT_SETTINGS,
  MAX_ROUNDS,
  MIN_ROUNDS,
  ROUND_DURATION_OPTIONS,
  clamp,
  extractRoomCode,
  parseBoolean,
} from '../shared/game.js';

function loadDotEnv() {
  const envPath = path.join(new URL(import.meta.url).pathname, '..', '.env');
  const rootEnvPath = path.join(path.dirname(envPath), '.env');
  if (!fs.existsSync(rootEnvPath)) return;
  for (const line of fs.readFileSync(rootEnvPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const [key, ...rest] = trimmed.split('=');
    if (!key) continue;
    const value = rest.join('=').trim();
    if (value && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadDotEnv();
import { getCorpusStats } from './corpus.js';
import { RoomManager } from './room-manager.js';

const port = Number(process.env.PORT || process.env.API_PORT || 3233);
const allowedOrigin = process.env.CLIENT_ORIGIN || process.env.ALLOWED_ORIGIN || '*';

const manager = new RoomManager({
  roomTtlMinutes: Number(process.env.ROOM_TTL_MINUTES || 720),
  finishedRoomTtlMinutes: Number(process.env.FINISHED_ROOM_TTL_MINUTES || 120),
});

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin === '*' ? '*' : allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Vary', 'Origin');
}

function sendJson(res, statusCode, payload) {
  setCorsHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function sendText(res, statusCode, text, contentType = 'text/plain; charset=utf-8') {
  setCorsHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', contentType);
  res.end(text);
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
    if (Buffer.concat(chunks).length > 512 * 1024) {
      throw new Error('payload too large');
    }
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  return JSON.parse(raw);
}

function sanitizeSettings(partial = {}) {
  return {
    roundsCount: clamp(Number(partial.roundsCount || DEFAULT_SETTINGS.roundsCount), MIN_ROUNDS, MAX_ROUNDS),
    roundDurationSec: ROUND_DURATION_OPTIONS.includes(Number(partial.roundDurationSec))
      ? Number(partial.roundDurationSec)
      : DEFAULT_SETTINGS.roundDurationSec,
    manualLetterChoice: parseBoolean(partial.manualLetterChoice, DEFAULT_SETTINGS.manualLetterChoice),
    chatEnabled: parseBoolean(partial.chatEnabled, DEFAULT_SETTINGS.chatEnabled),
    aiMode: parseBoolean(partial.aiMode, DEFAULT_SETTINGS.aiMode),
    soundEnabled: parseBoolean(partial.soundEnabled, DEFAULT_SETTINGS.soundEnabled),
    maxPlayers: clamp(Number(partial.maxPlayers || DEFAULT_SETTINGS.maxPlayers), 1, 4),
  };
}

function matchRoute(pathname, pattern) {
  const pathParts = pathname.split('/').filter(Boolean);
  const patternParts = pattern.split('/').filter(Boolean);
  if (pathParts.length !== patternParts.length) return null;
  const params = {};
  for (let index = 0; index < patternParts.length; index += 1) {
    const part = patternParts[index];
    const value = pathParts[index];
    if (part.startsWith(':')) {
      params[part.slice(1)] = value;
    } else if (part !== value) {
      return null;
    }
  }
  return params;
}

const server = http.createServer(async (req, res) => {
  const method = req.method || 'GET';
  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = requestUrl.pathname;

  if (method === 'OPTIONS') {
    setCorsHeaders(res);
    res.statusCode = 204;
    res.end();
    return;
  }

  if (method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, { ok: true, corpus: getCorpusStats() });
    return;
  }

  const metaParams = matchRoute(pathname, '/api/rooms/:roomCode');
  if (method === 'GET' && metaParams) {
    const roomCode = extractRoomCode(metaParams.roomCode || '');
    sendJson(res, 200, manager.getRoomMeta(roomCode));
    return;
  }

  const stateParams = matchRoute(pathname, '/api/rooms/:roomCode/state');
  if (method === 'GET' && stateParams) {
    try {
      const roomCode = extractRoomCode(stateParams.roomCode || '');
      const token = String(requestUrl.searchParams.get('token') || '');
      if (!roomCode || !token) {
        throw new Error('شناسه اتاق یا نشست ارسال نشده است.');
      }
      const session = manager.getRoomStateForToken(roomCode, token);
      sendJson(res, 200, session);
    } catch (error) {
      sendJson(res, 400, { message: error instanceof Error ? error.message : 'دریافت وضعیت اتاق ممکن نشد.' });
    }
    return;
  }

  if (method === 'POST' && pathname === '/api/rooms') {
    try {
      const body = await readJson(req);
      const result = manager.createRoom(typeof body.name === 'string' ? body.name : '', sanitizeSettings(body.settings || {}));
      sendJson(res, 200, result);
    } catch (error) {
      sendJson(res, 400, { message: error instanceof Error ? error.message : 'ساخت اتاق ناموفق بود.' });
    }
    return;
  }

  if (method === 'POST' && pathname === '/api/rooms/join') {
    try {
      const body = await readJson(req);
      const roomCode = extractRoomCode(body.roomCodeOrUrl || '');
      if (!roomCode) {
        throw new Error('کد اتاق وارد نشده است.');
      }
      const result = manager.joinRoom(roomCode, typeof body.name === 'string' ? body.name : '');
      sendJson(res, 200, result);
    } catch (error) {
      sendJson(res, 400, { message: error instanceof Error ? error.message : 'ورود به اتاق ناموفق بود.' });
    }
    return;
  }

  if (method === 'POST' && pathname === '/api/actions') {
    try {
      const body = await readJson(req);
      const roomCode = extractRoomCode(body.roomCode || '');
      const token = String(body.token || '');
      const type = String(body.type || '');
      if (!roomCode || !token || !type) {
        throw new Error('درخواست کامل نیست.');
      }
      const result = manager.performAction(roomCode, token, type, body.payload || {});
      sendJson(res, 200, result);
    } catch (error) {
      sendJson(res, 400, { message: error instanceof Error ? error.message : 'اجرای عملیات ممکن نشد.' });
    }
    return;
  }

  if (method === 'GET' && pathname === '/api/events') {
    const roomCode = extractRoomCode(requestUrl.searchParams.get('roomCode') || '');
    const token = String(requestUrl.searchParams.get('token') || '');

    setCorsHeaders(res);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');

    const closeHandlers = [];
    const registerClose = (handler) => closeHandlers.push(handler);
    req.on('close', () => {
      closeHandlers.forEach((handler) => {
        try {
          handler();
        } catch {
          // ignore cleanup errors
        }
      });
    });

    manager.attachStream(roomCode, token, res, { onClose: registerClose });
    return;
  }

  sendText(res, 404, 'Not found');
});

server.listen(port, '0.0.0.0', () => {
  console.log(`esmfamil backend listening on http://0.0.0.0:${port}`);
});
