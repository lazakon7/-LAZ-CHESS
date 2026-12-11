const socket = io();
const $ = id => document.getElementById(id);

let myRole = null;
let roomCode = null;
let playerName = "";
let currentState = null;
let selected = null;
let legalMoves = [];
let promotionMoves = null;

const pieces = {
  K:"♔",Q:"♕",R:"♖",B:"♗",N:"♘",P:"♙",
  k:"♚",q:"♛",r:"♜",b:"♝",n:"♞",p:"♟"
};

function enter(data) {
  if (!data || !data.ok) {
    $("message").textContent = data?.error || "Ulanishda xato.";
    return;
  }

  roomCode = data.code;
  myRole = data.role;
  currentState = data.state;
  selected = null;
  legalMoves = [];

  $("lobby").hidden = true;
  $("game").hidden = false;
  $("roomCode").textContent = roomCode;
  $("roomName").textContent = data.state.roomName;
  $("role").textContent = {
    white:"Oq o'yinchi",
    black:"Qora o'yinchi",
    spectator:"Tomoshabin"
  }[myRole];

  history.replaceState({}, "", "?room=" + roomCode);
  update(data.state);
}

function joinRoom() {
  playerName = $("name").value.trim();
  const code = $("code").value.trim().toUpperCase();

  if (!playerName) {
    $("message").textContent = "Avval ismingizni kiriting.";
    return;
  }

  if (!code) {
    $("message").textContent = "Xona kodini kiriting.";
    return;
  }

  socket.emit("joinRoom", { code, name: playerName }, enter);
}

$("create").onclick = () => {
  playerName = $("name").value.trim();

  if (!playerName) {
    $("message").textContent = "Avval ismingizni kiriting.";
    return;
  }

  socket.emit("createRoom", { name: playerName }, enter);
};

$("join").onclick = joinRoom;

$("copy").onclick = async () => {
  const link = location.origin + "/?room=" + roomCode;

  try {
    await navigator.clipboard.writeText(link);
    $("copy").textContent = "Nusxalandi!";
  } catch {
    prompt("Havolani nusxalang:", link);
  }
};

socket.on("state", update);

socket.on("connect", () => {
  if (roomCode && playerName) {
    socket.emit("joinRoom", {
      code: roomCode,
      name: playerName
    }, enter);
  }
});

function parseBoard(fen) {
  const rows = fen.split(" ")[0].split("/");
  const result = [];

  for (const row of rows) {
    for (const ch of row) {
      if (/[1-8]/.test(ch)) {
        for (let n = 0; n < Number(ch); n++) result.push(".");
      } else {
        result.push(ch);
      }
    }
  }

  return result;
}

function squareName(index) {
  return "abcdefgh"[index % 8] + (8 - Math.floor(index / 8));
}

function update(state) {
  if (!state) return;

  currentState = state;
  selected = null;
  legalMoves = [];
  promotionMoves = null;
  $("promotion").hidden = true;

  $("roomName").textContent = state.roomName;
  $("white").textContent = state.players.white || "Kutilmoqda";
  $("black").textContent = state.players.black || "Kutilmoqda";
  $("spectators").textContent = state.spectators;
  $("status").textContent = state.status;
  updateResult(state);
  $("error").textContent = "";

  $("history").textContent = state.history.length
    ? state.history.map((m, i) =>
        (i % 2 === 0 ? (Math.floor(i / 2) + 1) + ". " : "") + m.san
      ).join(" ")
    : "Hali yurish yo'q.";

  renderBoard();
}

function updateResult(state) {
  const panel = $("resultPanel");
  if (!panel) return;

  if (!state.gameOver) {
    panel.hidden = true;
    return;
  }

  panel.hidden = false;
  const result = state.result;

  if (result && result.type === "checkmate") {
    panel.className = "result-panel win";

    if (myRole === result.winner) {
      $("resultTitle").textContent = "SIZ G'OLIBSIZ!";
    } else if (myRole === result.loser) {
      $("resultTitle").textContent = "SIZ YUTQAZDINGIZ";
    } else {
      $("resultTitle").textContent = "O'YIN TUGADI";
    }

    $("resultMessage").textContent =
      result.winnerName + " g'olib. " +
      result.loserName + " yutqazdi.";
  } else {
    panel.className = "result-panel draw";
    $("resultTitle").textContent = "DURANG!";
    $("resultMessage").textContent =
      "O'yin durang bilan yakunlandi. Hech kim yutqazmadi.";
  }
}

function renderBoard() {
  if (!currentState) return;

  const board = parseBoard(currentState.fen);
  const el = $("board");
  const fragment = document.createDocumentFragment();

  for (let displayIndex = 0; displayIndex < 64; displayIndex++) {
    const i = myRole === "black" ? 63 - displayIndex : displayIndex;
    const piece = board[i];
    const square = document.createElement("div");

    square.className = "square " +
      ((Math.floor(i / 8) + i % 8) % 2 === 0 ? "light" : "dark");

    if (selected === i) square.classList.add("selected");

    const last = currentState.lastMove;
    if (last && (squareName(i) === last.from || squareName(i) === last.to)) {
      square.classList.add("last");
    }

    const target = legalMoves.find(m => m.to === squareName(i));
    if (target) {
      square.classList.add(
        piece === "." ? "target" : "capture"
      );
    }

    if (piece !== ".") {
      const color = piece === piece.toUpperCase() ? "w" : "b";
      const img = document.createElement("img");
      img.className = "piece-image piece-" + color;
      img.src = "/pieces/" + color + piece.toUpperCase() + ".svg";
      img.alt = (color === "w" ? "Oq " : "Qora ") + piece.toUpperCase();
      img.draggable = false;
      square.appendChild(img);
    }
    square.onclick = () => clickSquare(i, piece);
    fragment.appendChild(square);
  }
  el.replaceChildren(fragment);
}

function selectPiece(index) {
  selected = index;
  legalMoves = [];

  const square = squareName(index);
  socket.emit("getLegalMoves", { square }, result => {
    if (!result?.ok) {
      selected = null;
      legalMoves = [];
      renderBoard();
      return;
    }

    legalMoves = result.moves || [];
    renderBoard();
  });

  renderBoard();
}

function sendMove(move, promotion) {
  const from = move.from;
  const to = move.to;

  selected = null;
  legalMoves = [];
  promotionMoves = null;
  $("promotion").hidden = true;
  renderBoard();

  socket.emit("move", {
    from,
    to,
    promotion: promotion || move.promotion || "q"
  }, result => {
    if (!result?.ok) {
      $("error").textContent = result?.error || "Yurishda xatolik.";
    }
  });
}

function clickSquare(index, piece) {
  if (!currentState || currentState.gameOver) return;
  if (!["white", "black"].includes(myRole)) return;

  const color = myRole === "white" ? "w" : "b";
  if (currentState.turn !== color) return;

  const ownPiece = piece !== "." && (
    color === "w"
      ? piece === piece.toUpperCase()
      : piece === piece.toLowerCase()
  );

  if (selected === null) {
    if (ownPiece) selectPiece(index);
    return;
  }

  if (ownPiece) {
    selectPiece(index);
    return;
  }

  const to = squareName(index);
  const choices = legalMoves.filter(m => m.to === to);

  if (!choices.length) {
    selected = null;
    legalMoves = [];
    renderBoard();
    return;
  }

  if (choices.length > 1 && choices.some(m => m.promotion)) {
    promotionMoves = choices;
    $("promotion").hidden = false;
    return;
  }

  sendMove(choices[0]);
}

$("promotion").addEventListener("click", event => {
  const button = event.target.closest("button[data-piece]");
  if (!button || !promotionMoves) return;

  const piece = button.dataset.piece;
  const move = promotionMoves.find(m => m.promotion === piece);

  if (move) sendMove(move, piece);
});

const params = new URLSearchParams(location.search);
const existingRoom = params.get("room");

if (existingRoom) {
  $("code").value = existingRoom;
  $("message").textContent =
    "Xonaga kirish uchun ismingizni yozib, Kirish tugmasini bosing.";
}
