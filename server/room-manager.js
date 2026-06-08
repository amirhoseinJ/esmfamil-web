import crypto from 'node:crypto';
import {
  CATEGORIES,
  COLOR_PALETTE,
  LETTER_POOL,
  MAX_CHAT_LENGTH,
  MAX_CHAT_MESSAGES,
  MAX_NAME_LENGTH,
  STATUS_POINTS,
  createEmptyAnswers,
  countFilled,
  normalizeLetter,
  normalizePersianText,
  pickAvatarLetter,
  startsWithLetter,
} from '../shared/game.js';
import { getWordsByLetter, matchCorpus } from './corpus.js';
import { generateAiName, generateDisplayName, generateRoomCode } from './slug.js';

const ROUND_COUNTDOWN_MS = 3000;
const AI_MAX_FILL_MS = 10000;

function createToken() {
  return crypto.randomBytes(18).toString('base64url');
}

function createId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function cloneAnswers(values = {}) {
  return CATEGORIES.reduce((acc, category) => {
    acc[category.key] = String(values[category.key] || '').slice(0, 32);
    return acc;
  }, {});
}

function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function resolveUniqueName(candidate, existingNames) {
  const base = normalizePersianText(String(candidate || '')).slice(0, MAX_NAME_LENGTH);
  if (!base) {
    return generateDisplayName(existingNames);
  }

  const normalizedExisting = new Set(existingNames.map((name) => normalizePersianText(name)));
  if (!normalizedExisting.has(base)) return base;

  let counter = 2;
  while (counter < 50) {
    const attempt = `${base} ${counter}`.slice(0, MAX_NAME_LENGTH);
    if (!normalizedExisting.has(normalizePersianText(attempt))) return attempt;
    counter += 1;
  }

  return `${base}-${Date.now()}`.slice(0, MAX_NAME_LENGTH);
}

function isHuman(player) {
  return !player.isAI;
}

function createAiPlayer(existingNames, colorIndex) {
  const aiName = generateAiName(existingNames);
  return {
    id: createId('ai'),
    token: createToken(),
    name: aiName,
    avatarLetter: pickAvatarLetter(aiName),
    isAdmin: false,
    isAI: true,
    connected: true,
    connectionIds: new Set(),
    joinedAt: Date.now(),
    lastSeenAt: Date.now(),
    score: 0,
    colorIndex,
  };
}

function buildSystemMessage(text) {
  return {
    id: createId('msg'),
    playerId: 'system',
    playerName: 'سیستم',
    text,
    createdAt: Date.now(),
    isSystem: true,
  };
}

export class RoomManager {
  constructor(options = {}) {
    this.rooms = new Map();
    this.connections = new Map();
    this.roomTtlMs = (options.roomTtlMinutes ?? 60 * 12) * 60 * 1000;
    this.finishedRoomTtlMs = (options.finishedRoomTtlMinutes ?? 120) * 60 * 1000;
    this.cleanupTimer = setInterval(() => this.cleanup(), 60 * 1000);
    this.cleanupTimer.unref?.();
  }

  createRoom(name, settings) {
    const existingCodes = new Set(this.rooms.keys());
    const code = generateRoomCode(existingCodes);
    const playerId = createId('player');
    const token = createToken();
    const playerName = resolveUniqueName(name ?? '', []);
    const room = {
      code,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      settings,
      adminPlayerId: playerId,
      players: new Map(),
      phase: 'lobby',
      chatMessages: [buildSystemMessage('اتاق ساخته شد. منتظر بازیکن‌های دیگر بمانید.')],
      currentRoundIndex: 0,
      letters: [],
      firstLetterPickerPlayerId: null,
      activeRound: null,
      letterSelection: null,
      review: null,
      roundHistory: [],
      pause: null,
    };

    room.players.set(playerId, {
      id: playerId,
      token,
      name: playerName,
      avatarLetter: pickAvatarLetter(playerName),
      isAdmin: true,
      isAI: false,
      connected: false,
      connectionIds: new Set(),
      joinedAt: Date.now(),
      lastSeenAt: Date.now(),
      score: 0,
      colorIndex: 0,
    });

    this.rooms.set(code, room);
    return { roomCode: code, token, playerId };
  }

  joinRoom(roomCode, name) {
    const room = this.rooms.get(roomCode);
    if (!room) {
      throw new Error('اتاق پیدا نشد.');
    }
    if (room.phase !== 'lobby') {
      throw new Error('بازی شروع شده و ورود بازیکن جدید بسته است.');
    }

    const humanPlayers = [...room.players.values()].filter(isHuman);
    if (humanPlayers.length >= room.settings.maxPlayers) {
      throw new Error('ظرفیت اتاق کامل است.');
    }

    const playerId = createId('player');
    const token = createToken();
    const existingNames = [...room.players.values()].map((player) => player.name);
    const playerName = resolveUniqueName(name ?? '', existingNames);

    room.players.set(playerId, {
      id: playerId,
      token,
      name: playerName,
      avatarLetter: pickAvatarLetter(playerName),
      isAdmin: false,
      isAI: false,
      connected: false,
      connectionIds: new Set(),
      joinedAt: Date.now(),
      lastSeenAt: Date.now(),
      score: 0,
      colorIndex: room.players.size % COLOR_PALETTE.length,
    });

    room.chatMessages.push(buildSystemMessage(`${playerName} به اتاق اضافه شد.`));
    this.trimChat(room);
    room.updatedAt = Date.now();
    this.emitRoomState(room);
    return { roomCode, token, playerId };
  }

  getRoomMeta(roomCode) {
    const room = this.rooms.get(roomCode);
    if (!room) {
      return {
        roomCode,
        exists: false,
        phase: null,
        playerCount: 0,
        maxPlayers: 0,
        joinable: false,
        reason: 'اتاق پیدا نشد.',
      };
    }

    const humanCount = [...room.players.values()].filter(isHuman).length;
    let joinable = room.phase === 'lobby' && humanCount < room.settings.maxPlayers;
    let reason;
    if (!joinable) {
      if (room.phase !== 'lobby') {
        reason = 'این اتاق وارد بازی شده است.';
      } else if (humanCount >= room.settings.maxPlayers) {
        reason = 'اتاق پر شده است.';
      }
    }

    return {
      roomCode,
      exists: true,
      phase: room.phase,
      playerCount: humanCount,
      maxPlayers: room.settings.maxPlayers,
      joinable,
      reason,
    };
  }

  getRoomStateForToken(roomCode, token) {
    const room = this.rooms.get(roomCode);
    if (!room) {
      throw new Error('اتاق پیدا نشد.');
    }
    const player = [...room.players.values()].find((candidate) => candidate.token === token);
    if (!player) {
      throw new Error('نشست شما برای این اتاق معتبر نیست.');
    }
    return {
      roomCode: room.code,
      playerId: player.id,
      token: player.token,
      snapshot: this.serializeRoom(room, player.id),
    };
  }

  attachStream(roomCode, token, res, hooks = {}) {
    const room = this.rooms.get(roomCode);
    if (!room) {
      this.writeEvent(res, 'room-closed', { message: 'اتاق پیدا نشد.' });
      res.end();
      return null;
    }

    const player = [...room.players.values()].find((candidate) => candidate.token === token);
    if (!player) {
      this.writeEvent(res, 'session-error', { message: 'نشست شما برای این اتاق معتبر نیست.' });
      res.end();
      return null;
    }

    const connectionId = createId('stream');
    const heartbeat = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        // connection cleanup is handled by the response close event
      }
    }, 15000);
    heartbeat.unref?.();

    this.connections.set(connectionId, { roomCode: room.code, playerId: player.id, res, heartbeat });
    player.connectionIds.add(connectionId);
    player.connected = true;
    player.lastSeenAt = Date.now();
    room.updatedAt = Date.now();

    hooks.onClose?.(() => {
      this.detachStream(connectionId);
    });

    this.writeEvent(res, 'session-ready', { roomCode: room.code, playerId: player.id, token: player.token });
    this.writeEvent(res, 'room-state', this.serializeRoom(room, player.id));
    this.emitRoomState(room);
    return { connectionId, roomCode: room.code, playerId: player.id, token: player.token };
  }

  detachStream(connectionId) {
    const entry = this.connections.get(connectionId);
    if (!entry) return;
    this.connections.delete(connectionId);
    clearInterval(entry.heartbeat);

    const room = this.rooms.get(entry.roomCode);
    const player = room?.players.get(entry.playerId);
    if (!room || !player) return;

    player.connectionIds.delete(connectionId);
    player.connected = player.connectionIds.size > 0;
    player.lastSeenAt = Date.now();
    room.updatedAt = Date.now();

    this.emitRoomState(room);
  }

  performAction(roomCode, token, type, payload = {}) {
    const room = this.rooms.get(roomCode);
    if (!room) {
      throw new Error('اتاق پیدا نشد.');
    }
    const player = [...room.players.values()].find((candidate) => candidate.token === token);
    if (!player) {
      throw new Error('نشست شما برای این اتاق معتبر نیست.');
    }

    switch (type) {
      case 'draft':
        this.updateDraft(roomCode, player.id, payload.draft || {});
        return { ok: true };
      case 'chat':
        this.sendChat(roomCode, player.id, payload.text || '');
        return { ok: true };
      case 'stop':
        this.stopRound(roomCode, player.id, payload.draft || {});
        return { ok: true };
      case 'start':
        this.startGame(roomCode, player.id);
        return { ok: true };
      case 'choose-letter':
        this.chooseLetter(roomCode, player.id, payload.letter || '');
        return { ok: true };
      case 'pause':
        this.pauseRound(roomCode, player.id);
        return { ok: true };
      case 'resume':
        this.resumeRound(roomCode, player.id);
        return { ok: true };
      case 'kick':
        this.kickPlayer(roomCode, player.id, payload.targetPlayerId || '');
        return { ok: true };
      case 'override':
        this.overrideField(roomCode, player.id, payload.targetPlayerId || '', payload.category || '', payload.overrideMode ?? null);
        return { ok: true };
      case 'confirm':
        this.confirmReview(roomCode, player.id);
        return { ok: true };
      default:
        throw new Error('عملیات ناشناخته است.');
    }
  }

  updateDraft(roomCode, playerId, draft) {
    const room = this.rooms.get(roomCode);
    if (!room || room.phase !== 'round' || !room.activeRound) return;
    if (room.pause?.active) return;
    const player = room.players.get(playerId);
    if (!player || player.isAI) return;

    const current = room.activeRound.drafts[playerId] ?? createEmptyAnswers();
    const merged = cloneAnswers({ ...current, ...draft });
    room.activeRound.drafts[playerId] = merged;
    room.updatedAt = Date.now();
    this.emitRoomState(room);
  }

  sendChat(roomCode, playerId, rawText) {
    const room = this.rooms.get(roomCode);
    if (!room || !room.settings.chatEnabled) return;
    if (room.pause?.active) return;
    const player = room.players.get(playerId);
    if (!player) return;

    const text = String(rawText || '').trim().slice(0, MAX_CHAT_LENGTH);
    if (!text) return;

    room.chatMessages.push({
      id: createId('msg'),
      playerId,
      playerName: player.name,
      text,
      createdAt: Date.now(),
    });
    this.trimChat(room);
    room.updatedAt = Date.now();
    this.emitRoomState(room);
  }

  kickPlayer(roomCode, adminPlayerId, targetPlayerId) {
    const room = this.rooms.get(roomCode);
    if (!room || room.phase !== 'lobby') return;
    if (room.adminPlayerId !== adminPlayerId) return;
    if (!targetPlayerId || targetPlayerId === adminPlayerId) return;

    const target = room.players.get(targetPlayerId);
    if (!target || target.isAI) return;

    room.players.delete(targetPlayerId);
    room.chatMessages.push(buildSystemMessage(`${target.name} از اتاق حذف شد.`));
    this.trimChat(room);
    room.updatedAt = Date.now();

    for (const connectionId of target.connectionIds) {
      const connection = this.connections.get(connectionId);
      if (!connection) continue;
      this.writeEvent(connection.res, 'room-kicked', { message: 'مدیر شما را از اتاق حذف کرد.' });
      connection.res.end();
      this.detachStream(connectionId);
    }

    this.emitRoomState(room);
  }

  startGame(roomCode, adminPlayerId) {
    const room = this.rooms.get(roomCode);
    if (!room || room.phase !== 'lobby') return;
    if (room.adminPlayerId !== adminPlayerId) {
      throw new Error('فقط مدیر اتاق می‌تواند بازی را شروع کند.');
    }

    const humanPlayers = [...room.players.values()].filter(isHuman);
    if (humanPlayers.length < 2 && !room.settings.aiMode) {
      throw new Error('برای شروع بازی حداقل دو بازیکن انسانی لازم است.');
    }
    if (humanPlayers.length < 1) {
      throw new Error('بدون بازیکن انسانی نمی‌شود بازی را آغاز کرد.');
    }

    if (room.settings.aiMode) {
      this.fillRoomWithAiPlayers(room);
    }

    room.letters = room.settings.manualLetterChoice
      ? []
      : shuffle(LETTER_POOL).slice(0, room.settings.roundsCount);
    room.currentRoundIndex = 1;
    room.firstLetterPickerPlayerId = this.pickRandomLetterSelector(room);
    room.phase = room.settings.manualLetterChoice ? 'letterPick' : 'round';
    room.letterSelection = null;
    room.review = null;
    room.roundHistory = [];
    room.players.forEach((player) => {
      player.score = 0;
    });
    room.chatMessages.push(buildSystemMessage('بازی شروع شد. آماده باش!'));
    this.trimChat(room);
    this.prepareRound(room);
  }

  fillRoomWithAiPlayers(room) {
    const openSeats = Math.max(0, room.settings.maxPlayers - room.players.size);
    for (let index = 0; index < openSeats; index += 1) {
      const aiPlayer = createAiPlayer(
        [...room.players.values()].map((player) => player.name),
        room.players.size % COLOR_PALETTE.length,
      );
      room.players.set(aiPlayer.id, aiPlayer);
      room.chatMessages.push(buildSystemMessage(`${aiPlayer.name} به عنوان بازیکن هوشمند وارد بازی شد.`));
    }
  }

  stopRound(roomCode, playerId, draft = {}) {
    const room = this.rooms.get(roomCode);
    if (!room || room.phase !== 'round' || !room.activeRound) return;
    if (room.pause?.active) return;
    const player = room.players.get(playerId);
    if (!player || player.isAI) return;
    if (room.activeRound.stopRequestedBy) return;
    room.activeRound.drafts[playerId] = cloneAnswers({
      ...(room.activeRound.drafts[playerId] ?? createEmptyAnswers()),
      ...(draft || {}),
    });
    room.activeRound.stopRequestedBy = playerId;
    this.finalizeRound(room);
  }

  chooseLetter(roomCode, playerId, rawLetter) {
    const room = this.rooms.get(roomCode);
    if (!room || room.phase !== 'letterPick' || !room.letterSelection) return;
    if (Date.now() < (room.letterSelection.revealEndsAt ?? 0)) return;
    if (room.letterSelection.selectorPlayerId !== playerId) {
      throw new Error('فقط بازیکنی که نوبتش است می‌تواند حرف را انتخاب کند.');
    }

    const letter = normalizeLetter(rawLetter);
    if (!letter || !room.letterSelection.availableLetters.includes(letter)) {
      throw new Error('حرف انتخاب‌شده معتبر نیست.');
    }

    this.finalizeLetterSelection(room, letter);
  }

  pauseRound(roomCode, playerId) {
    const room = this.rooms.get(roomCode);
    if (!room || room.phase !== 'round' || !room.activeRound) return;
    if (room.pause?.active) return;
    const player = room.players.get(playerId);
    if (!player || player.isAI) return;

    const remainingMs = Math.max(1000, (room.activeRound.endsAt ?? Date.now()) - Date.now());
    if (room.activeRound.deadlineTimer) clearTimeout(room.activeRound.deadlineTimer);
    room.activeRound.aiTasks.forEach((task) => clearTimeout(task));
    room.activeRound.deadlineTimer = null;
    room.activeRound.aiTasks = [];
    room.activeRound.pausedRemainingMs = remainingMs;
    room.activeRound.endsAt = null;
    room.pause = {
      active: true,
      byPlayerId: player.id,
      byPlayerName: player.name,
      remainingMs,
      pausedAt: Date.now(),
    };
    room.chatMessages.push(buildSystemMessage(`${player.name} بازی را متوقف کرد.`));
    this.trimChat(room);
    room.updatedAt = Date.now();
    this.emitRoomState(room);
  }

  resumeRound(roomCode, playerId) {
    const room = this.rooms.get(roomCode);
    if (!room || room.phase !== 'round' || !room.activeRound || !room.pause?.active) return;
    if (room.pause.byPlayerId !== playerId) {
      throw new Error('فقط بازیکنی که بازی را متوقف کرده می‌تواند آن را ادامه دهد.');
    }

    const remainingMs = Math.max(1000, room.pause.remainingMs ?? room.activeRound.pausedRemainingMs ?? 1000);
    room.pause = null;
    room.activeRound.pausedRemainingMs = null;
    room.activeRound.endsAt = Date.now() + ROUND_COUNTDOWN_MS + remainingMs;
    const timer = setTimeout(() => {
      this.finalizeRound(room);
    }, ROUND_COUNTDOWN_MS + remainingMs);
    timer.unref?.();
    room.activeRound.deadlineTimer = timer;

    room.players.forEach((player) => {
      if (player.isAI) this.scheduleAiPlayer(room, player.id, remainingMs, ROUND_COUNTDOWN_MS);
    });

    room.chatMessages.push(buildSystemMessage('بازی دوباره ادامه پیدا کرد.'));
    this.trimChat(room);
    room.updatedAt = Date.now();
    this.emitRoomState(room);
  }

  overrideField(roomCode, adminPlayerId, targetPlayerId, category, overrideMode) {
    const room = this.rooms.get(roomCode);
    if (!room || room.phase !== 'review' || !room.review) return;
    if (room.adminPlayerId !== adminPlayerId) return;
    if (!CATEGORIES.some((item) => item.key === category)) return;

    const currentOverrides = room.review.overrides[targetPlayerId] ?? {};
    if (overrideMode === null) {
      delete currentOverrides[category];
    } else if (overrideMode === 'forceValid' || overrideMode === 'forceInvalid') {
      currentOverrides[category] = overrideMode;
    } else {
      return;
    }
    room.review.overrides[targetPlayerId] = currentOverrides;
    room.review.byPlayer = this.calculateReview(
      room,
      room.review.finalizedInputs,
      room.review.letter,
      room.review.roundIndex,
      room.review.overrides,
    );
    room.updatedAt = Date.now();
    this.emitRoomState(room);
  }

  confirmReview(roomCode, adminPlayerId) {
    const room = this.rooms.get(roomCode);
    if (!room || room.phase !== 'review' || !room.review) return;
    if (room.adminPlayerId !== adminPlayerId) return;

    const roundScores = {};
    Object.entries(room.review.byPlayer).forEach(([playerId, review]) => {
      const player = room.players.get(playerId);
      if (!player) return;
      player.score = review.totalScore;
      roundScores[playerId] = review.roundScore;
    });

    room.roundHistory.push({
      roundIndex: room.review.roundIndex,
      letter: room.review.letter,
      pickerPlayerId: room.review.pickerPlayerId,
      pickerPlayerName: room.review.pickerPlayerName,
      scores: roundScores,
      details: JSON.parse(JSON.stringify(room.review.byPlayer)),
    });

    room.review = null;
    room.activeRound = null;

    if (room.currentRoundIndex >= room.settings.roundsCount) {
      room.phase = 'finished';
      room.chatMessages.push(buildSystemMessage('بازی تمام شد. جدول نهایی آماده است.'));
      this.trimChat(room);
      room.updatedAt = Date.now();
      this.emitRoomState(room);
      return;
    }

    room.currentRoundIndex += 1;
    this.prepareRound(room);
  }

  prepareRound(room) {
    if (room.settings.manualLetterChoice) {
      this.startLetterSelection(room);
      return;
    }
    this.startRound(room);
  }

  startLetterSelection(room) {
    const availableLetters = this.getAvailableLetters(room);
    if (!availableLetters.length) {
      throw new Error('حرف معتبری برای راند بعدی باقی نمانده است.');
    }
    const selectorPlayerId = this.getLetterSelectorPlayerId(room);
    if (!selectorPlayerId) {
      throw new Error('بازیکنی برای انتخاب حرف پیدا نشد.');
    }

    room.phase = 'letterPick';
    room.activeRound = null;
    room.pause = null;
    if (room.letterSelection?.pickTimer) clearTimeout(room.letterSelection.pickTimer);
    room.letterSelection = {
      roundIndex: room.currentRoundIndex,
      availableLetters,
      selectorPlayerId,
      selectedLetter: null,
      revealEndsAt: room.currentRoundIndex === 1 ? Date.now() + 3000 : 0,
      pickTimer: null,
    };

    room.updatedAt = Date.now();
    this.emitRoomState(room);

    const selector = room.players.get(room.letterSelection.selectorPlayerId);
    if (selector?.isAI) {
      const timer = setTimeout(() => {
        if (room.phase !== 'letterPick' || room.letterSelection?.selectorPlayerId !== selector.id) return;
        const options = room.letterSelection.availableLetters;
        const letter = options[Math.floor(Math.random() * options.length)] ?? '';
        if (letter) this.finalizeLetterSelection(room, letter);
      }, Math.max(350, room.letterSelection.revealEndsAt ? room.letterSelection.revealEndsAt - Date.now() + 450 : 600));
      timer.unref?.();
      room.letterSelection.pickTimer = timer;
    }
  }

  finalizeLetterSelection(room, chosenLetter) {
    if (!room.letterSelection) return;

    if (room.letterSelection.pickTimer) clearTimeout(room.letterSelection.pickTimer);
    room.letterSelection.selectedLetter = chosenLetter;

    room.letters[room.currentRoundIndex - 1] = chosenLetter;
    const selector = room.players.get(room.letterSelection.selectorPlayerId);
    const selectorName = selector?.name || 'یک بازیکن';
    room.chatMessages.push(buildSystemMessage(`حرف راند ${room.currentRoundIndex} «${chosenLetter}» توسط ${selectorName} انتخاب شد.`));
    this.trimChat(room);
    this.startRound(room, chosenLetter);
  }

  getLetterSelectorPlayerId(room) {
    const orderedPlayers = [...room.players.values()].sort((left, right) => left.joinedAt - right.joinedAt);
    if (!orderedPlayers.length) return null;

    const firstSelectorId = room.firstLetterPickerPlayerId ?? orderedPlayers[0]?.id ?? null;
    const firstSelectorIndex = Math.max(0, orderedPlayers.findIndex((player) => player.id === firstSelectorId));
    const selectorIndex = (firstSelectorIndex + Math.max(0, room.currentRoundIndex - 1)) % orderedPlayers.length;
    return orderedPlayers[selectorIndex]?.id ?? orderedPlayers[0]?.id ?? null;
  }

  pickRandomLetterSelector(room) {
    const orderedPlayers = [...room.players.values()].sort((left, right) => left.joinedAt - right.joinedAt);
    if (!orderedPlayers.length) return null;
    return orderedPlayers[Math.floor(Math.random() * orderedPlayers.length)]?.id ?? null;
  }

  getUpcomingLetterPickerIds(room, count = room.settings.roundsCount) {
    const orderedPlayers = [...room.players.values()].sort((left, right) => left.joinedAt - right.joinedAt);
    if (!orderedPlayers.length) return [];

    const firstSelectorId = room.firstLetterPickerPlayerId ?? orderedPlayers[0]?.id ?? null;
    const firstSelectorIndex = Math.max(0, orderedPlayers.findIndex((player) => player.id === firstSelectorId));
    const startOffset = Math.max(0, room.currentRoundIndex - 1);
    const total = Math.max(0, Math.min(count, room.settings.roundsCount - room.currentRoundIndex + 1));
    return Array.from({ length: total }, (_, index) => {
      const selectorIndex = (firstSelectorIndex + startOffset + index) % orderedPlayers.length;
      return orderedPlayers[selectorIndex]?.id ?? null;
    }).filter(Boolean);
  }

  getAvailableLetters(room) {
    const usedLetters = new Set(room.letters.filter(Boolean));
    return LETTER_POOL.filter((letter) => !usedLetters.has(letter));
  }

  startRound(room, forcedLetter = null) {
    if (room.letterSelection?.pickTimer) clearTimeout(room.letterSelection.pickTimer);
    if (room.activeRound?.deadlineTimer) clearTimeout(room.activeRound.deadlineTimer);
    room.activeRound?.aiTasks.forEach((task) => clearTimeout(task));

    const letter = forcedLetter ?? room.letters[room.currentRoundIndex - 1] ?? this.getAvailableLetters(room)[0];
    room.letters[room.currentRoundIndex - 1] = letter;
    const activeRound = {
      roundIndex: room.currentRoundIndex,
      letter,
      pickerPlayerId: room.letterSelection?.selectorPlayerId ?? this.getLetterSelectorPlayerId(room),
      endsAt: Date.now() + ROUND_COUNTDOWN_MS + room.settings.roundDurationSec * 1000,
      pausedRemainingMs: null,
      drafts: {},
      stopRequestedBy: null,
      aiTasks: [],
      deadlineTimer: null,
    };

    room.players.forEach((player) => {
      activeRound.drafts[player.id] = createEmptyAnswers();
    });

    const timer = setTimeout(() => {
      this.finalizeRound(room);
    }, ROUND_COUNTDOWN_MS + room.settings.roundDurationSec * 1000);
    timer.unref?.();
    activeRound.deadlineTimer = timer;

    room.activeRound = activeRound;
    room.phase = 'round';
    room.letterSelection = null;
    room.pause = null;
    room.updatedAt = Date.now();

    room.players.forEach((player) => {
      if (player.isAI) {
        this.scheduleAiPlayer(room, player.id, null, ROUND_COUNTDOWN_MS);
      }
    });

    this.emitRoomState(room);
  }

  scheduleAiPlayer(room, aiPlayerId, durationOverrideMs = null, leadDelayMs = 0) {
    const activeRound = room.activeRound;
    const aiPlayer = room.players.get(aiPlayerId);
    if (!activeRound || !aiPlayer) return;

    const answers = CATEGORIES.reduce((acc, category) => {
      const options = getWordsByLetter(category.key, activeRound.letter);
      const quality = Math.random();
      const shouldSkip = quality < 0.1 || (quality < 0.25 && Math.random() > 0.55);
      if (shouldSkip || options.length === 0) {
        acc[category.key] = '';
        return acc;
      }
      const choice = options[Math.floor(Math.random() * options.length)] ?? '';
      acc[category.key] = choice;
      return acc;
    }, createEmptyAnswers());

    const orderedCategories = shuffle([...CATEGORIES]).map((item) => item.key);
    const totalSteps = Math.max(3, Math.min(orderedCategories.length, 6));

    const totalDurationMs = Math.max(1000, Math.min(AI_MAX_FILL_MS, durationOverrideMs ?? room.settings.roundDurationSec * 1000));
    for (let step = 1; step <= totalSteps; step += 1) {
      const timeoutMs = leadDelayMs + Math.floor((totalDurationMs * (0.18 + Math.random() * 0.5) * step) / totalSteps);
      const task = setTimeout(() => {
        if (room.phase !== 'round' || !room.activeRound || room.activeRound.roundIndex !== activeRound.roundIndex || room.pause?.active) return;
        const partial = createEmptyAnswers();
        const revealCount = Math.ceil((orderedCategories.length / totalSteps) * step);
        orderedCategories.slice(0, revealCount).forEach((categoryKey) => {
          partial[categoryKey] = answers[categoryKey];
        });
        room.activeRound.drafts[aiPlayerId] = partial;
        room.updatedAt = Date.now();
        this.emitRoomState(room);
      }, timeoutMs);
      task.unref?.();
      activeRound.aiTasks.push(task);
    }
  }

  finalizeRound(room) {
    if (room.phase !== 'round' || !room.activeRound) return;
    room.pause = null;

    const activeRound = room.activeRound;
    room.phase = 'review';

    if (activeRound.deadlineTimer) clearTimeout(activeRound.deadlineTimer);
    activeRound.aiTasks.forEach((task) => clearTimeout(task));

    const finalizedInputs = [...room.players.keys()].reduce((acc, playerId) => {
      acc[playerId] = cloneAnswers(activeRound.drafts[playerId] ?? createEmptyAnswers());
      return acc;
    }, {});

    room.review = {
      roundIndex: activeRound.roundIndex,
      letter: activeRound.letter,
      pickerPlayerId: activeRound.pickerPlayerId ?? null,
      pickerPlayerName: room.players.get(activeRound.pickerPlayerId)?.name || null,
      finalizedInputs,
      overrides: {},
      byPlayer: this.calculateReview(room, finalizedInputs, activeRound.letter, activeRound.roundIndex, {}),
    };
    room.updatedAt = Date.now();

    this.emitRoomState(room);
  }

  calculateReview(room, finalizedInputs, letter, roundIndex, overrides) {
    const byPlayer = {};

    room.players.forEach((player) => {
      const rawAnswers = finalizedInputs[player.id] ?? createEmptyAnswers();
      const fields = {};

      CATEGORIES.forEach((category) => {
        const rawValue = rawAnswers[category.key] ?? '';
        const normalizedValue = normalizePersianText(rawValue);
        const empty = !normalizedValue;
        const corpusMatch = empty ? null : matchCorpus(category.key, normalizedValue);
        const overrideMode = overrides[player.id]?.[category.key] ?? null;
        const letterMatch = !empty && startsWithLetter(normalizedValue, letter);

        let baseValidity = false;
        let canonicalValue = corpusMatch?.canonical;
        let validationSource = 'none';

        if (empty) {
          validationSource = 'empty';
        } else if (overrideMode === 'forceValid') {
          baseValidity = true;
          validationSource = 'override';
          canonicalValue = canonicalValue ?? rawValue.trim();
        } else if (overrideMode === 'forceInvalid') {
          baseValidity = false;
          validationSource = 'override';
          canonicalValue = canonicalValue ?? rawValue.trim();
        } else if (letterMatch && corpusMatch) {
          baseValidity = true;
          validationSource = 'dictionary';
        }

        fields[category.key] = {
          category: category.key,
          label: category.label,
          rawValue,
          normalizedValue,
          canonicalValue,
          status: empty ? 'empty' : baseValidity ? 'valid' : 'invalid',
          points: 0,
          overrideMode,
          baseValidity,
          validationSource,
          letterMatch,
          compareKey: baseValidity ? normalizePersianText(canonicalValue ?? rawValue) : null,
        };
      });

      byPlayer[player.id] = {
        playerId: player.id,
        roundIndex,
        roundScore: 0,
        totalScore: player.score,
        fields,
      };
    });

    CATEGORIES.forEach((category) => {
      const groups = new Map();
      Object.values(byPlayer).forEach((review) => {
        const field = review.fields[category.key];
        if (!field.baseValidity || !field.compareKey) return;
        const group = groups.get(field.compareKey) ?? [];
        group.push(review.playerId);
        groups.set(field.compareKey, group);
      });

      Object.values(byPlayer).forEach((review) => {
        const field = review.fields[category.key];
        if (!field.normalizedValue) {
          field.status = 'empty';
          field.points = STATUS_POINTS.empty;
          return;
        }
        if (!field.baseValidity) {
          field.status = 'invalid';
          field.points = STATUS_POINTS.invalid;
          return;
        }
        const duplicates = field.compareKey ? groups.get(field.compareKey) ?? [] : [];
        if (duplicates.length > 1) {
          field.status = 'duplicate';
          field.points = STATUS_POINTS.duplicate;
          return;
        }
        field.status = 'valid';
        field.points = STATUS_POINTS.valid;
      });
    });

    Object.values(byPlayer).forEach((review) => {
      review.roundScore = CATEGORIES.reduce((sum, category) => sum + review.fields[category.key].points, 0);
      review.totalScore = review.roundScore + (room.players.get(review.playerId)?.score ?? 0);
    });

    return byPlayer;
  }

  serializeRoom(room, viewerPlayerId) {
    const currentDraft = room.activeRound?.drafts[viewerPlayerId] ?? createEmptyAnswers();
    const review = room.review
      ? {
          roundIndex: room.review.roundIndex,
          letter: room.review.letter,
          pickerPlayerId: room.review.pickerPlayerId,
          pickerPlayerName: room.review.pickerPlayerName,
          byPlayer: room.review.byPlayer,
          overrides: room.review.overrides,
        }
      : null;

    return {
      roomCode: room.code,
      phase: room.phase,
      adminPlayerId: room.adminPlayerId,
      settings: room.settings,
      players: [...room.players.values()]
        .sort((left, right) => left.joinedAt - right.joinedAt)
        .map((player) => {
          const draft = room.activeRound?.drafts[player.id] ?? createEmptyAnswers();
          const submitted = room.phase === 'round'
            ? countFilled(draft) === CATEGORIES.length
            : room.phase === 'letterPick'
              ? room.letterSelection?.selectorPlayerId === player.id
                ? Boolean(room.letterSelection?.selectedLetter)
                : false
              : room.phase !== 'lobby';
          return {
            id: player.id,
            name: player.name,
            avatarLetter: player.avatarLetter,
            isAdmin: player.isAdmin,
            isAI: player.isAI,
            connected: player.connected,
            joinedAt: player.joinedAt,
            score: player.score,
            colorIndex: player.colorIndex,
            submitted,
            lastSeenAt: player.lastSeenAt,
          };
        }),
      currentRoundIndex: room.currentRoundIndex,
      totalRounds: room.settings.roundsCount,
      currentLetter: room.phase === 'lobby' || room.phase === 'letterPick' ? null : room.review?.letter ?? room.activeRound?.letter ?? null,
      letterSelection: room.letterSelection
        ? {
            roundIndex: room.letterSelection.roundIndex,
            availableLetters: room.letterSelection.availableLetters,
            selectorPlayerId: room.letterSelection.selectorPlayerId,
            selectedLetter: room.letterSelection.selectedLetter,
            revealEndsAt: room.letterSelection.revealEndsAt,
            upcomingPickerIds: this.getUpcomingLetterPickerIds(room, 5),
          }
        : null,
      roundEndsAt: room.pause?.active ? null : room.activeRound?.endsAt ?? null,
      pausedRemainingMs: room.pause?.active ? room.pause.remainingMs : null,
      stopRequestedBy: room.activeRound?.stopRequestedBy ?? null,
      pause: room.pause
        ? {
            active: room.pause.active,
            byPlayerId: room.pause.byPlayerId,
            byPlayerName: room.pause.byPlayerName,
            canResume: room.pause.byPlayerId === viewerPlayerId,
          }
        : null,
      review,
      chatMessages: room.chatMessages,
      myDraft: currentDraft,
      canStart: this.canStart(room),
      roundHistory: room.roundHistory,
    };
  }

  emitRoomState(room) {
    room.players.forEach((player) => {
      for (const connectionId of player.connectionIds) {
        const connection = this.connections.get(connectionId);
        if (!connection) continue;
        this.writeEvent(connection.res, 'room-state', this.serializeRoom(room, player.id));
      }
    });
  }

  canStart(room) {
    const humanCount = [...room.players.values()].filter(isHuman).length;
    return humanCount >= 2 || (humanCount >= 1 && room.settings.aiMode);
  }

  trimChat(room) {
    if (room.chatMessages.length > MAX_CHAT_MESSAGES) {
      room.chatMessages = room.chatMessages.slice(-MAX_CHAT_MESSAGES);
    }
  }

  cleanup() {
    const now = Date.now();
    [...this.rooms.entries()].forEach(([code, room]) => {
      const ttl = room.phase === 'finished' ? this.finishedRoomTtlMs : this.roomTtlMs;
      if (now - room.updatedAt <= ttl) return;
      if (room.letterSelection?.pickTimer) clearTimeout(room.letterSelection.pickTimer);
      if (room.activeRound?.deadlineTimer) clearTimeout(room.activeRound.deadlineTimer);
      room.activeRound?.aiTasks.forEach((task) => clearTimeout(task));
      room.players.forEach((player) => {
        for (const connectionId of player.connectionIds) {
          const connection = this.connections.get(connectionId);
          if (!connection) continue;
          this.writeEvent(connection.res, 'room-closed', { message: 'اتاق منقضی شد.' });
          connection.res.end();
          this.detachStream(connectionId);
        }
      });
      this.rooms.delete(code);
    });
  }

  writeEvent(res, event, payload) {
    if (res.writableEnded || res.destroyed) return;
    try {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      // no-op; close listeners clean up dead connections
    }
  }
}

