const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const { Chess } = require("chess.js");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

const rooms = new Map();

function roomCode() {
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

function cleanName(name) {
  return String(name || "").trim().slice(0, 24);
}

function snapshot(room) {
  const game = room.game;
  const history = game.history({ verbose: true });

  let status = game.turn() === "w" ? "OQ YURADI" : "QORA YURADI";

  if (game.isCheckmate()) {
    status = game.turn() === "w"
      ? "MAT — QORA G'ALABA"
      : "MAT — OQ G'ALABA";
  } else if (game.isStalemate()) {
    status = "PAT — DURANG";
  } else if (game.isInsufficientMaterial()) {
    status = "DURANG — MATERIALLAR YETARLI EMAS";
  } else if (game.isThreefoldRepetition()) {
    status = "DURANG — POZITSIYA TAKRORLANDI";
  } else if (game.isDraw()) {
    status = "DURANG";
  } else if (game.isCheck()) {
    status = "SHAH — " + (game.turn() === "w" ? "OQ" : "QORA") + " YURADI";
  }

  const winner = game.isCheckmate()
    ? (game.turn() === "w" ? "black" : "white")
    : null;

  const result = game.isCheckmate()
    ? {
        type: "checkmate",
        winner,
        loser: winner === "white" ? "black" : "white",
        winnerName: room.players[winner]?.name || "G'olib",
        loserName: room.players[winner === "white" ? "black" : "white"]?.name || "Raqib"
      }
    : game.isDraw() ? { type: "draw" } : null;

  return {
    code: room.code,
    result,
    roomName: room.name,
    fen: game.fen(),
    turn: game.turn(),
    status,
    gameOver: game.isGameOver(),
    check: game.isCheck(),
    history: history.map(m => ({
      san: m.san,
      from: m.from,
      to: m.to
    })),
    lastMove: history.length
      ? { from: history.at(-1).from, to: history.at(-1).to }
      : null,
    players: {
      white: room.players.white?.name || null,
      black: room.players.black?.name || null
    },
    spectators: room.spectators.size
  };
}

function broadcast(room) {
  io.to(room.code).emit("state", snapshot(room));
}

function reply(callback, data) {
  if (typeof callback === "function") callback(data);
}

io.on("connection", socket => {
  socket.on("createRoom", ({ name }, callback) => {
    name = cleanName(name);

    if (!name) {
      return reply(callback, { ok: false, error: "Ismingizni kiriting." });
    }

    let code;
    do {
      code = roomCode();
    } while (rooms.has(code));

    const room = {
      code,
      name,
      game: new Chess(),
      players: {
        white: { id: socket.id, name },
        black: null
      },
      spectators: new Set()
    };

    rooms.set(code, room);
    socket.join(code);
    socket.data.room = code;
    socket.data.role = "white";

    reply(callback, {
      ok: true,
      code,
      role: "white",
      state: snapshot(room)
    });

    broadcast(room);
  });

  socket.on("joinRoom", ({ code, name }, callback) => {
    code = String(code || "").trim().toUpperCase();
    name = cleanName(name);

    if (!name) {
      return reply(callback, { ok: false, error: "Ismingizni kiriting." });
    }

    const room = rooms.get(code);

    if (!room) {
      return reply(callback, { ok: false, error: "Bunday xona topilmadi." });
    }

    let role = "spectator";

    if (!room.players.white) {
      role = "white";
      room.players.white = { id: socket.id, name };
    } else if (!room.players.black) {
      role = "black";
      room.players.black = { id: socket.id, name };
    } else {
      room.spectators.add(socket.id);
    }

    socket.join(code);
    socket.data.room = code;
    socket.data.role = role;

    reply(callback, {
      ok: true,
      code,
      role,
      state: snapshot(room)
    });

    broadcast(room);
  });

  socket.on("getLegalMoves", ({ square }, callback) => {
    const room = rooms.get(socket.data.room);
    if (!room) return reply(callback, { ok: false });

    const role = socket.data.role;
    const player = room.players[role];
    const color = role === "white" ? "w" : role === "black" ? "b" : null;

    if (
      !color ||
      !player ||
      player.id !== socket.id ||
      room.game.turn() !== color ||
      room.game.isGameOver()
    ) {
      return reply(callback, { ok: false, moves: [] });
    }

    try {
      const moves = room.game.moves({
        square,
        verbose: true
      }).map(m => ({
        from: m.from,
        to: m.to,
        flags: m.flags,
        promotion: m.promotion || null
      }));

      reply(callback, { ok: true, moves });
    } catch {
      reply(callback, { ok: false, moves: [] });
    }
  });

  socket.on("move", ({ from, to, promotion }, callback) => {
    const room = rooms.get(socket.data.room);

    if (!room) {
      return reply(callback, { ok: false, error: "Xona topilmadi." });
    }

    const role = socket.data.role;
    const color = role === "white" ? "w" : role === "black" ? "b" : null;
    const player = room.players[role];

    if (!color || !player || player.id !== socket.id) {
      return reply(callback, {
        ok: false,
        error: "Tomoshabin yurish qila olmaydi."
      });
    }

    if (room.game.isGameOver()) {
      return reply(callback, { ok: false, error: "O'yin tugagan." });
    }

    if (room.game.turn() !== color) {
      return reply(callback, { ok: false, error: "Hozir sizning navbatingiz emas." });
    }

    try {
      room.game.move({
        from,
        to,
        promotion: promotion || "q"
      });

      reply(callback, { ok: true });
      broadcast(room);
    } catch {
      reply(callback, {
        ok: false,
        error: "Bu yurish shaxmat qoidalariga mos emas."
      });
    }
  });

  socket.on("disconnect", () => {
    const code = socket.data.room;
    const room = rooms.get(code);
    if (!room) return;

    for (const color of ["white", "black"]) {
      if (room.players[color]?.id === socket.id) {
        room.players[color] = null;
      }
    }

    room.spectators.delete(socket.id);

    if (!room.players.white && !room.players.black && !room.spectators.size) {
      rooms.delete(code);
    } else {
      broadcast(room);
    }
  });
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", app: "LAZ CHESS" });
});


// TIK-TAK ARENA — alohida multiplayer namespace
const tikTakIo = io.of('/tiktak');
const tikTakRooms = new Map();
const TIKTAK_MAX_ROOMS = 100;

function sendTikTakRoomList() {
  const list = [...tikTakRooms.entries()].map(([name, room]) => ({
    name: room.displayName,
    players: room.players.length,
    size: room.size,
    status: room.players.length === 1 ? 'waiting' : 'playing'
  }));

  tikTakIo.emit('room-list', list);
}

function tikTakNeeded(size) {
  return size === 3 ? 3 : size === 5 ? 4 : 5;
}

function checkTikTakResult(room) {
  const n = room.size;
  const count = tikTakNeeded(n);
  const board = room.board;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      for (const [dr, dc] of [[0,1],[1,0],[1,1],[1,-1]]) {
        const line = [];

        for (let k = 0; k < count; k++) {
          const rr = r + dr * k;
          const cc = c + dc * k;
          if (rr < 0 || rr >= n || cc < 0 || cc >= n) break;
          line.push(rr * n + cc);
        }

        if (line.length === count) {
          const mark = board[line[0]];
          if (mark && line.every(i => board[i] === mark)) {
            return { winner: mark, line };
          }
        }
      }
    }
  }

  if (board.every(Boolean)) return { draw: true };
  return null;
}

function sendTikTakState(name) {
  const room = tikTakRooms.get(name);
  if (!room) return;

  tikTakIo.to(name).emit('game-state', {
    board: room.board,
    turn: room.turn,
    size: room.size,
    active: room.active,
    result: room.result,
    players: room.players.length,
    scores: room.scores
  });
}

tikTakIo.on('connection', socket => {
  console.log('Ulandi:', socket.id);
  sendTikTakRoomList();

  socket.on('create-room', data => {
    if (socket.data.room) {
      return socket.emit('room-error', 'Avval joriy xonadan chiqing.');
    }

    if (typeof data === 'string') data = { name: data };

    if (!data || typeof data.name !== 'string') return;

    const name = data.name.trim().toLowerCase();
    const size = Number(data.size || 3);

    if (!name || name.length > 30) {
      return socket.emit('room-error', 'Nom 1–30 belgidan iborat bo‘lsin.');
    }

    if (![3,5,7].includes(size)) {
      return socket.emit('room-error', 'Maydon hajmi noto‘g‘ri.');
    }

    if (tikTakRooms.has(name)) {
      return socket.emit('room-error', 'Bu nom band.');
    }

    if (tikTakRooms.size >= TIKTAK_MAX_ROOMS) {
      return socket.emit('room-error', 'Hozircha xonalar limiti to‘lgan.');
    }

    const room = {
      displayName: data.name.trim(),
      owner: socket.id,
      players: [socket.id],
      board: Array(size * size).fill(''),
      size,
      turn: 'X',
      active: false,
      result: null,
      scores: { X: 0, O: 0, D: 0 }
    };

    tikTakRooms.set(name, room);
    sendTikTakRoomList();
    socket.join(name);
    socket.data.room = name;
    socket.data.mark = 'X';

    socket.emit('room-created', { name });
    socket.emit('waiting-for-player', { name });
  });

  socket.on('join-room', name => {
    if (socket.data.room) {
      return socket.emit('room-error', 'Avval joriy xonadan chiqing.');
    }

    if (typeof name !== 'string') return;

    name = name.trim().toLowerCase();
    const room = tikTakRooms.get(name);

    if (!room) return socket.emit('room-error', 'Bunday xona topilmadi.');
    if (room.players.length >= 2) return socket.emit('room-error', 'Xona to‘la.');
    if (room.owner === socket.id) return;

    room.players.push(socket.id);
    sendTikTakRoomList();
    room.active = true;

    socket.join(name);
    socket.data.room = name;
    socket.data.mark = 'O';

    tikTakIo.to(name).emit('game-ready', {
      message: 'Ikkala o‘yinchi ham ulandi!'
    });

    sendTikTakState(name);
  });

  socket.on('make-move', index => {
    const now = Date.now();
    if (socket.data.lastMoveAt && now - socket.data.lastMoveAt < 150) return;
    socket.data.lastMoveAt = now;

    const name = socket.data.room;
    const room = tikTakRooms.get(name);

    if (!room || !room.active || !Number.isInteger(index)) return;
    if (index < 0 || index >= room.board.length) return;
    if (room.players[room.turn === 'X' ? 0 : 1] !== socket.id) return;
    if (room.board[index] || room.result) return;

    room.board[index] = room.turn;

    const result = checkTikTakResult(room);

    if (result) {
      room.result = result;
      room.active = false;

      if (result.draw) room.scores.D++;
      else room.scores[result.winner]++;
    } else {
      room.turn = room.turn === 'X' ? 'O' : 'X';
    }

    sendTikTakState(name);
  });

  socket.on('restart-game', () => {
    const name = socket.data.room;
    const room = tikTakRooms.get(name);

    if (!room || room.owner !== socket.id || room.players.length !== 2) return;

    room.board = Array(room.size * room.size).fill('');
    room.turn = 'X';
    room.active = true;
    room.result = null;

    sendTikTakState(name);
  });

  socket.on('change-size', size => {
    const name = socket.data.room;
    const room = tikTakRooms.get(name);

    if (!room || room.owner !== socket.id || room.players.length !== 2) return;
    if (![3,5,7].includes(size)) return;

    room.size = size;
    room.board = Array(size * size).fill('');
    room.turn = 'X';
    room.active = true;
    room.result = null;

    sendTikTakState(name);
  });

  socket.on('disconnect', () => {
    const name = socket.data.room;
    const room = tikTakRooms.get(name);
    if (!room) return;

    if (room.owner === socket.id) {
      tikTakIo.to(name).emit('player-left');
      tikTakRooms.delete(name);
      console.log('Xona egasi chiqdi, xona yopildi:', name);
    } else {
      room.players = room.players.filter(id => id !== socket.id);
      room.active = false;
      room.board = Array(room.size * room.size).fill('');
      room.turn = 'X';
      room.result = null;

      tikTakIo.to(name).emit('player-left');
      console.log('Ikkinchi o‘yinchi chiqdi:', name);
    }

    sendTikTakRoomList();
  });
});


const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(`LAZ CHESS: http://localhost:${PORT}`);
});
