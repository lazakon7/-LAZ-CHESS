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

function snapshot(room) {
  return {
    fen: room.game.fen(),
    history: room.game.history(),
    turn: room.game.turn(),
    status: room.game.isCheckmate()
      ? "MAT"
      : room.game.isDraw()
      ? "DURANG"
      : room.game.isCheck()
      ? "SHAH"
      : "O'YIN DAVOM ETMOQDA",
    spectators: room.spectators.size,
    players: {
      white: !!room.players.white,
      black: !!room.players.black
    }
  };
}

function broadcast(room) {
  io.to(room.code).emit("state", snapshot(room));
}

io.on("connection", socket => {
  socket.on("createRoom", callback => {
    let code;
    do { code = roomCode(); } while (rooms.has(code));

    const room = {
      code,
      game: new Chess(),
      players: { white: socket.id, black: null },
      spectators: new Set()
    };

    rooms.set(code, room);
    socket.join(code);
    socket.data.room = code;
    socket.data.role = "white";

    callback({ ok: true, code, role: "white", state: snapshot(room) });
    broadcast(room);
  });

  socket.on("joinRoom", ({ code }, callback) => {
    code = String(code || "").toUpperCase().trim();
    const room = rooms.get(code);

    if (!room) return callback({ ok: false, error: "Xona topilmadi." });

    let role = "spectator";

    if (!room.players.white) {
      role = "white";
      room.players.white = socket.id;
    } else if (!room.players.black) {
      role = "black";
      room.players.black = socket.id;
    } else {
      room.spectators.add(socket.id);
    }

    socket.join(code);
    socket.data.room = code;
    socket.data.role = role;

    callback({ ok: true, code, role, state: snapshot(room) });
    broadcast(room);
  });

  socket.on("move", ({ from, to, promotion }, callback) => {
    const code = socket.data.room;
    const room = rooms.get(code);
    if (!room) return callback({ ok: false, error: "Xona topilmadi." });

    const role = socket.data.role;
    const color = role === "white" ? "w" : role === "black" ? "b" : null;

    if (!color) return callback({ ok: false, error: "Tomoshabin yurish qila olmaydi." });
    if (room.players[role] !== socket.id) return callback({ ok: false, error: "Ruxsat yo'q." });
    if (room.game.turn() !== color) return callback({ ok: false, error: "Hozir sizning navbatingiz emas." });

    try {
      const move = room.game.move({
        from,
        to,
        promotion: promotion || "q"
      });

      if (!move) return callback({ ok: false, error: "Noto'g'ri yurish." });

      callback({ ok: true });
      broadcast(room);
    } catch {
      callback({ ok: false, error: "Bu yurish mumkin emas." });
    }
  });

  socket.on("disconnect", () => {
    const code = socket.data.room;
    const room = rooms.get(code);
    if (!room) return;

    if (room.players.white === socket.id) room.players.white = null;
    if (room.players.black === socket.id) room.players.black = null;
    room.spectators.delete(socket.id);

    if (!room.players.white && !room.players.black && room.spectators.size === 0) {
      rooms.delete(code);
    } else {
      broadcast(room);
    }
  });
});

app.get("/health", (req, res) => res.json({ status: "ok", app: "LAZ CHESS" }));

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`LAZ CHESS server: http://localhost:${PORT}`);
});
