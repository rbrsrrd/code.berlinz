const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const { AR_WORDS, EN_WORDS } = require('./words');

const app = express();
const server = http.createServer(app);

// 🛠️ تفعيل مكتبة الـ Sockets وتثبيت مسار الـ Path الرئيسي لها
const io = new Server(server, {
  path: '/socket.io'
});

// 🔥 تخديم الملفات الأساسية والمكتبات بشكل مباشر وقاطع لمنع أي تداخل مع المسارات الفرعية
app.get('/socket.io/socket.io.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'node_modules/socket.io/client-dist/socket.io.js'));
});
app.get('/style.css', (req, res) => res.sendFile(path.join(__dirname, 'style.css')));
app.get('/app.js', (req, res) => res.sendFile(path.join(__dirname, 'app.js')));
app.get('/i18n.js', (req, res) => res.sendFile(path.join(__dirname, 'i18n.js')));
app.get('/words.js', (req, res) => res.sendFile(path.join(__dirname, 'words.js')));
app.get('/sitemap.xml', (req, res) => res.sendFile(path.join(__dirname, 'sitemap.xml')));
app.get('/googlea14e8efac2f5b931.html', (req, res) => res.sendFile(path.join(__dirname, 'googlea14e8efac2f5b931.html')));
// تخديم الملفات العامة احتياطاً
app.use(express.static(__dirname));

// أي رابط للغرفة يخدم نفس ملف الـ HTML الرئيسي لتقرأ منه الأكواد
app.get('/room/:code', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// الرابط الرئيسي للموقع
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// ---------------------------------------------------------------
// In-memory room store. Fine for a self-hosted 2v2 party game;
// rooms are wiped if the server restarts.
// ---------------------------------------------------------------
const rooms = {}; // code -> room object

const SLOTS = ['red-spymaster', 'red-operative', 'blue-spymaster', 'blue-operative'];
const TURN_SECONDS = 90; // 1.5 minutes per turn (clue + guessing)
const RECONNECT_GRACE_MS = 90 * 1000; // how long a seat is held after a drop

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no ambiguous chars
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms[code]);
  return code;
}

function makePid() {
  return 'p_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function newBoard(startTeam) {
  // 🔥 تم التعديل هنا: استخدام طول المصفوفة الأقصر لمنع الـ undefined نهائياً لضمان استقرار الترجمة
  const minLength = Math.min(AR_WORDS.length, EN_WORDS.length);
  const indices = Array.from({ length: minLength }, (_, i) => i);
  const chosenIndices = shuffle(indices).slice(0, 25);
  
  const colors = [];
  for (let i = 0; i < (startTeam === 'red' ? 9 : 8); i++) colors.push('red');
  for (let i = 0; i < (startTeam === 'blue' ? 9 : 8); i++) colors.push('blue');
  for (let i = 0; i < 7; i++) colors.push('neutral');
  colors.push('assassin');
  const shuffledColors = shuffle(colors);
  
  return chosenIndices.map((idx, i) => ({
    wordAr: AR_WORDS[idx],
    wordEn: EN_WORDS[idx],
    color: shuffledColors[i],
    revealed: false
  }));
}

function freshRoom(code, lang) {
  return {
    code,
    lang: lang || 'en',
    players: {}, // pid -> { name, slot, socketId, disconnectTimer }
    phase: 'lobby', // lobby | playing | ended
    board: [],
    startTeam: 'red',
    currentTeam: 'red',
    clue: null, // { word, number }
    guessesLeft: 0,
    clueSubmitted: false,
    redRemaining: 9,
    blueRemaining: 8,
    log: [],
    winner: null,
    winReason: null,
    turnDeadline: null,
    turnTimeout: null,
  };
}

function roomPublicPlayers(room) {
  return Object.entries(room.players).map(([pid, p]) => ({
    id: pid,
    name: p.name,
    slot: p.slot,
    connected: !!p.socketId,
  }));
}

function boardFor(room, slot) {
  const isSpymaster = slot === 'red-spymaster' || slot === 'blue-spymaster';
  return room.board.map((c) => ({
    wordAr: c.wordAr,
    wordEn: c.wordEn,
    revealed: c.revealed,
    color: (c.revealed || isSpymaster) ? c.color : null,
  }));
}

function stateFor(room, pid) {
  const me = room.players[pid];
  const slot = me ? me.slot : null;
  return {
    code: room.code,
    myId: pid,
    lang: room.lang,
    phase: room.phase,
    players: roomPublicPlayers(room),
    mySlot: slot,
    myName: me ? me.name : null,
    board: room.phase === 'lobby' ? [] : boardFor(room, slot),
    currentTeam: room.currentTeam,
    startTeam: room.startTeam,
    clue: room.clue,
    guessesLeft: room.guessesLeft === Infinity ? -1 : room.guessesLeft,
    clueSubmitted: room.clueSubmitted,
    redRemaining: room.redRemaining,
    blueRemaining: room.blueRemaining,
    log: room.log.slice(-40),
    winner: room.winner,
    winReason: room.winReason,
    turnDeadline: room.turnDeadline,
    turnSeconds: TURN_SECONDS,
  };
}

function broadcast(room) {
  Object.entries(room.players).forEach(([pid, p]) => {
    if (p.socketId) io.to(p.socketId).emit('state', stateFor(room, pid));
  });
}

function addLog(room, team, text) {
  room.log.push({ team, text, t: Date.now() });
}

function slotTeam(slot) {
  return slot.startsWith('red') ? 'red' : 'blue';
}
function slotRole(slot) {
  return slot.endsWith('spymaster') ? 'spymaster' : 'operative';
}

function clearTurnTimer(room) {
  if (room.turnTimeout) {
    clearTimeout(room.turnTimeout);
    room.turnTimeout = null;
  }
  room.turnDeadline = null;
}

function startTurnTimer(room) {
  clearTurnTimer(room);
  room.turnDeadline = Date.now() + TURN_SECONDS * 1000;
  room.turnTimeout = setTimeout(() => {
    if (room.phase !== 'playing') return;
    addLog(room, room.currentTeam, 'turn_timeout');
    switchTurn(room);
    broadcast(room);
  }, TURN_SECONDS * 1000);
}

function attachPlayer(room, pid, socket, name) {
  const existing = room.players[pid];
  if (existing) {
    if (existing.disconnectTimer) {
      clearTimeout(existing.disconnectTimer);
      existing.disconnectTimer = null;
    }
    existing.socketId = socket.id;
    if (name) existing.name = name.slice(0, 20);
  } else {
    room.players[pid] = {
      name: (name || 'Player').slice(0, 20),
      slot: null,
      socketId: socket.id,
      disconnectTimer: null,
    };
  }
  socket.join(room.code);
  socket.data.room = room.code;
  socket.data.pid = pid;
}

function removePlayer(room, pid) {
  const p = room.players[pid];
  if (!p) return;
  if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
  delete room.players[pid];
  if (Object.keys(room.players).length === 0) {
    clearTurnTimer(room);
    delete rooms[room.code];
  }
}

io.on('connection', (socket) => {
  socket.on('createRoom', ({ name, lang, pid }) => {
    const code = makeCode();
    const room = freshRoom(code, lang);
    rooms[code] = room;
    attachPlayer(room, pid || makePid(), socket, name);
    broadcast(room);
  });

  socket.on('joinRoom', ({ code, name, pid }) => {
    code = (code || '').toUpperCase().trim();
    const room = rooms[code];
    if (!room) return socket.emit('errorMsg', 'roomNotFound');
    const alreadyIn = pid && room.players[pid];
    if (Object.keys(room.players).length >= 4 && !alreadyIn) {
      return socket.emit('errorMsg', 'roomFull');
    }
    attachPlayer(room, pid || makePid(), socket, name);
    broadcast(room);
  });

  socket.on('rejoinRoom', ({ code, pid, name }) => {
    code = (code || '').toUpperCase().trim();
    const room = rooms[code];
    if (!room || !pid) return socket.emit('errorMsg', 'roomNotFound');
    const alreadyIn = room.players[pid];
    if (!alreadyIn && Object.keys(room.players).length >= 4) {
      return socket.emit('errorMsg', 'roomFull');
    }
    attachPlayer(room, pid, socket, name);
    broadcast(room);
  });

  socket.on('setName', ({ name }) => {
    const room = rooms[socket.data.room];
    if (!room) return;
    const me = room.players[socket.data.pid];
    if (!me) return;
    const clean = (name || '').toString().trim().slice(0, 20);
    if (!clean) return;
    me.name = clean;
    broadcast(room);
  });

  socket.on('takeSlot', ({ slot }) => {
    const room = rooms[socket.data.room];
    if (!room || room.phase !== 'lobby') return;
    if (!SLOTS.includes(slot)) return;
    const taken = Object.values(room.players).some((p) => p.slot === slot);
    if (taken) return;
    if (room.players[socket.data.pid]) room.players[socket.data.pid].slot = slot;
    broadcast(room);
  });

  socket.on('leaveSlot', () => {
    const room = rooms[socket.data.room];
    if (!room || room.phase !== 'lobby') return;
    if (room.players[socket.data.pid]) room.players[socket.data.pid].slot = null;
    broadcast(room);
  });

  socket.on('startGame', () => {
    const room = rooms[socket.data.room];
    if (!room || room.phase !== 'lobby') return;
    const filledSlots = Object.values(room.players).map((p) => p.slot).filter(Boolean);
    const allFilled = SLOTS.every((s) => filledSlots.includes(s));
    if (!allFilled) return;

    room.startTeam = Math.random() < 0.5 ? 'red' : 'blue';
    room.currentTeam = room.startTeam;
    room.redRemaining = room.startTeam === 'red' ? 9 : 8;
    room.blueRemaining = room.startTeam === 'blue' ? 9 : 8;
    room.board = newBoard(room.startTeam);
    room.clue = null;
    room.guessesLeft = 0;
    room.clueSubmitted = false;
    room.phase = 'playing';
    room.winner = null;
    room.winReason = null;
    room.log = [];
    addLog(room, 'sys', `game_started:${room.startTeam}`);
    startTurnTimer(room);
    broadcast(room);
  });

  socket.on('submitClue', ({ word, number }) => {
    const room = rooms[socket.data.room];
    if (!room || room.phase !== 'playing') return;
    const me = room.players[socket.data.pid];
    if (!me || me.slot !== `${room.currentTeam}-spymaster`) return;
    if (room.clueSubmitted) return;
    word = (word || '').toString().trim().slice(0, 30);
    if (!word) return;
    const n = Math.max(0, Math.min(9, parseInt(number, 10) || 0));
    room.clue = { word, number: n };
    room.guessesLeft = n === 0 ? Infinity : n + 1;
    room.clueSubmitted = true;
    addLog(room, room.currentTeam, `clue:${word}:${n}`);
    broadcast(room);
  });

  socket.on('guessCell', ({ index }) => {
    const room = rooms[socket.data.room];
    if (!room || room.phase !== 'playing') return;
    const me = room.players[socket.data.pid];
    if (!me || me.slot !== `${room.currentTeam}-operative`) return;
    if (!room.clueSubmitted || room.guessesLeft <= 0) return;
    const cell = room.board[index];
    if (!cell || cell.revealed) return;

    cell.revealed = true;
    const activeWord = room.lang === 'ar' ? cell.wordAr : cell.wordEn;

    if (cell.color === 'assassin') {
      addLog(room, room.currentTeam, `assassin:${activeWord}`);
      endGame(room, room.currentTeam === 'red' ? 'blue' : 'red', 'assassin');
      return broadcast(room);
    }

    if (cell.color === room.currentTeam) {
      if (room.currentTeam === 'red') room.redRemaining--; else room.blueRemaining--;
      addLog(room, room.currentTeam, `hit:${activeWord}`);
      room.guessesLeft = room.guessesLeft === Infinity ? Infinity : room.guessesLeft - 1;
      if ((room.currentTeam === 'red' && room.redRemaining <= 0) || (room.currentTeam === 'blue' && room.blueRemaining <= 0)) {
        endGame(room, room.currentTeam, 'complete');
        return broadcast(room);
      }
      if (room.guessesLeft <= 0) {
        addLog(room, 'sys', 'guesses_exhausted');
        switchTurn(room);
      }
    } else if (cell.color === 'neutral') {
      addLog(room, room.currentTeam, `neutral:${activeWord}`);
      switchTurn(room);
    } else {
      const opp = cell.color;
      if (opp === 'red') room.redRemaining--; else room.blueRemaining--;
      addLog(room, room.currentTeam, `wrong_team:${activeWord}`);
      if ((opp === 'red' && room.redRemaining <= 0) || (opp === 'blue' && room.blueRemaining <= 0)) {
        endGame(room, opp, 'complete');
        return broadcast(room);
      }
      switchTurn(room);
    }
    broadcast(room);
  });

  socket.on('endTurn', () => {
    const room = rooms[socket.data.room];
    if (!room || room.phase !== 'playing') return;
    const me = room.players[socket.data.pid];
    if (!me || !me.slot || slotTeam(me.slot) !== room.currentTeam) return;
    if (!room.clueSubmitted) return;
    addLog(room, 'sys', 'turn_ended_voluntarily');
    switchTurn(room);
    broadcast(room);
  });

  socket.on('rematch', () => {
    const room = rooms[socket.data.room];
    if (!room) return;
    clearTurnTimer(room);
    room.phase = 'lobby';
    room.board = [];
    room.winner = null;
    room.winReason = null;
    room.log = [];
    broadcast(room);
  });

  socket.on('setLang', ({ lang }) => {
    const room = rooms[socket.data.room];
    if (!room) return;
    room.lang = lang;
    broadcast(room);
  });

  socket.on('leaveRoom', () => {
    const room = rooms[socket.data.room];
    if (!room || !socket.data.pid) return;
    removePlayer(room, socket.data.pid);
    socket.leave(room.code);
    if (rooms[room.code]) broadcast(room);
  });

  socket.on('disconnect', () => {
    const code = socket.data.room;
    const pid = socket.data.pid;
    const room = rooms[code];
    if (!room || !pid) return;
    const p = room.players[pid];
    if (!p) return;
    p.socketId = null;
    broadcast(room);
    p.disconnectTimer = setTimeout(() => {
      const stillRoom = rooms[code];
      if (!stillRoom) return;
      const stillP = stillRoom.players[pid];
      if (stillP && !stillP.socketId) {
        removePlayer(stillRoom, pid);
        if (rooms[code]) broadcast(stillRoom);
      }
    }, RECONNECT_GRACE_MS);
  });
});

function switchTurn(room) {
  room.currentTeam = room.currentTeam === 'red' ? 'blue' : 'red';
  room.clue = null;
  room.clueSubmitted = false;
  room.guessesLeft = 0;
  startTurnTimer(room);
}

function endGame(room, winner, reason) {
  clearTurnTimer(room);
  room.phase = 'ended';
  room.winner = winner;
  room.winReason = reason;
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`CODE BERLINZ running on port ${PORT}`));
