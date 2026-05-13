/*
 * Shared Klondike utilities (works in both Node and browser).
 *
 * Cards are encoded as integers 0..51:
 *   suit = Math.floor(c / 13)   0=Clubs, 1=Diamonds, 2=Hearts, 3=Spades
 *   rank = c % 13               0=Ace, 1=Two, ..., 12=King
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.Klondike = api;
  }
}(typeof self !== 'undefined' ? self : this, function () {

  const SUITS = ['C', 'D', 'H', 'S'];
  const SUIT_GLYPHS = ['♣', '♦', '♥', '♠'];
  const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

  function rankOf(c) { return c % 13; }
  function suitOf(c) { return Math.floor(c / 13); }
  function isRed(c)  { const s = suitOf(c); return s === 1 || s === 2; }
  function colorOf(c) { return isRed(c) ? 'red' : 'black'; }
  function cardLabel(c) { return RANKS[rankOf(c)] + SUIT_GLYPHS[suitOf(c)]; }
  function cardCode(c) { return RANKS[rankOf(c)] + SUITS[suitOf(c)]; }

  // Mulberry32 — deterministic, fast PRNG. Identical across Node + browsers.
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffledDeck(seed) {
    const deck = [];
    for (let i = 0; i < 52; i++) deck.push(i);
    const rand = mulberry32(seed);
    // Fisher–Yates
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = deck[i]; deck[i] = deck[j]; deck[j] = tmp;
    }
    return deck;
  }

  /**
   * Deal a Klondike layout from a seed.
   * Returns:
   *   tableau:    array of 7 piles, each an array of card ids (bottom -> top)
   *   faceUp:     array of 7 numbers; for pile i, the top faceUp[i] cards are face-up
   *   stock:      remaining 24 cards (last entry is the top / next to draw)
   *   waste:      []
   *   foundations:[-1,-1,-1,-1]  (top rank present in each suit, -1 = empty)
   */
  function dealFromSeed(seed) {
    const deck = shuffledDeck(seed);
    const tableau = [[], [], [], [], [], [], []];
    let idx = 0;
    // Standard Klondike deal: column i gets i+1 cards; only top is face-up.
    for (let col = 0; col < 7; col++) {
      for (let row = col; row < 7; row++) {
        tableau[row].push(deck[idx++]);
      }
    }
    const faceUp = [1, 1, 1, 1, 1, 1, 1];
    const stock = deck.slice(idx); // 24 cards remain
    return {
      tableau,
      faceUp,
      stock,
      waste: [],
      foundations: [-1, -1, -1, -1],
    };
  }

  function cloneState(s) {
    return {
      tableau: s.tableau.map(p => p.slice()),
      faceUp: s.faceUp.slice(),
      stock: s.stock.slice(),
      waste: s.waste.slice(),
      foundations: s.foundations.slice(),
    };
  }

  function isWon(state) {
    return state.foundations.every(r => r === 12);
  }

  return {
    SUITS, SUIT_GLYPHS, RANKS,
    rankOf, suitOf, isRed, colorOf, cardLabel, cardCode,
    mulberry32, shuffledDeck,
    dealFromSeed, cloneState, isWon,
  };
}));
