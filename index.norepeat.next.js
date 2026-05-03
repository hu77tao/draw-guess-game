import express from "express";
import http from "http";
import cors from "cors";
import { Server } from "socket.io";
import { getWordLibrary, getWordLibraryStats, pickBalancedWord, saveWordLibrary } from "./words.js";

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3001;
const HOST = process.env.HOST || "0.0.0.0";
const DEFAULT_ROUND_DURATION = 90;
const DEFAULT_TOTAL_ROUNDS = 5;
const MAX_PLAYERS = 16;
const MIN_PLAYERS = 2;
const ROOM_IDLE_TIMEOUT = 30 * 60 * 1000;
const ALLOWED_DURATIONS = [60, 90, 120, 150, 180, 210, 240];
const ALLOWED_ROUNDS = Array.from({ length: 28 }, (_, index) => index + 3);

const rooms = new Map();

app.get("/health", (_, res) => {
  res.json({ ok: true, message: "\u4f60\u753b\u6211\u731c\u670d\u52a1\u8fd0\u884c\u4e2d" });
});

app.get("/api/admin/words", (_, res) => {
  const wordCategories = getWordLibrary();
  res.json({
    ok: true,
    wordCategories,
    activeCategories: Object.keys(wordCategories),
    stats: getWordLibraryStats()
  });
});

app.put("/api/admin/words", (req, res) => {
  try {
    const nextWordCategories = req.body?.wordCategories ?? req.body;
    const savedWordCategories = saveWordLibrary(nextWordCategories);
    res.json({
      ok: true,
      message: "\u8bcd\u5e93\u5df2\u4fdd\u5b58\u5e76\u7acb\u5373\u751f\u6548\u3002",
      wordCategories: savedWordCategories,
      activeCategories: Object.keys(savedWordCategories),
      stats: getWordLibraryStats()
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      message: error instanceof Error ? error.message : "\u8bcd\u5e93\u4fdd\u5b58\u5931\u8d25\u3002"
    });
  }
});

function createRoom(roomId, ownerSocketId) {
  return {
    id: roomId,
    ownerId: ownerSocketId,
    status: "waiting",
    paused: false,
    players: [],
    currentEntry: null,
    turnNumber: 0,
    rotationOrder: [],
    totalRounds: DEFAULT_TOTAL_ROUNDS,
    roundDuration: DEFAULT_ROUND_DURATION,
    timeLeft: DEFAULT_ROUND_DURATION,
    timer: null,
    cleanupTimer: null,
    canvasEvents: [],
    canvasVersion: 0,
    roundEnding: false,`r`n    usedWords: new Set()
  };
}

function randomRoomId() {
  return Math.random().toString(36).slice(2, 7).toUpperCase();
}

function maskWord(word) {
  return Array.from(word)
    .map(() => "_")
    .join(" ");
}

function getConnectedPlayers(room) {
  return room.players.filter((player) => player.connected);
}

function getCurrentDrawer(room) {
  return room.players.find((player) => player.isDrawer);
}

function getActiveGuessers(room) {
  return room.players.filter((player) => player.connected && !player.isDrawer);
}

function getRoundNumber(room) {
  const rotationSize = room.rotationOrder.length || room.players.length;
  if (!rotationSize || room.turnNumber === 0) {
    return 0;
  }

  return Math.ceil(room.turnNumber / rotationSize);
}

function safePlayer(player) {
  return {
    id: player.id,
    sessionId: player.sessionId,
    name: player.name,
    score: player.score,
    isOwner: player.isOwner,
    hasGuessed: player.hasGuessed,
    isDrawer: player.isDrawer,
    connected: player.connected
  };
}

function buildRoomPayload(room) {
  const drawer = getCurrentDrawer(room);
  const currentWord = room.currentEntry?.word || "";
  const wordHint = room.currentEntry
    ? `${room.currentEntry.hint}\uff1a${maskWord(currentWord)}`
    : "";

  return {
    id: room.id,
    ownerId: room.ownerId,
    status: room.status,
    paused: room.paused,
    totalRounds: room.totalRounds,
    roundDuration: room.roundDuration,
    turnNumber: room.turnNumber,
    roundNumber: getRoundNumber(room),
    timeLeft: room.timeLeft,
    currentDrawerId: drawer?.id ?? null,
    currentDrawerName: drawer?.name ?? "",
    currentCategory: room.currentEntry?.category || "",
    currentDifficulty: room.currentEntry?.difficulty || "",
    wordHint,
    players: room.players.map(safePlayer),
    onlineCount: getConnectedPlayers(room).length,
    maxPlayers: MAX_PLAYERS,
    canvasEvents: room.canvasEvents,
    canvasVersion: room.canvasVersion
  };
}

function emitRoomInfo(room) {
  io.to(room.id).emit("room_info", buildRoomPayload(room));
}

function broadcastSystemMessage(room, message) {
  io.to(room.id).emit("chat_message", {
    type: "system",
    message,
    createdAt: Date.now()
  });
}

function clearTimer(room) {
  if (room.timer) {
    clearInterval(room.timer);
    room.timer = null;
  }
}

function clearCleanupTimer(room) {
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  }
}

function scheduleRoomCleanup(room) {
  clearCleanupTimer(room);
  room.cleanupTimer = setTimeout(() => {
    const latestRoom = rooms.get(room.id);
    if (!latestRoom) {
      return;
    }

    if (getConnectedPlayers(latestRoom).length === 0) {
      clearTimer(latestRoom);
      rooms.delete(latestRoom.id);
    }
  }, ROOM_IDLE_TIMEOUT);
}

function resetCanvas(room) {
  room.canvasEvents = [];
  room.canvasVersion += 1;
}

function syncOwner(room) {
  const currentOwner = room.players.find(
    (player) => player.connected && player.id === room.ownerId
  );
  const nextOwner = currentOwner || getConnectedPlayers(room)[0] || null;

  room.ownerId = nextOwner?.id ?? null;
  room.players.forEach((player) => {
    player.isOwner = Boolean(nextOwner && player.sessionId === nextOwner.sessionId);
  });
}

function endGame(room) {
  clearTimer(room);
  room.status = "ended";
  room.paused = false;
  room.currentEntry = null;
  room.timeLeft = 0;
  room.roundEnding = false;
  room.rotationOrder = [];`r`n  room.usedWords = new Set();
  room.players.forEach((player) => {
    player.isDrawer = false;
    player.hasGuessed = false;
  });

  const ranking = [...room.players]
    .sort((a, b) => b.score - a.score)
    .map(safePlayer);

  io.to(room.id).emit("game_over", {
    message: "\u6e38\u620f\u7ed3\u675f\uff01",
    ranking
  });
  emitRoomInfo(room);
}

function getCurrentAnswer(room) {
  return room.currentEntry?.word || "";
}

function scheduleRoundEnd(room, answerMessage) {
  if (room.roundEnding) {
    return;
  }

  room.roundEnding = true;
  clearTimer(room);

  io.to(room.id).emit("chat_message", {
    type: "answer",
    message: answerMessage,
    createdAt: Date.now()
  });

  setTimeout(() => {
    if (!rooms.has(room.id)) {
      return;
    }
    startNextRound(room);
  }, 2200);
}

function runRoundTimer(room) {
  clearTimer(room);
  room.timer = setInterval(() => {
    if (room.paused) {
      return;
    }

    room.timeLeft -= 1;
    io.to(room.id).emit("timer_update", { timeLeft: room.timeLeft });
    emitRoomInfo(room);

    if (room.timeLeft <= 0) {
      scheduleRoundEnd(room, `\u65f6\u95f4\u5230\uff01\u672c\u8f6e\u7b54\u6848\u662f\uff1a${getCurrentAnswer(room)}`);
    }
  }, 1000);
}

function startRoundTimer(room, resetTime = true) {
  room.paused = false;
  if (resetTime) {
    room.usedWords.add(room.currentEntry.word);`r`n  room.timeLeft = room.roundDuration;
  }

  io.to(room.id).emit("timer_update", { timeLeft: room.timeLeft });
  emitRoomInfo(room);
  runRoundTimer(room);
}

function emitRoundPayloadToPlayer(room, player) {
  const drawer = getCurrentDrawer(room);
  if (!drawer || !room.currentEntry || !player.connected || !player.id) {
    return;
  }

  io.to(player.id).emit("next_round", {
    roomId: room.id,
    roundNumber: getRoundNumber(room),
    totalRounds: room.totalRounds,
    drawerId: drawer.id,
    drawerName: drawer.name,
    timeLeft: room.timeLeft,
    isDrawer: player.sessionId === drawer.sessionId,
    category: room.currentEntry.category,
    difficulty: room.currentEntry.difficulty,
    wordHint: `${room.currentEntry.hint}\uff1a${maskWord(room.currentEntry.word)}`,
    secretWord: player.sessionId === drawer.sessionId ? room.currentEntry.word : ""
  });
}

function emitRoundPayload(room) {
  room.players.forEach((player) => emitRoundPayloadToPlayer(room, player));
}

function pauseRoom(room, message) {
  clearTimer(room);
  room.paused = true;
  if (message) {
    broadcastSystemMessage(room, message);
  }
  emitRoomInfo(room);
}

function resumeRoomIfReady(room) {
  if (room.status !== "playing" || !room.paused) {
    return;
  }

  if (getConnectedPlayers(room).length < MIN_PLAYERS) {
    return;
  }

  const drawer = getCurrentDrawer(room);
  if (!drawer || !drawer.connected) {
    broadcastSystemMessage(room, "\u5f53\u524d\u753b\u624b\u4e0d\u5728\u7ebf\uff0c\u81ea\u52a8\u5207\u6362\u5230\u4e0b\u4e00\u8f6e\u3002");
    startNextRound(room);
    return;
  }

  room.paused = false;
  broadcastSystemMessage(room, "\u4eba\u6570\u6062\u590d\uff0c\u7ee7\u7eed\u672c\u8f6e\u3002");
  room.players.forEach((player) => emitRoundPayloadToPlayer(room, player));
  startRoundTimer(room, false);
}

function getTotalTurns(room) {
  return room.totalRounds * room.rotationOrder.length;
}

function startNextRound(room) {
  clearTimer(room);
  room.roundEnding = false;

  const connectedPlayers = getConnectedPlayers(room);
  if (connectedPlayers.length < MIN_PLAYERS) {
    room.players.forEach((player) => {
      player.isDrawer = false;
      player.hasGuessed = false;
    });
    room.status = "playing";
    pauseRoom(room, "\u5728\u7ebf\u4eba\u6570\u4e0d\u8db3\uff0c\u6e38\u620f\u5df2\u6682\u505c\uff0c\u7b49\u5f85\u73a9\u5bb6\u52a0\u5165\u6216\u91cd\u8fde\u3002");
    return;
  }

  const rotationSize = room.rotationOrder.length;
  if (rotationSize === 0) {
    room.status = "waiting";
    room.paused = false;
    room.currentEntry = null;
    room.turnNumber = 0;
    room.usedWords.add(room.currentEntry.word);`r`n  room.timeLeft = room.roundDuration;
    room.players.forEach((player) => {
      player.isDrawer = false;
      player.hasGuessed = false;
    });
    broadcastSystemMessage(room, "\u5f53\u524d\u53ef\u53c2\u4e0e\u7684\u73a9\u5bb6\u4e0d\u8db3\uff0c\u5df2\u8fd4\u56de\u7b49\u5f85\u72b6\u6001\u3002");
    emitRoomInfo(room);
    return;
  }

  let nextDrawer = null;
  while (room.turnNumber < getTotalTurns(room)) {
    room.turnNumber += 1;
    const nextSessionId = room.rotationOrder[(room.turnNumber - 1) % rotationSize];
    const candidate = room.players.find(
      (player) => player.sessionId === nextSessionId && player.connected
    );

    if (candidate) {
      nextDrawer = candidate;
      break;
    }
  }

  if (!nextDrawer) {
    endGame(room);
    return;
  }

  room.status = "playing";
  room.paused = false;
  room.currentEntry = pickBalancedWord({`r`n    excludedWords: [...room.usedWords]`r`n  });

  if (!room.currentEntry) {
    room.status = "waiting";
    room.paused = false;
    room.currentEntry = null;
    room.usedWords.add(room.currentEntry.word);`r`n  room.timeLeft = room.roundDuration;
    room.players.forEach((player) => {
      player.isDrawer = false;
      player.hasGuessed = false;
    });
    broadcastSystemMessage(room, "\u5f53\u524d\u8bcd\u5e93\u6ca1\u6709\u53ef\u7528\u8bcd\u8bed\uff0c\u8bf7\u5148\u5230\u8bcd\u5e93\u540e\u53f0\u4fdd\u5b58\u8bcd\u5e93\u3002");
    emitRoomInfo(room);
    return;
  }

  room.usedWords.add(room.currentEntry.word);`r`n  room.timeLeft = room.roundDuration;
  resetCanvas(room);

  room.players.forEach((player) => {
    player.isDrawer = player.sessionId === nextDrawer.sessionId;
    player.hasGuessed = false;
  });

  broadcastSystemMessage(
    room,
    `\u65b0\u56de\u5408\u5f00\u59cb\uff01\u5f53\u524d\u753b\u624b\uff1a${nextDrawer.name}\uff0c\u8bcd\u8bed\u5206\u7c7b\uff1a${room.currentEntry.category}\uff0c\u96be\u5ea6\uff1a${room.currentEntry.difficulty}`
  );
  emitRoomInfo(room);
  emitRoundPayload(room);
  startRoundTimer(room, false);
}

function handleRoomChange(room, message) {
  if (room.players.length === 0) {
    clearTimer(room);
    clearCleanupTimer(room);
    rooms.delete(room.id);
    return;
  }

  syncOwner(room);
  const connectedPlayers = getConnectedPlayers(room);

  if (connectedPlayers.length === 0) {
    clearTimer(room);
    if (room.status === "playing") {
      room.paused = true;
    }
    scheduleRoomCleanup(room);
    emitRoomInfo(room);
    return;
  }

  clearCleanupTimer(room);
  if (message) {
    broadcastSystemMessage(room, message);
  }

  if (room.status === "playing") {
    if (connectedPlayers.length < MIN_PLAYERS) {
      pauseRoom(room, "\u5728\u7ebf\u4eba\u6570\u4e0d\u8db3\uff0c\u6e38\u620f\u5df2\u6682\u505c\uff0c\u7b49\u5f85\u73a9\u5bb6\u52a0\u5165\u6216\u91cd\u8fde\u3002");
      return;
    }

    const drawer = getCurrentDrawer(room);
    if (!drawer || !drawer.connected) {
      broadcastSystemMessage(room, "\u5f53\u524d\u753b\u624b\u5df2\u79bb\u5f00\uff0c\u672c\u8f6e\u81ea\u52a8\u5207\u6362\u3002");
      startNextRound(room);
      return;
    }

    const activeGuessers = getActiveGuessers(room);
    if (activeGuessers.length > 0 && activeGuessers.every((player) => player.hasGuessed)) {
      scheduleRoundEnd(room, `\u672c\u8f6e\u5168\u90e8\u731c\u4e2d\uff01\u7b54\u6848\u662f\uff1a${getCurrentAnswer(room)}`);
      return;
    }
  }

  emitRoomInfo(room);
}

function removePlayerFromRoom(room, sessionId) {
  const playerIndex = room.players.findIndex((player) => player.sessionId === sessionId);
  if (playerIndex === -1) {
    return;
  }

  const [removedPlayer] = room.players.splice(playerIndex, 1);
  handleRoomChange(room, `${removedPlayer.name} \u79bb\u5f00\u4e86\u623f\u95f4\u3002`);
}

function disconnectPlayer(room, sessionId, socketId) {
  const player = room.players.find((item) => item.sessionId === sessionId);
  if (!player || player.id !== socketId) {
    return;
  }

  player.connected = false;
  player.id = null;
  handleRoomChange(room, `${player.name} \u65ad\u5f00\u8fde\u63a5\uff0c\u4fdd\u7559\u4e86\u623f\u95f4\u4f4d\u7f6e\uff0c\u53ef\u7a0d\u540e\u91cd\u8fde\u3002`);
}

io.on("connection", (socket) => {
  socket.on("join_room", ({ roomId, playerName, sessionId }) => {
    const trimmedName = String(playerName || "").trim();
    const normalizedRoomId = String(roomId || "").trim().toUpperCase() || randomRoomId();
    const normalizedSessionId = String(sessionId || "").trim() || socket.id;

    if (!trimmedName) {
      socket.emit("error_message", { message: "\u8bf7\u8f93\u5165\u73a9\u5bb6\u6635\u79f0\u3002" });
      return;
    }

    let room = rooms.get(normalizedRoomId);
    if (!room) {
      room = createRoom(normalizedRoomId, socket.id);
      rooms.set(normalizedRoomId, room);
    }

    clearCleanupTimer(room);

    const duplicateName = room.players.some(
      (player) => player.sessionId !== normalizedSessionId && player.name === trimmedName
    );
    if (duplicateName) {
      socket.emit("error_message", { message: "\u8be5\u6635\u79f0\u5df2\u88ab\u5360\u7528\uff0c\u8bf7\u6362\u4e00\u4e2a\u6635\u79f0\u3002" });
      return;
    }

    let player = room.players.find((item) => item.sessionId === normalizedSessionId);
    const onlineCount = getConnectedPlayers(room).length;
    if (!player && onlineCount >= MAX_PLAYERS) {
      socket.emit("error_message", { message: "\u623f\u95f4\u5728\u7ebf\u4eba\u6570\u5df2\u6ee1\uff0c\u6700\u591a\u652f\u6301 16 \u4eba\u3002" });
      return;
    }

    if (player && !player.connected && onlineCount >= MAX_PLAYERS) {
      socket.emit("error_message", { message: "\u623f\u95f4\u5728\u7ebf\u4eba\u6570\u5df2\u6ee1\uff0c\u8bf7\u7a0d\u540e\u91cd\u8fde\u3002" });
      return;
    }

    socket.join(normalizedRoomId);
    socket.data.roomId = normalizedRoomId;
    socket.data.sessionId = normalizedSessionId;

    if (player) {
      const previousSocketId = player.id;
      if (previousSocketId && previousSocketId !== socket.id) {
        const previousSocket = io.sockets.sockets.get(previousSocketId);
        previousSocket?.leave(normalizedRoomId);
        previousSocket?.disconnect(true);
      }

      player.id = socket.id;
      player.name = trimmedName;
      player.connected = true;
      syncOwner(room);

      socket.emit("joined_room", {
        roomId: normalizedRoomId,
        playerId: socket.id,
        rejoined: true
      });

      broadcastSystemMessage(room, `${trimmedName} \u5df2\u91cd\u65b0\u52a0\u5165\u623f\u95f4\u3002`);
      emitRoomInfo(room);
      if (room.status === "playing" && room.currentEntry) {
        emitRoundPayloadToPlayer(room, player);
      }
      resumeRoomIfReady(room);
      return;
    }

    player = {
      id: socket.id,
      sessionId: normalizedSessionId,
      name: trimmedName,
      score: 0,
      isOwner: false,
      hasGuessed: false,
      isDrawer: false,
      connected: true
    };

    room.players.push(player);
    syncOwner(room);

    socket.emit("joined_room", {
      roomId: normalizedRoomId,
      playerId: socket.id,
      rejoined: false
    });

    if (room.status === "playing") {
      broadcastSystemMessage(room, `${trimmedName} \u52a0\u5165\u4e86\u623f\u95f4\uff0c\u672c\u5c40\u53ef\u4ee5\u7acb\u5373\u731c\u8bcd\uff0c\u4e0b\u5c40\u4f1a\u52a0\u5165\u753b\u624b\u8f6e\u6362\u3002`);
      emitRoomInfo(room);
      emitRoundPayloadToPlayer(room, player);
      resumeRoomIfReady(room);
      return;
    }

    broadcastSystemMessage(room, `${trimmedName} \u52a0\u5165\u4e86\u623f\u95f4\u3002`);
    emitRoomInfo(room);
  });

  socket.on("leave_room", () => {
    const { roomId, sessionId } = socket.data;
    if (!roomId || !sessionId) {
      return;
    }

    const room = rooms.get(roomId);
    if (!room) {
      return;
    }

    socket.leave(roomId);
    removePlayerFromRoom(room, sessionId);
    socket.data.roomId = null;
    socket.data.sessionId = null;
  });

  socket.on("update_room_settings", ({ roomId, roundDuration, totalRounds }) => {
    const room = rooms.get(roomId);
    if (!room) {
      return;
    }

    if (room.ownerId !== socket.id) {
      socket.emit("error_message", { message: "\u53ea\u6709\u623f\u4e3b\u53ef\u4ee5\u4fee\u6539\u623f\u95f4\u8bbe\u7f6e\u3002" });
      return;
    }

    if (room.status === "playing") {
      socket.emit("error_message", { message: "\u6e38\u620f\u8fdb\u884c\u4e2d\u65e0\u6cd5\u4fee\u6539\u623f\u95f4\u8bbe\u7f6e\u3002" });
      return;
    }

    if (ALLOWED_DURATIONS.includes(roundDuration)) {
      room.roundDuration = roundDuration;
      room.timeLeft = roundDuration;
    }

    if (ALLOWED_ROUNDS.includes(totalRounds)) {
      room.totalRounds = totalRounds;
    }

    emitRoomInfo(room);
  });

  socket.on("start_game", ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room) {
      return;
    }

    syncOwner(room);
    if (room.ownerId !== socket.id) {
      socket.emit("error_message", { message: "\u53ea\u6709\u623f\u4e3b\u53ef\u4ee5\u5f00\u59cb\u6e38\u620f\u3002" });
      return;
    }

    if (room.status === "playing") {
      socket.emit("error_message", { message: "\u5f53\u524d\u6e38\u620f\u8fdb\u884c\u4e2d\uff0c\u65e0\u6cd5\u91cd\u590d\u5f00\u59cb\u3002" });
      return;
    }

    room.players = room.players.filter((player) => player.connected);
    syncOwner(room);

    if (getConnectedPlayers(room).length < MIN_PLAYERS) {
      socket.emit("error_message", { message: "\u81f3\u5c11\u9700\u8981 2 \u540d\u5728\u7ebf\u73a9\u5bb6\u624d\u80fd\u5f00\u59cb\u3002" });
      return;
    }

    room.turnNumber = 0;
    room.currentEntry = null;
    room.rotationOrder = getConnectedPlayers(room).map((player) => player.sessionId);
    room.roundEnding = false;
    room.status = "playing";
    room.paused = false;
    resetCanvas(room);

    room.players.forEach((player) => {
      player.score = 0;
      player.hasGuessed = false;
      player.isDrawer = false;
    });

    startNextRound(room);
  });

  socket.on("draw", ({ roomId, figure }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== "playing" || room.paused) {
      return;
    }

    const drawer = getCurrentDrawer(room);
    if (!drawer || drawer.id !== socket.id) {
      return;
    }

    if (figure?.type === "clear") {
      resetCanvas(room);
    } else if (figure) {
      room.canvasEvents.push(figure);
    }

    socket.to(room.id).emit("draw", figure);
    emitRoomInfo(room);
  });

  socket.on("guess", ({ roomId, message }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== "playing" || room.paused || !room.currentEntry) {
      return;
    }

    const player = room.players.find((item) => item.id === socket.id);
    if (!player || player.isDrawer || player.hasGuessed || !player.connected) {
      return;
    }

    const trimmedMessage = String(message || "").trim();
    if (!trimmedMessage) {
      return;
    }

    const isCorrect = trimmedMessage === room.currentEntry.word;

    io.to(room.id).emit("chat_message", {
      type: isCorrect ? "correct" : "guess",
      playerName: player.name,
      message: isCorrect ? `${player.name} \u731c\u5bf9\u4e86\uff01` : trimmedMessage,
      createdAt: Date.now()
    });

    if (!isCorrect) {
      return;
    }

    player.hasGuessed = true;

    const guessScore = 100 + room.timeLeft * 5;
    player.score += guessScore;

    const drawer = getCurrentDrawer(room);
    if (drawer) {
      drawer.score += 60;
    }

    io.to(player.id).emit("correct_guess", {
      message: "\u4f60\u731c\u5bf9\u4e86\uff01",
      score: guessScore
    });

    emitRoomInfo(room);

    const activeGuessers = getActiveGuessers(room);
    if (activeGuessers.length > 0 && activeGuessers.every((item) => item.hasGuessed)) {
      scheduleRoundEnd(room, `\u672c\u8f6e\u5168\u90e8\u731c\u4e2d\uff01\u7b54\u6848\u662f\uff1a${getCurrentAnswer(room)}`);
    }
  });

  socket.on("disconnect", () => {
    const { roomId, sessionId } = socket.data;
    if (!roomId || !sessionId) {
      return;
    }

    const room = rooms.get(roomId);
    if (!room) {
      return;
    }

    disconnectPlayer(room, sessionId, socket.id);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`draw-guess-game server running on http://${HOST}:${PORT}`);
});



