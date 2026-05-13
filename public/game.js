(function () {
  'use strict';

  const K = window.Klondike;

  // ─── URL params & identity ────────────────────────────────────────────────

  const params = new URLSearchParams(location.search);
  const ROOM_ID = (params.get('room') || '').toUpperCase();
  let MY_NAME  = (params.get('name') || localStorage.getItem('solitaire.name') || 'Player').slice(0, 20);

  if (!ROOM_ID) {
    location.replace('/');
    return;
  }
  localStorage.setItem('solitaire.name', MY_NAME);

  document.getElementById('roomCode').textContent = ROOM_ID;
  document.getElementById('youName').textContent = MY_NAME;

  // ─── DOM refs ─────────────────────────────────────────────────────────────

  const els = {
    stock:       document.getElementById('stock'),
    waste:       document.getElementById('waste'),
    foundations: Array.from(document.querySelectorAll('.foundations .foundation')),
    columns:     Array.from(document.querySelectorAll('.tableau .col')),
    timer:       document.getElementById('timer'),
    youCount:    document.getElementById('youCount'),
    youBar:      document.getElementById('youBar'),
    oppName:     document.getElementById('oppName'),
    oppCount:    document.getElementById('oppCount'),
    oppBar:      document.getElementById('oppBar'),
    undoBtn:     document.getElementById('undoBtn'),
    hintBtn:     document.getElementById('hintBtn'),
    copyLink:    document.getElementById('copyLink'),
    overlay:     document.getElementById('overlay'),
    overlayTitle:document.getElementById('overlayTitle'),
    overlayBody: document.getElementById('overlayBody'),
    shareCode:   document.getElementById('shareCode'),
    shareCopy:   document.getElementById('shareCopy'),
    overlayClose:document.getElementById('overlayClose'),
    overlayRematch:document.getElementById('overlayRematch'),
  };

  // ─── State ────────────────────────────────────────────────────────────────

  let state = null;          // current Klondike state
  let history = [];          // snapshots for undo
  let moveCount = 0;
  let selection = null;      // { from: {kind, col?}, count, anchor: {col?, idx}|null }
  let raceStartedAt = null;  // ms; assigned by server when both players are in
  let finished = false;
  let opponent = null;       // { name, foundationCount, finishedAt? }

  function snapshot() {
    return {
      state: K.cloneState(state),
      moveCount,
    };
  }
  function pushHistory() {
    history.push(snapshot());
    if (history.length > 200) history.shift();
  }

  // ─── Foundation / tableau helpers ─────────────────────────────────────────

  function topOf(pile) { return pile.length === 0 ? null : pile[pile.length - 1]; }

  function canPlaceOnTableau(moving, destTop) {
    if (destTop === null) return K.rankOf(moving) === 12;   // Kings on empty col
    return (K.isRed(moving) !== K.isRed(destTop)) && K.rankOf(destTop) === K.rankOf(moving) + 1;
  }
  function canPlaceOnFoundation(card, suitIdx) {
    if (K.suitOf(card) !== suitIdx) return false;
    return K.rankOf(card) === state.foundations[suitIdx] + 1;
  }

  function autoFlipFaceDown() {
    // After any tableau move, if a pile has cards but zero face-up, flip the top.
    for (let i = 0; i < 7; i++) {
      if (state.tableau[i].length > 0 && state.faceUp[i] === 0) state.faceUp[i] = 1;
    }
  }

  function foundationTotal() {
    let n = 0;
    for (let i = 0; i < 4; i++) n += state.foundations[i] + 1;
    return n;
  }

  // ─── Move execution ───────────────────────────────────────────────────────

  function tryMoveSelectionTo(target) {
    if (!selection) return false;
    const moving = collectMovingCards();
    if (moving.length === 0) return false;
    const bottom = moving[0]; // first card of the moving sub-stack
    if (target.kind === 'foundation') {
      if (moving.length !== 1) return false;
      if (!canPlaceOnFoundation(bottom, target.suit)) return false;
      applyMoveToFoundation(target.suit);
      return true;
    } else if (target.kind === 'tableau') {
      const dest = state.tableau[target.col];
      const dt = topOf(dest);
      if (!canPlaceOnTableau(bottom, dt)) return false;
      applyMoveToTableau(target.col);
      return true;
    }
    return false;
  }

  function collectMovingCards() {
    if (!selection) return [];
    if (selection.from.kind === 'tableau') {
      const pile = state.tableau[selection.from.col];
      return pile.slice(pile.length - selection.count);
    }
    if (selection.from.kind === 'waste') {
      const w = topOf(state.waste);
      return w === null ? [] : [w];
    }
    if (selection.from.kind === 'foundation') {
      const r = state.foundations[selection.from.suit];
      if (r < 0) return [];
      return [selection.from.suit * 13 + r];
    }
    return [];
  }

  function applyMoveToFoundation(suit) {
    pushHistory();
    // remove the bottom (and only) moving card from its source
    if (selection.from.kind === 'tableau') {
      state.tableau[selection.from.col].pop();
      state.faceUp[selection.from.col] = Math.max(0, state.faceUp[selection.from.col] - 1);
    } else if (selection.from.kind === 'waste') {
      state.waste.pop();
    } else if (selection.from.kind === 'foundation') {
      // Moving from one foundation to another is never legal — guarded above —
      // but in case: decrement source foundation.
      state.foundations[selection.from.suit]--;
    }
    state.foundations[suit]++;
    autoFlipFaceDown();
    afterMove();
  }

  function applyMoveToTableau(col) {
    pushHistory();
    const moving = collectMovingCards();
    if (selection.from.kind === 'tableau') {
      state.tableau[selection.from.col].splice(state.tableau[selection.from.col].length - moving.length, moving.length);
      state.faceUp[selection.from.col] = Math.max(0, state.faceUp[selection.from.col] - moving.length);
    } else if (selection.from.kind === 'waste') {
      state.waste.pop();
    } else if (selection.from.kind === 'foundation') {
      state.foundations[selection.from.suit]--;
    }
    state.tableau[col].push(...moving);
    state.faceUp[col] += moving.length;
    autoFlipFaceDown();
    afterMove();
  }

  function drawFromStock() {
    if (state.stock.length === 0) {
      if (state.waste.length === 0) return false;
      pushHistory();
      // Recycle: waste -> stock, preserving cycle order.
      while (state.waste.length > 0) state.stock.push(state.waste.pop());
      afterMove();
      return true;
    }
    pushHistory();
    state.waste.push(state.stock.pop());
    afterMove();
    return true;
  }

  function tryAutoFoundation(source) {
    // source is { kind: 'tableau', col } or { kind: 'waste' }
    let card;
    if (source.kind === 'tableau') {
      const pile = state.tableau[source.col];
      if (pile.length === 0 || state.faceUp[source.col] === 0) return false;
      card = topOf(pile);
    } else if (source.kind === 'waste') {
      card = topOf(state.waste);
      if (card === null) return false;
    } else return false;
    const suit = K.suitOf(card);
    if (!canPlaceOnFoundation(card, suit)) return false;
    // Temporarily select that single card and send it.
    selection = { from: source, count: 1 };
    applyMoveToFoundation(suit);
    return true;
  }

  function afterMove() {
    moveCount++;
    selection = null;
    render();
    pushProgress();
    if (foundationTotal() === 52 && !finished) {
      finished = true;
      socket.emit('finish', {
        moves: moveCount,
        elapsedMs: Date.now() - (raceStartedAt || Date.now()),
      });
      showWinOverlay();
    }
  }

  function undo() {
    if (history.length === 0) return;
    const prev = history.pop();
    state = prev.state;
    moveCount = prev.moveCount;
    selection = null;
    render();
    pushProgress();
  }

  // ─── Hint: find a useful move and highlight it ────────────────────────────

  function findHint() {
    // Priority:
    //   1) any tableau top → foundation
    //   2) any waste top  → foundation
    //   3) any face-down-revealing tableau→tableau move
    //   4) any waste → tableau
    //   5) any tableau → tableau that frees a slot or improves
    for (let i = 0; i < 7; i++) {
      const p = state.tableau[i];
      if (p.length === 0 || state.faceUp[i] === 0) continue;
      const t = topOf(p);
      const s = K.suitOf(t);
      if (canPlaceOnFoundation(t, s)) return { kind: 'tf', col: i, suit: s };
    }
    if (state.waste.length > 0) {
      const w = topOf(state.waste);
      const s = K.suitOf(w);
      if (canPlaceOnFoundation(w, s)) return { kind: 'wf', suit: s };
    }
    // Reveal-a-face-down moves
    for (let i = 0; i < 7; i++) {
      const p = state.tableau[i];
      const fu = state.faceUp[i];
      if (fu === 0 || p.length === fu) continue; // need a face-down underneath
      const bottomOfRun = p[p.length - fu];
      for (let j = 0; j < 7; j++) {
        if (j === i) continue;
        const dt = topOf(state.tableau[j]);
        if (canPlaceOnTableau(bottomOfRun, dt)) return { kind: 'tt', from: i, to: j, count: fu };
      }
    }
    // Waste → tableau
    if (state.waste.length > 0) {
      const w = topOf(state.waste);
      for (let j = 0; j < 7; j++) {
        const dt = topOf(state.tableau[j]);
        if (canPlaceOnTableau(w, dt)) return { kind: 'wt', to: j };
      }
    }
    return null;
  }

  function applyHintHighlight() {
    document.querySelectorAll('.card.hint').forEach(el => el.classList.remove('hint'));
    const h = findHint();
    if (!h) {
      toast('No obvious move. Try drawing from the stock.');
      return;
    }
    if (h.kind === 'tf') {
      const col = els.columns[h.col];
      const top = col.querySelector('.card:last-child');
      if (top) top.classList.add('hint');
      els.foundations[h.suit].classList.add('hint-slot');
      flashSlot(els.foundations[h.suit]);
    } else if (h.kind === 'wf') {
      const top = els.waste.querySelector('.card:last-child');
      if (top) top.classList.add('hint');
      flashSlot(els.foundations[h.suit]);
    } else if (h.kind === 'tt') {
      const col = els.columns[h.from];
      const cards = col.querySelectorAll('.card');
      // last h.count cards are the moving run
      for (let i = cards.length - h.count; i < cards.length; i++) cards[i].classList.add('hint');
      flashSlot(els.columns[h.to]);
    } else if (h.kind === 'wt') {
      const top = els.waste.querySelector('.card:last-child');
      if (top) top.classList.add('hint');
      flashSlot(els.columns[h.to]);
    }
    setTimeout(() => document.querySelectorAll('.card.hint').forEach(el => el.classList.remove('hint')), 1600);
  }

  function flashSlot(el) {
    el.classList.add('drop-ok');
    setTimeout(() => el.classList.remove('drop-ok'), 1600);
  }

  // ─── Rendering ────────────────────────────────────────────────────────────

  function makeCardEl(card, opts) {
    const el = document.createElement('div');
    el.className = 'card' + (K.isRed(card) ? ' red' : '');
    el.dataset.card = card;
    if (opts && opts.faceDown) {
      el.classList.add('facedown');
      el.textContent = '';
      return el;
    }
    const rank = K.RANKS[K.rankOf(card)];
    const glyph = K.SUIT_GLYPHS[K.suitOf(card)];
    el.innerHTML =
      `<div class="corner"><span class="r">${rank}</span><span class="s">${glyph}</span></div>` +
      `<div class="center">${glyph}</div>` +
      `<div class="corner br"><span class="r">${rank}</span><span class="s">${glyph}</span></div>`;
    return el;
  }

  function clearSlot(el) {
    // Keep .suit-hint children for foundations, remove .card children only.
    el.querySelectorAll('.card').forEach(n => n.remove());
  }

  function render() {
    // Stock
    clearSlot(els.stock);
    if (state.stock.length > 0) {
      const back = makeCardEl(0, { faceDown: true });
      els.stock.appendChild(back);
    }
    // Waste
    clearSlot(els.waste);
    if (state.waste.length > 0) {
      const top = topOf(state.waste);
      const el = makeCardEl(top);
      el.dataset.source = 'waste';
      els.waste.appendChild(el);
    }
    // Foundations
    for (let s = 0; s < 4; s++) {
      const slot = els.foundations[s];
      clearSlot(slot);
      const r = state.foundations[s];
      if (r >= 0) {
        const card = s * 13 + r;
        const el = makeCardEl(card);
        el.dataset.source = 'foundation';
        el.dataset.suit = s;
        slot.appendChild(el);
      }
    }
    // Tableau columns
    const cardH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--card-h'));
    const downStagger = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tableau-stagger-down'));
    const upStagger   = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tableau-stagger-up'));

    for (let i = 0; i < 7; i++) {
      const colEl = els.columns[i];
      clearSlot(colEl);
      const pile = state.tableau[i];
      const fu = state.faceUp[i];
      let y = 0;
      for (let k = 0; k < pile.length; k++) {
        const card = pile[k];
        const isFaceUp = (k >= pile.length - fu);
        const el = makeCardEl(card, { faceDown: !isFaceUp });
        el.style.top = y + 'px';
        el.dataset.source = 'tableau';
        el.dataset.col = i;
        el.dataset.idx = k;
        colEl.appendChild(el);
        y += isFaceUp ? upStagger : downStagger;
      }
      // grow the column so it can house all the cards
      const minH = (pile.length === 0 ? cardH : (y - (pile.length > 0 ? (state.faceUp[i] > 0 ? upStagger : downStagger) : 0) + cardH));
      colEl.style.minHeight = minH + 'px';
    }
    // Re-highlight selection
    if (selection) reapplySelectionHighlight();
    // Progress UI
    const fc = foundationTotal();
    els.youCount.textContent = fc;
    els.youBar.style.width = (fc / 52 * 100) + '%';
  }

  function reapplySelectionHighlight() {
    if (!selection) return;
    if (selection.from.kind === 'tableau') {
      const colEl = els.columns[selection.from.col];
      const cards = colEl.querySelectorAll('.card');
      for (let i = cards.length - selection.count; i < cards.length; i++) cards[i].classList.add('selected');
    } else if (selection.from.kind === 'waste') {
      const c = els.waste.querySelector('.card');
      if (c) c.classList.add('selected');
    } else if (selection.from.kind === 'foundation') {
      const slot = els.foundations[selection.from.suit];
      const c = slot.querySelector('.card');
      if (c) c.classList.add('selected');
    }
  }

  function clearSelectionHighlight() {
    document.querySelectorAll('.card.selected').forEach(el => el.classList.remove('selected'));
  }

  // ─── Interaction ──────────────────────────────────────────────────────────

  function onCardClick(ev, target) {
    if (finished) return;
    // figure out the card / source
    const source = target.dataset.source;
    if (source === 'tableau') {
      const col = +target.dataset.col;
      const idx = +target.dataset.idx;
      const pile = state.tableau[col];
      const faceDownCount = pile.length - state.faceUp[col];
      if (idx < faceDownCount) return; // face-down cards aren't selectable

      // If we have a selection, try to move it onto this column.
      if (selection && !(selection.from.kind === 'tableau' && selection.from.col === col && idx === pile.length - selection.count)) {
        if (tryMoveSelectionTo({ kind: 'tableau', col })) return;
        // otherwise fall through to re-select
      }
      const count = pile.length - idx;
      setSelection({ from: { kind: 'tableau', col }, count });
    } else if (source === 'waste') {
      if (selection && selection.from.kind === 'waste') {
        clearSelection();
        return;
      }
      setSelection({ from: { kind: 'waste' }, count: 1 });
    } else if (source === 'foundation') {
      const suit = +target.dataset.suit;
      if (selection && !(selection.from.kind === 'foundation' && selection.from.suit === suit)) {
        if (tryMoveSelectionTo({ kind: 'foundation', suit })) return;
      }
      setSelection({ from: { kind: 'foundation', suit }, count: 1 });
    }
  }

  function onCardDblClick(ev, target) {
    if (finished) return;
    const source = target.dataset.source;
    if (source === 'tableau') {
      const col = +target.dataset.col;
      const idx = +target.dataset.idx;
      const pile = state.tableau[col];
      // only meaningful when double-clicking a top face-up card
      if (idx === pile.length - 1 && state.faceUp[col] > 0) {
        if (tryAutoFoundation({ kind: 'tableau', col })) return;
      }
    } else if (source === 'waste') {
      tryAutoFoundation({ kind: 'waste' });
    }
  }

  function setSelection(s) {
    clearSelectionHighlight();
    selection = s;
    reapplySelectionHighlight();
  }
  function clearSelection() {
    selection = null;
    clearSelectionHighlight();
  }

  function onSlotClick(ev, slot) {
    if (finished) return;
    const pile = slot.dataset.pile;
    if (pile === 'stock') {
      drawFromStock();
      clearSelection();
      return;
    }
    if (pile === 'waste') {
      // empty waste: nothing to do
      return;
    }
    if (pile === 'foundation' && selection) {
      const suit = +slot.dataset.suit;
      tryMoveSelectionTo({ kind: 'foundation', suit });
      return;
    }
    if (pile === 'tableau' && selection) {
      const col = +slot.dataset.col;
      // if the column is empty, target it; if not, the click bubbled from a card and was handled there
      if (state.tableau[col].length === 0) tryMoveSelectionTo({ kind: 'tableau', col });
      return;
    }
  }

  // Event delegation
  document.getElementById('board').addEventListener('click', (ev) => {
    const card = ev.target.closest('.card');
    if (card) return onCardClick(ev, card);
    const slot = ev.target.closest('.slot');
    if (slot) return onSlotClick(ev, slot);
  });
  document.getElementById('board').addEventListener('dblclick', (ev) => {
    const card = ev.target.closest('.card');
    if (card) return onCardDblClick(ev, card);
  });

  els.undoBtn.addEventListener('click', undo);
  els.hintBtn.addEventListener('click', applyHintHighlight);

  // Keyboard shortcuts
  window.addEventListener('keydown', (ev) => {
    if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA') return;
    if (ev.key === 'Escape') { clearSelection(); return; }
    if (ev.key === 'z' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); undo(); return; }
    if (ev.key === ' ') { ev.preventDefault(); drawFromStock(); return; }
    if (ev.key === 'h' || ev.key === 'H') { applyHintHighlight(); return; }
  });

  // ─── Share / overlay ──────────────────────────────────────────────────────

  function shareUrl() {
    const url = new URL('/', location.href);
    url.searchParams.set('room', ROOM_ID);
    return url.toString();
  }

  els.copyLink.addEventListener('click', () => doCopy(shareUrl()));
  els.shareCopy.addEventListener('click', () => doCopy(shareUrl()));
  function doCopy(text) {
    navigator.clipboard?.writeText(text).then(
      () => toast('Link copied — send it to your friend.'),
      () => toast('Could not copy. URL: ' + text),
    );
  }

  function showOverlay({ title, body, showClose, showRematch }) {
    els.overlayTitle.textContent = title;
    els.overlayBody.textContent = body || '';
    els.shareCode.textContent = shareUrl();
    els.overlayClose.classList.toggle('hidden', !showClose);
    els.overlayRematch.classList.toggle('hidden', !showRematch);
    els.overlay.classList.remove('hidden');
  }
  function hideOverlay() { els.overlay.classList.add('hidden'); }
  els.overlayClose.addEventListener('click', hideOverlay);

  // ─── Toast ────────────────────────────────────────────────────────────────

  let toastTimer = null;
  function toast(msg) {
    let t = document.querySelector('.toast');
    if (!t) {
      t = document.createElement('div');
      t.className = 'toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // ─── Timer ────────────────────────────────────────────────────────────────

  function updateTimer() {
    if (!raceStartedAt) {
      els.timer.textContent = '--:--';
      return;
    }
    const t = Date.now() - raceStartedAt;
    const s = Math.floor(t / 1000);
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    els.timer.textContent = `${mm}:${ss}`;
  }
  setInterval(updateTimer, 250);

  // ─── Network ──────────────────────────────────────────────────────────────

  const socket = io();

  socket.on('connect', () => {
    socket.emit('room:join', { roomId: ROOM_ID, name: MY_NAME }, (resp) => {
      if (!resp || !resp.ok) {
        showOverlay({
          title: 'Could not join room',
          body: (resp && resp.error) || 'The room may not exist anymore. Create a new one from the home page.',
          showClose: false,
          showRematch: true,
        });
        return;
      }
      const { room } = resp;
      onRoomUpdate(room);
      startGameWithSeed(room.seed);
      socket.emit('room:ready');
    });
  });

  socket.on('room:update', onRoomUpdate);
  socket.on('room:start', ({ startedAt }) => {
    raceStartedAt = startedAt;
    hideOverlay();
    toast('Both players in — go!');
  });
  socket.on('room:winner', (w) => {
    showResultOverlay(w);
  });

  function onRoomUpdate(room) {
    if (!room) return;
    if (room.startedAt && !raceStartedAt) raceStartedAt = room.startedAt;
    // identify opponent (anyone other than self by socket id)
    const me = room.players.find(p => p.id === socket.id);
    const opp = room.players.find(p => p.id !== socket.id);
    if (me) {
      els.youCount.textContent = Math.max(+els.youCount.textContent || 0, me.foundationCount);
      els.youBar.style.width = (foundationTotal() / 52 * 100) + '%';
    }
    if (opp) {
      opponent = opp;
      els.oppName.textContent = opp.name + (opp.finishedAt ? '  (done!)' : '');
      els.oppCount.textContent = opp.foundationCount;
      els.oppBar.style.width = (opp.foundationCount / 52 * 100) + '%';
    } else {
      els.oppName.textContent = 'Waiting for opponent…';
      els.oppCount.textContent = 0;
      els.oppBar.style.width = '0%';
      if (!raceStartedAt && !finished) {
        showOverlay({
          title: 'Waiting for your opponent…',
          body: 'Share the room code or link below. The race starts the moment they join.',
          showClose: false,
          showRematch: false,
        });
      }
    }
  }

  function pushProgress() {
    socket.emit('progress', { foundationCount: foundationTotal(), moves: moveCount });
  }

  function startGameWithSeed(seed) {
    state = K.dealFromSeed(seed);
    history = [];
    moveCount = 0;
    selection = null;
    finished = false;
    render();
  }

  function showWinOverlay() {
    showOverlay({
      title: 'You cleared the board! 🎉',
      body: opponent && opponent.finishedAt
        ? 'Waiting for the server to confirm the winner…'
        : 'You finished first — congratulations! Waiting for the server to confirm the winner.',
      showClose: true,
      showRematch: true,
    });
  }

  function showResultOverlay(w) {
    const wonByMe = w.socketId === socket.id;
    const m = Math.floor(w.elapsedMs / 60000);
    const s = Math.floor((w.elapsedMs % 60000) / 1000);
    const time = `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
    showOverlay({
      title: wonByMe ? 'You won! 🏆' : `${w.name} won the race`,
      body: `Finished in ${time} with ${w.moves} moves.`,
      showClose: true,
      showRematch: true,
    });
  }
})();
