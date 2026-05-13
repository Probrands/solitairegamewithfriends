/*
 * Thoughtful Klondike solver (draw 1, unlimited redeals).
 *
 * "Thoughtful" means the solver knows every card, including face-down ones,
 * just like a player who peeked at the deal. A thoughtful-solvable deal is the
 * standard definition used by Microsoft / academic research for "winnable",
 * because once a deal is thoughtful-solvable a careful human player has a
 * winning strategy available.
 *
 * Search strategy:
 *   - DFS with a transposition table (Set of canonical state hashes).
 *   - Hard auto-moves: any card the foundations are "ready" for is sent up
 *     immediately when it is safe (no card of opposite color can still need it).
 *   - Move ordering: revealing face-down cards first, then to-foundation,
 *     then tableau↔tableau, then waste→tableau, then stock draws.
 *   - Iteration budget so an unsolvable / very hard deal terminates cleanly.
 */

const K = require('../public/klondike.js');

const RED = c => K.isRed(c);
const RANK = c => K.rankOf(c);
const SUIT = c => K.suitOf(c);

function canPlaceOnTableau(moving, dest) {
  // moving onto dest top: alternating colors, dest rank = moving rank + 1.
  return RED(moving) !== RED(dest) && RANK(dest) === RANK(moving) + 1;
}

function canPlaceOnFoundation(card, foundations) {
  return RANK(card) === foundations[SUIT(card)] + 1;
}

/**
 * "Safe" to auto-send to foundation: only when no card on the tableau or in
 * stock/waste could still need it as a build target. Concretely: a card of
 * rank r can be auto-sent iff every card of rank r-1 in the OPPOSITE color
 * is already on the foundation (or impossible to need). The simple rule used
 * by most solvers: rank<=1 always safe; otherwise both opposite-color
 * foundations have reached rank-1.
 */
function isSafeAutoMove(card, foundations) {
  const r = RANK(card);
  if (r <= 1) return true; // Ace and 2 always safe
  const s = SUIT(card);
  // opposite-color suits
  const opp = (s === 0 || s === 3) ? [1, 2] : [0, 3];
  return foundations[opp[0]] >= r - 1 && foundations[opp[1]] >= r - 1;
}

function applyAutoMoves(state) {
  // Repeatedly send any safely-auto-able card from the tops of tableau or waste
  // to its foundation. This is sound: every such move is part of every optimal
  // solution from this state.
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < 7; i++) {
      const pile = state.tableau[i];
      if (pile.length === 0) continue;
      const top = pile[pile.length - 1];
      if (canPlaceOnFoundation(top, state.foundations) && isSafeAutoMove(top, state.foundations)) {
        state.foundations[SUIT(top)] = RANK(top);
        pile.pop();
        if (state.faceUp[i] > 0) state.faceUp[i]--;
        // If we revealed a face-down card, mark it face-up.
        if (pile.length > 0 && state.faceUp[i] === 0) state.faceUp[i] = 1;
        changed = true;
      }
    }
    if (state.waste.length > 0) {
      const top = state.waste[state.waste.length - 1];
      if (canPlaceOnFoundation(top, state.foundations) && isSafeAutoMove(top, state.foundations)) {
        state.foundations[SUIT(top)] = RANK(top);
        state.waste.pop();
        changed = true;
      }
    }
  }
}

/**
 * Canonical hash of a state. Tableau piles that are entirely face-down are
 * order-relevant (their order matters for what gets revealed next); we hash
 * everything. We canonicalise by sorting columns whose entire contents are
 * face-up by their bottom card so that symmetric reorderings collapse.
 */
function hashState(state) {
  // Tag each pile with [faceDownCards..., '|', faceUpCards...]
  const tagged = state.tableau.map((pile, i) => {
    const fu = state.faceUp[i];
    const fd = pile.length - fu;
    const down = pile.slice(0, fd);
    const up = pile.slice(fd);
    return down.join(',') + '|' + up.join(',');
  });
  // Canonical: sort piles by their string repr (Klondike piles are interchangeable positions).
  tagged.sort();
  return tagged.join(';') +
    '#S:' + state.stock.join(',') +
    '#W:' + state.waste.join(',') +
    '#F:' + state.foundations.join(',');
}

/**
 * Generate the meaningful child states for the current state.
 * The state is assumed to already have safe auto-moves applied.
 */
function generateMoves(state) {
  const moves = [];

  // 1. Tableau → tableau moves (move a face-up run from pile i to pile j).
  for (let i = 0; i < 7; i++) {
    const fu = state.faceUp[i];
    if (fu === 0) continue;
    const pile = state.tableau[i];
    // Take the entire face-up run starting at depth k from top, where k = 0..fu-1.
    // (Sub-runs are valid because a face-up run is by construction descending alt-color.)
    for (let k = 0; k < fu; k++) {
      const startIdx = pile.length - fu + k; // index of the run-bottom card to move
      const moving = pile[startIdx];
      const movingCount = pile.length - startIdx;
      const wholeRun = (k === 0);
      const revealsFaceDown = wholeRun && (pile.length - fu) > 0;
      // Moving the whole pile to an empty column when there's nothing underneath
      // is pointless unless it changes foundation reachability — skip it as a pure waste.
      for (let j = 0; j < 7; j++) {
        if (j === i) continue;
        const destPile = state.tableau[j];
        if (destPile.length === 0) {
          // empty column: only Kings allowed; and only worth it if it reveals a face-down,
          // or the moved card is a waste-top King (handled separately), or moving from a
          // pile where this run was sitting on a face-up card (rearrangement). To prune
          // hard, only allow King moves to empty columns when they reveal a face-down card
          // or when the source pile becomes empty (which can be productive in some plays).
          if (RANK(moving) !== 12) continue;
          if (!revealsFaceDown && pile.length - movingCount === 0) {
            // moving the whole stack to a different empty column = nothing changes
            continue;
          }
          if (!revealsFaceDown && pile.length - movingCount !== 0) {
            // moving partial run starting with K to empty when underneath is still face-up
            // can sometimes be useful but usually wasteful. Skip — many solver libs skip too.
            continue;
          }
          moves.push({ kind: 'tt', from: i, to: j, count: movingCount, priority: revealsFaceDown ? 0 : 4 });
        } else {
          const destTop = destPile[destPile.length - 1];
          if (canPlaceOnTableau(moving, destTop)) {
            // Avoid pointless moves: moving a face-up run between two piles where the
            // source still has the same parent face-up underneath is fine; the dedup
            // hash will collapse equivalent positions.
            moves.push({
              kind: 'tt', from: i, to: j, count: movingCount,
              priority: revealsFaceDown ? 0 : (wholeRun ? 2 : 3),
            });
          }
        }
      }
    }
  }

  // 2. Tableau → foundation (non-safe; safe ones were auto-played already).
  for (let i = 0; i < 7; i++) {
    const pile = state.tableau[i];
    if (pile.length === 0) continue;
    const top = pile[pile.length - 1];
    if (canPlaceOnFoundation(top, state.foundations)) {
      moves.push({ kind: 'tf', from: i, priority: 1 });
    }
  }

  // 3. Waste → foundation.
  if (state.waste.length > 0) {
    const w = state.waste[state.waste.length - 1];
    if (canPlaceOnFoundation(w, state.foundations)) {
      moves.push({ kind: 'wf', priority: 1 });
    }
  }

  // 4. Waste → tableau.
  if (state.waste.length > 0) {
    const w = state.waste[state.waste.length - 1];
    for (let j = 0; j < 7; j++) {
      const dest = state.tableau[j];
      if (dest.length === 0) {
        if (RANK(w) === 12) moves.push({ kind: 'wt', to: j, priority: 2 });
      } else {
        const dt = dest[dest.length - 1];
        if (canPlaceOnTableau(w, dt)) moves.push({ kind: 'wt', to: j, priority: 2 });
      }
    }
  }

  // 5. Foundation → tableau. Rarely useful but sometimes essential (e.g.
  // bringing a 2 back to free a King-sequence stuck in stock).
  for (let s = 0; s < 4; s++) {
    const r = state.foundations[s];
    if (r < 1) continue; // empty or just-Ace — never useful to retrieve
    const card = s * 13 + r;
    for (let j = 0; j < 7; j++) {
      const dest = state.tableau[j];
      if (dest.length === 0) {
        if (RANK(card) === 12) moves.push({ kind: 'ft', suit: s, to: j, priority: 5 });
      } else {
        const dt = dest[dest.length - 1];
        if (canPlaceOnTableau(card, dt)) moves.push({ kind: 'ft', suit: s, to: j, priority: 5 });
      }
    }
  }

  // 6. Stock cycle: draw 1 (or recycle).
  if (state.stock.length > 0) {
    moves.push({ kind: 'draw', priority: 6 });
  } else if (state.waste.length > 0) {
    moves.push({ kind: 'recycle', priority: 7 });
  }

  moves.sort((a, b) => a.priority - b.priority);
  return moves;
}

function applyMove(state, mv) {
  const ns = K.cloneState(state);
  switch (mv.kind) {
    case 'tt': {
      const src = ns.tableau[mv.from];
      const moved = src.splice(src.length - mv.count, mv.count);
      ns.tableau[mv.to].push(...moved);
      ns.faceUp[mv.from] -= mv.count;
      if (ns.faceUp[mv.from] < 0) ns.faceUp[mv.from] = 0;
      if (ns.tableau[mv.from].length > 0 && ns.faceUp[mv.from] === 0) ns.faceUp[mv.from] = 1;
      ns.faceUp[mv.to] += mv.count;
      break;
    }
    case 'tf': {
      const src = ns.tableau[mv.from];
      const c = src.pop();
      ns.foundations[SUIT(c)] = RANK(c);
      ns.faceUp[mv.from]--;
      if (ns.faceUp[mv.from] < 0) ns.faceUp[mv.from] = 0;
      if (ns.tableau[mv.from].length > 0 && ns.faceUp[mv.from] === 0) ns.faceUp[mv.from] = 1;
      break;
    }
    case 'wf': {
      const c = ns.waste.pop();
      ns.foundations[SUIT(c)] = RANK(c);
      break;
    }
    case 'wt': {
      const c = ns.waste.pop();
      ns.tableau[mv.to].push(c);
      ns.faceUp[mv.to]++;
      break;
    }
    case 'ft': {
      const r = ns.foundations[mv.suit];
      const c = mv.suit * 13 + r;
      ns.foundations[mv.suit] = r - 1;
      ns.tableau[mv.to].push(c);
      ns.faceUp[mv.to]++;
      break;
    }
    case 'draw': {
      const c = ns.stock.pop();
      ns.waste.push(c);
      break;
    }
    case 'recycle': {
      // Pour waste back into stock, preserving order so the cycle keeps spinning.
      while (ns.waste.length > 0) ns.stock.push(ns.waste.pop());
      // After this the top of stock is what was the bottom of waste — that's the
      // standard draw-1 recycle behaviour.
      // Actually: in real Klondike, recycling preserves the cycle order. waste was
      // pushed in draw order so waste[end] is the most recently drawn card. To
      // recycle, we flip the whole pile and put it back as stock. Implementation:
      // stock receives waste reversed (waste[0] should be next drawn).
      // We just did pop() repeatedly which reverses. The next pop() from stock now
      // yields what was the first card ever drawn. Good — that matches the
      // standard cycle.
      break;
    }
  }
  applyAutoMoves(ns);
  return ns;
}

/**
 * Solve a state. Returns true if a path to the won state exists.
 *
 * iterCap: maximum number of states expanded before we give up.
 */
function solve(initial, iterCap = 200000) {
  const start = K.cloneState(initial);
  applyAutoMoves(start);
  if (K.isWon(start)) return true;

  const visited = new Set();
  visited.add(hashState(start));

  // Explicit DFS stack to avoid recursion depth issues.
  const stack = [{ state: start, moves: null, idx: 0 }];
  let iters = 0;

  while (stack.length > 0) {
    if (++iters > iterCap) return false;
    const frame = stack[stack.length - 1];
    if (frame.moves === null) frame.moves = generateMoves(frame.state);
    if (frame.idx >= frame.moves.length) {
      stack.pop();
      continue;
    }
    const mv = frame.moves[frame.idx++];
    const next = applyMove(frame.state, mv);
    if (K.isWon(next)) return true;
    const h = hashState(next);
    if (visited.has(h)) continue;
    visited.add(h);
    // Cap visited set growth to keep memory bounded on hopeless deals.
    if (visited.size > 600000) return false;
    stack.push({ state: next, moves: null, idx: 0 });
  }
  return false;
}

function isWinnableSeed(seed, iterCap = 200000) {
  const state = K.dealFromSeed(seed);
  return solve(state, iterCap);
}

module.exports = { solve, isWinnableSeed, applyAutoMoves, hashState, generateMoves, applyMove };
