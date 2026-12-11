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

const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(`LAZ CHESS: http://localhost:${PORT}`);
});
