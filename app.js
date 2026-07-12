(function(){
"use strict";

/* ============================================================
   Persistent player identity (survives refresh / reconnects)
   ============================================================ */
let pid = localStorage.getItem('cb_pid');
if(!pid){
  pid = 'p_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  localStorage.setItem('cb_pid', pid);
}
let myName = localStorage.getItem('cb_name') || '';

/* ============================================================
   Language handling
   ============================================================ */
let lang = localStorage.getItem('cb_lang') || (navigator.language || 'en').slice(0,2);
if(!I18N[lang]) lang = 'en';

function t(key, vars){
  let str = (I18N[lang] && I18N[lang][key]) || (I18N.en[key]) || key;
  if(vars){
    Object.keys(vars).forEach(k=>{ str = str.replace(`{${k}}`, vars[k]); });
  }
  return str;
}

function applyTranslations(){
  const cfg = LANGUAGES.find(l=>l.code===lang) || LANGUAGES[0];
  document.getElementById('htmlRoot').setAttribute('lang', lang);
  document.getElementById('htmlRoot').setAttribute('dir', cfg.dir);

  document.querySelectorAll('[data-i18n]').forEach(elx=>{
    elx.textContent = t(elx.getAttribute('data-i18n'));
  });
  document.querySelectorAll('[data-i18n-ph]').forEach(elx=>{
    elx.setAttribute('placeholder', t(elx.getAttribute('data-i18n-ph')));
  });
  document.querySelectorAll('[data-i18n-opt]').forEach(elx=>{
    elx.textContent = t(elx.getAttribute('data-i18n-opt'));
  });
  document.querySelectorAll('[data-empty-i18n]').forEach(elx=>{
    if(elx.dataset.filled !== '1') elx.textContent = t(elx.getAttribute('data-empty-i18n'));
  });
  document.getElementById('entryTitle').textContent = entryMode === 'create' ? t('createRoom') : t('joinRoom');
  renderLangSelect();
  if(lastState) render(lastState);
}

function renderLangSelect(){
  const sel = document.getElementById('langSelect');
  sel.innerHTML = '';
  LANGUAGES.forEach(l=>{
    const opt = document.createElement('option');
    opt.value = l.code; opt.textContent = l.label;
    if(l.code===lang) opt.selected = true;
    sel.appendChild(opt);
  });
}

/* ============================================================
   Loading screen
   ============================================================ */
function runLoadingScreen(cb){
  const msgs = t('loading');
  const msgEl = document.getElementById('loadingMsg');
  const fill = document.getElementById('loadingFill');
  let i = 0;
  msgEl.textContent = Array.isArray(msgs) ? msgs[0] : 'Loading…';
  const msgTimer = setInterval(()=>{
    i = (i+1) % (Array.isArray(msgs) ? msgs.length : 1);
    if(Array.isArray(msgs)) msgEl.textContent = msgs[i];
  }, 650);

  let pct = 0;
  const barTimer = setInterval(()=>{
    pct += Math.random()*18 + 6;
    if(pct >= 100){
      pct = 100;
      fill.style.width = '100%';
      clearInterval(barTimer);
      clearInterval(msgTimer);
      setTimeout(()=>{
        document.getElementById('loadingScreen').style.opacity = '0';
        setTimeout(()=>{
          document.getElementById('loadingScreen').classList.add('hidden');
          cb();
        }, 450);
      }, 300);
    } else {
      fill.style.width = pct + '%';
    }
  }, 260);
}

/* ============================================================
   Screen management
   ============================================================ */
function showScreen(id){
  ['menuScreen','lobbyScreen','gameScreen'].forEach(s=>{
    document.getElementById(s).classList.toggle('hidden', s!==id);
  });
}

/* ============================================================
   Socket.io connection
   ============================================================ */
const socket = io();
let lastState = null;
let entryMode = 'create'; // 'create' | 'join'
let pendingJoinCode = null;
let isRejoining = false;

// Fires on the very first connection AND on every automatic socket.io
// reconnect after a dropped connection (wifi blip, tab backgrounded, etc.)
// — not just on a manual page refresh. This is what actually keeps a
// player "un-stuck" without them having to do anything.
socket.on('connect', ()=>{
  const savedRoom = localStorage.getItem('cb_room');
  if(savedRoom){
    isRejoining = true;
    socket.emit('rejoinRoom', { code: savedRoom, pid, name: myName });
  }
});

socket.on('state', (state)=>{
  lastState = state;
  isRejoining = false;
  // Remember this room so a refresh (or a dropped connection) can silently
  // resume the same seat instead of dumping the player back at the menu.
  if(state.code) localStorage.setItem('cb_room', state.code);
  if(state.myName){
    myName = state.myName;
    localStorage.setItem('cb_name', myName);
  }
  render(state);
});

socket.on('errorMsg', (code)=>{
  if(isRejoining){
    // Silent-reconnect attempt failed (room gone / pid unknown) — don't
    // show a scary error, just drop the stale room and show the menu.
    isRejoining = false;
    localStorage.removeItem('cb_room');
    showScreen('menuScreen');
    return;
  }
  const errEl = document.getElementById('entryError');
  errEl.textContent = t('error' + code.charAt(0).toUpperCase() + code.slice(1));
  errEl.classList.remove('hidden');
});

/* ============================================================
   Entry flow (menu -> name/code modal)
   ============================================================ */
function openEntry(mode){
  entryMode = mode;
  document.getElementById('entryTitle').textContent = mode==='create' ? t('createRoom') : t('joinRoom');
  document.getElementById('codeField').classList.toggle('hidden', mode!=='join');
  document.getElementById('entryError').classList.add('hidden');
  if(pendingJoinCode){
    document.getElementById('codeInput').value = pendingJoinCode;
  }
  document.getElementById('entryOverlay').classList.add('show');
  document.getElementById('nameInput').focus();
}

document.getElementById('btnCreate').addEventListener('click', ()=>openEntry('create'));
document.getElementById('btnJoin').addEventListener('click', ()=>openEntry('join'));
document.getElementById('entryBack').addEventListener('click', ()=>{
  document.getElementById('entryOverlay').classList.remove('show');
});
document.getElementById('entryGo').addEventListener('click', submitEntry);
document.getElementById('nameInput').addEventListener('keydown', e=>{ if(e.key==='Enter') submitEntry(); });
document.getElementById('codeInput').addEventListener('keydown', e=>{ if(e.key==='Enter') submitEntry(); });

function submitEntry(){
  const name = document.getElementById('nameInput').value.trim() || 'Player';
  myName = name;
  localStorage.setItem('cb_name', name);
  document.getElementById('entryError').classList.add('hidden');
  if(entryMode === 'create'){
    socket.emit('createRoom', { name, lang, pid });
  } else {
    const code = document.getElementById('codeInput').value.trim().toUpperCase();
    if(!code) return;
    socket.emit('joinRoom', { code, name, pid });
  }
  document.getElementById('entryOverlay').classList.remove('show');
}

/* ============================================================
   Settings / language modal
   ============================================================ */
function openSettings(){
  const nameInput = document.getElementById('nameChangeInput');
  nameInput.value = (lastState && lastState.myName) || myName || '';
  document.getElementById('settingsOverlay').classList.add('show');
}
document.getElementById('gearBtn').addEventListener('click', openSettings);
document.getElementById('gearBtnLobby').addEventListener('click', openSettings);
document.getElementById('gearBtnGame').addEventListener('click', openSettings);
document.getElementById('closeSettingsBtn').addEventListener('click', ()=>{
  document.getElementById('settingsOverlay').classList.remove('show');
});
document.getElementById('langSelect').addEventListener('change', (e)=>{
  lang = e.target.value;
  localStorage.setItem('cb_lang', lang);
  applyTranslations();
  if(lastState){
    socket.emit('setLang', { lang });
  }
});

/* Change codename while already in a room (lobby or mid-game) */
function submitNameChange(){
  const val = document.getElementById('nameChangeInput').value.trim();
  if(!val || val === myName) return;
  myName = val;
  localStorage.setItem('cb_name', val);
  if(lastState) socket.emit('setName', { name: val });
}
document.getElementById('nameChangeInput').addEventListener('keydown', e=>{
  if(e.key==='Enter'){ submitNameChange(); e.target.blur(); }
});
document.getElementById('nameChangeInput').addEventListener('blur', submitNameChange);

/* Manual refresh buttons — a full reload is the most reliable way to
   recover a stuck connection; the pid-based rejoin flow below makes sure
   it lands the player right back in their seat instead of the menu. */
function wireRefreshButton(id){
  const btn = document.getElementById(id);
  if(btn) btn.addEventListener('click', ()=> location.reload());
}
wireRefreshButton('refreshBtnLobby');
wireRefreshButton('refreshBtnGame');

/* ============================================================
   Lobby rendering
   ============================================================ */
function renderLobby(state){
  showScreen('lobbyScreen');
  const link = location.origin + '/room/' + state.code;
  document.getElementById('shareLinkInput').value = link;

  const slotMap = {};
  state.players.forEach(p=>{ if(p.slot) slotMap[p.slot] = p; });

  document.querySelectorAll('.seat').forEach(seatEl=>{
    const slot = seatEl.getAttribute('data-slot');
    const nameEl = seatEl.querySelector('.seat-name');
    const p = slotMap[slot];
    // The seat is still reserved server-side for a disconnected player (so
    // they get their exact spot back if they return), but visually we treat
    // it as empty until they're actually connected again — that way
    // everyone can see at a glance who's really here right now.
    const present = !!p && p.connected !== false;
    seatEl.classList.toggle('filled', present);
    seatEl.classList.toggle('me', present && p.id === state.myId);
    if(present){
      nameEl.dataset.filled = '1';
      nameEl.innerHTML = '';
      nameEl.appendChild(document.createTextNode(p.name + (p.id===state.myId ? ` (${t('you')})` : '')));
    } else {
      nameEl.dataset.filled = '0';
      nameEl.textContent = t('empty');
    }
  });

  const filledCount = Object.keys(slotMap).length;
  const allFilled = ['red-spymaster','red-operative','blue-spymaster','blue-operative'].every(s=>slotMap[s]);
  document.getElementById('startGameBtn').disabled = !allFilled;
  document.getElementById('lobbyWaitingMsg').classList.toggle('hidden', allFilled);
}

document.querySelectorAll('.seat').forEach(seatEl=>{
  seatEl.addEventListener('click', ()=>{
    if(!lastState || lastState.phase!=='lobby') return;
    const slot = seatEl.getAttribute('data-slot');
    if(lastState.mySlot === slot){
      socket.emit('leaveSlot');
    } else if(!seatEl.classList.contains('filled')){
      socket.emit('takeSlot', { slot });
    }
  });
});

document.getElementById('startGameBtn').addEventListener('click', ()=>{
  socket.emit('startGame');
});

document.getElementById('copyLinkBtn').addEventListener('click', ()=>{
  const input = document.getElementById('shareLinkInput');
  input.select();
  navigator.clipboard && navigator.clipboard.writeText(input.value).catch(()=>{});
  showToast(t('copied'));
});

function showToast(msg){
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(()=> el.classList.add('hidden'), 1800);
}

/* ============================================================
   Game rendering
   ============================================================ */
function renderGame(state){
  showScreen('gameScreen');

  document.getElementById('redCount').textContent = state.redRemaining;
  document.getElementById('blueCount').textContent = state.blueRemaining;
  document.getElementById('redCard').classList.toggle('active', state.currentTeam==='red' && state.phase==='playing');
  document.getElementById('blueCard').classList.toggle('active', state.currentTeam==='blue' && state.phase==='playing');

  // ✨ نظام إظهار اللاعبين المسجلين وأدوارهم بجانب كل فريق داخل الجيم
  let redRoster = document.getElementById('redRosterInGame');
  if(!redRoster) {
    redRoster = document.createElement('div');
    redRoster.id = 'redRosterInGame';
    redRoster.style.cssText = "margin-top: 8px; font-size: 11px; text-align: center; opacity: 0.85; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 4px;";
    document.getElementById('redCard').appendChild(redRoster);
  }
  redRoster.innerHTML = '';

  let blueRoster = document.getElementById('blueRosterInGame');
  if(!blueRoster) {
    blueRoster = document.createElement('div');
    blueRoster.id = 'blueRosterInGame';
    blueRoster.style.cssText = "margin-top: 8px; font-size: 11px; text-align: center; opacity: 0.85; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 4px;";
    document.getElementById('blueCard').appendChild(blueRoster);
  }
  blueRoster.innerHTML = '';

  state.players.forEach(p => {
    if(!p.slot) return;
    if(p.connected === false) return; // hide players who've stepped away until they reconnect
    const isRed = p.slot.startsWith('red');
    const roleKey = p.slot.endsWith('spymaster') ? 'spymaster' : 'operative';
    const tag = document.createElement('div');
    tag.style.margin = '2px 0';
    tag.textContent = `${p.name} (${t(roleKey)})`;
    if(isRed) redRoster.appendChild(tag);
    else blueRoster.appendChild(tag);
  });

  document.getElementById('clueWordDisp').textContent = state.clue ? state.clue.word : '—';
  document.getElementById('clueNumDisp').textContent = state.clue
    ? (state.clue.number===0 ? t('unlimitedShort') : `${t('numberLabel')}: ${state.clue.number}`)
    : t('noClueYet');

  updateTurnTimer(state);

  const isSpymaster = state.mySlot === 'red-spymaster' || state.mySlot === 'blue-spymaster';
  const myTeam = state.mySlot ? state.mySlot.split('-')[0] : null;
  const isMyTeamTurn = myTeam === state.currentTeam;
  const guessingActive = state.clueSubmitted && (state.guessesLeft === -1 || state.guessesLeft > 0);

  // board
  const boardEl = document.getElementById('board');
  boardEl.innerHTML = '';
  state.board.forEach((cell, idx)=>{
    const div = document.createElement('div');
    div.className = 'cell';
    if(cell.revealed){
      div.classList.add('revealed', cell.color);
    } else if(cell.color){ // spymaster peek
      div.classList.add('peek-'+cell.color);
    }
    const canClick = state.phase==='playing' && !cell.revealed && isMyTeamTurn && state.mySlot === `${state.currentTeam}-operative` && guessingActive;
    if(!canClick) div.classList.add('locked');

    const wordSpan = document.createElement('span');
    wordSpan.className = 'word';
    // ✨ التحويل الديناميكي للغة الكلمات بالكامل فور تغيير اللغة
    wordSpan.textContent = lang === 'ar' ? cell.wordAr : cell.wordEn;
    div.appendChild(wordSpan);

    div.addEventListener('click', ()=>{
      if(canClick) socket.emit('guessCell', { index: idx });
    });
    boardEl.appendChild(div);
  });

  // log
  const logEl = document.getElementById('log');
  logEl.innerHTML = '';
  state.log.forEach(entry=>{
    const div = document.createElement('div');
    div.className = 'log-entry ' + (entry.team==='sys' ? 'sys' : entry.team);
    div.textContent = formatLogEntry(entry);
    logEl.appendChild(div);
  });
  logEl.scrollTop = logEl.scrollHeight;

  // controls
  const clueForm = document.getElementById('clueForm');
  const endTurnBtn = document.getElementById('endTurnBtn');
  const roleMsg = document.getElementById('myRoleMsg');

  const iAmCurrentSpymaster = state.mySlot === `${state.currentTeam}-spymaster`;
  const iAmCurrentOperative = state.mySlot === `${state.currentTeam}-operative`;

  clueForm.classList.toggle('hidden', !(state.phase==='playing' && iAmCurrentSpymaster && !state.clueSubmitted));
  endTurnBtn.classList.toggle('hidden', !(state.phase==='playing' && isMyTeamTurn && state.clueSubmitted));

  if(state.phase==='playing'){
    if(iAmCurrentSpymaster && !state.clueSubmitted) roleMsg.textContent = t('spymasterWaiting');
    else if(iAmCurrentOperative && !state.clueSubmitted) roleMsg.textContent = t('operativeWaiting');
    else if(!isMyTeamTurn) roleMsg.textContent = `${t(state.currentTeam)} ${t('waitingTurn')}`;
    else roleMsg.textContent = '';
  } else {
    roleMsg.textContent = '';
  }

  // end game
  if(state.phase === 'ended'){
    document.getElementById('endTitle').textContent = `${t(state.winner)} ${t('winsSuffix')}`;
    document.getElementById('endText').textContent = state.winReason === 'assassin' ? t('reasonAssassin') : `${t(state.winner)} ${t('reasonComplete')}`;
    document.getElementById('endOverlay').classList.add('show');
  } else {
    document.getElementById('endOverlay').classList.remove('show');
  }
}

function formatLogEntry(entry){
  const parts = entry.text.split(':');
  const action = parts[0];
  const rest = parts.slice(1).join(':');
  const teamLabel = entry.team === 'sys' ? '' : t(entry.team);
  switch(action){
    case 'clue': {
      const [word, n] = rest.split(/:(?=[^:]*$)/);
      return t('log_clue', { team: teamLabel, word, n: n==='0' ? t('unlimitedShort') : n });
    }
    case 'hit': return t('log_hit', { team: teamLabel, word: rest });
    case 'neutral': return t('log_neutral', { team: teamLabel, word: rest });
    case 'wrong_team': return t('log_wrong_team', { team: teamLabel, word: rest });
    case 'assassin': return t('log_assassin', { team: teamLabel, word: rest });
    case 'game_started': return t('log_game_started', { team: t(rest) });
    case 'turn_ended_voluntarily': return t('log_turn_ended_voluntarily');
    case 'guesses_exhausted': return t('log_guesses_exhausted');
    case 'turn_timeout': return t('log_turn_timeout', { team: teamLabel });
    default: return entry.text;
  }
}

/* ============================================================
   Turn timer — 90s per turn, ticked locally against the deadline
   the server sent so all screens stay in sync without spamming events.
   ============================================================ */
let timerTickHandle = null;
function updateTurnTimer(state){
  const wrap = document.getElementById('turnTimer');
  const fill = document.getElementById('turnTimerFill');
  const text = document.getElementById('turnTimerText');

  clearInterval(timerTickHandle);

  if(state.phase !== 'playing' || !state.turnDeadline){
    wrap.classList.add('hidden-timer');
    return;
  }
  wrap.classList.remove('hidden-timer');
  const totalMs = (state.turnSeconds || 90) * 1000;

  function tick(){
    const remainMs = Math.max(0, state.turnDeadline - Date.now());
    const secs = Math.ceil(remainMs / 1000);
    const mm = String(Math.floor(secs/60)).padStart(2,'0');
    const ss = String(secs%60).padStart(2,'0');
    text.textContent = `${mm}:${ss}`;
    fill.style.width = Math.max(0, (remainMs/totalMs) * 100) + '%';
    wrap.classList.toggle('low', secs <= 10);
    if(remainMs <= 0) clearInterval(timerTickHandle);
  }
  tick();
  timerTickHandle = setInterval(tick, 1000);
}

document.getElementById('submitClueBtn').addEventListener('click', submitClue);
document.getElementById('clueInput').addEventListener('keydown', e=>{ if(e.key==='Enter') submitClue(); });
function submitClue(){
  const word = document.getElementById('clueInput').value.trim();
  const number = parseInt(document.getElementById('clueNumSelect').value, 10);
  if(!word) return;
  socket.emit('submitClue', { word, number });
  document.getElementById('clueInput').value = '';
}

document.getElementById('endTurnBtn').addEventListener('click', ()=>{
  socket.emit('endTurn');
});

document.getElementById('playAgainBtn').addEventListener('click', ()=>{
  socket.emit('rematch');
  document.getElementById('endOverlay').classList.remove('show');
});
document.getElementById('backMenuBtn').addEventListener('click', ()=>{
  socket.emit('leaveRoom');
  localStorage.removeItem('cb_room');
  location.href = location.origin;
});

/* ============================================================
   Master render dispatcher
   ============================================================ */
function render(state){
  if(state.phase === 'lobby') renderLobby(state);
  else renderGame(state);
}

/* ============================================================
   Boot
   ============================================================ */
function boot(){
  applyTranslations();
  const m = location.pathname.match(/\/room\/([A-Za-z0-9]+)/);
  const savedRoom = localStorage.getItem('cb_room');
  runLoadingScreen(()=>{
    if(savedRoom){
      // Already seated somewhere — the socket 'connect' handler above has
      // (or will have) fired rejoinRoom already. Most of the time the
      // 'state' reply comes back way faster than this loading animation
      // finishes, in which case render(lastState) already switched us to
      // the correct lobby/game screen — so we must NOT stomp on it here.
      // Only fall back to the neutral menu screen if state hasn't arrived
      // yet; render()/errorMsg will take over once it does.
      if(lastState){
        render(lastState);
      } else {
        showScreen('menuScreen');
      }
    } else if(m){
      pendingJoinCode = m[1].toUpperCase();
      showScreen('menuScreen'); // rendered underneath the modal
      openEntry('join');
    } else {
      showScreen('menuScreen');
    }
  });
}
boot();

})();
