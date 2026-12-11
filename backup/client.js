const socket = io();

const $ = id => document.getElementById(id);
let myRole = null;
let roomCode = null;
let currentState = null;
let selected = null;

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
  $("lobby").hidden = true;
  $("game").hidden = false;
  $("roomCode").textContent = roomCode;
  $("role").textContent = {
    white:"Oq o'yinchi",
    black:"Qora o'yinchi",
    spectator:"Tomoshabin"
  }[myRole];
  history.replaceState({}, "", "?room=" + roomCode);
  update(data.state);
}

$("create").onclick = () => {
  socket.emit("createRoom", enter);
};

$("join").onclick = () => {
  const code = $("code").value.trim().toUpperCase();
  if (!code) return;
  socket.emit("joinRoom", {code}, enter);
};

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

function parseBoard(fen) {
  const rows = fen.split(" ")[0].split("/");
  const result = [];
  for (const row of rows) {
    for (const ch of row) {
      if (/[1-8]/.test(ch)) {
        for (let n = 0; n < Number(ch); n++) result.push(".");
      } else result.push(ch);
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

  $("white").textContent = state.players.white ? "Ulangan" : "Kutilmoqda";
  $("black").textContent = state.players.black ? "Ulangan" : "Kutilmoqda";
  $("spectators").textContent = state.spectators;
  $("status").textContent = state.status + (
    state.status === "O'YIN DAVOM ETMOQDA"
      ? (state.turn === "w" ? " — Oq yuradi" : " — Qora yuradi")
      : ""
  );

  $("history").textContent = state.history.length
    ? state.history.map((m,i) => (i%2===0 ? (Math.floor(i/2)+1)+". " : "") + m).join(" ")
    : "Hali yurish yo'q.";

  renderBoard();
}

function renderBoard() {
  const board = parseBoard(currentState.fen);
  const el = $("board");
  el.innerHTML = "";

  board.forEach((piece,i) => {
    const square = document.createElement("div");
    square.className = "square " + (
      (Math.floor(i/8)+i%8)%2===0 ? "light" : "dark"
    );

    if (selected === i) square.classList.add("selected");
    square.textContent = pieces[piece] || "";

    square.onclick = () => clickSquare(i, piece);
    el.appendChild(square);
  });
}

function clickSquare(i,piece) {
  if (!currentState || !["white","black"].includes(myRole)) return;

  const turn = currentState.turn;
  const myColor = myRole === "white" ? "w" : "b";
  if (turn !== myColor) return;

  const ownPiece = piece !== "." &&
    (myColor === "w" ? piece === piece.toUpperCase() : piece === piece.toLowerCase());

  if (selected === null) {
    if (ownPiece) {
      selected = i;
      renderBoard();
    }
    return;
  }

  if (ownPiece) {
    selected = i;
    renderBoard();
    return;
  }

  const from = squareName(selected);
  const to = squareName(i);
  selected = null;
  renderBoard();

  socket.emit("move", {from,to,promotion:"q"}, result => {
    if (!result.ok) $("status").textContent = result.error;
  });
}

const params = new URLSearchParams(location.search);
const existingRoom = params.get("room");

if (existingRoom) {
  $("code").value = existingRoom;
  socket.on("connect", () => {
    if (!roomCode) socket.emit("joinRoom", {code:existingRoom}, enter);
  });
}
