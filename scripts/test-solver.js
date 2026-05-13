/* Quick sanity tests for the solver. */
const K = require('../public/klondike.js');
const { solve, isWinnableSeed } = require('../lib/solver');

function cloneState(s) { return K.cloneState(s); }

// 1) Already-won state should solve trivially.
{
  const s = {
    tableau: [[],[],[],[],[],[],[]],
    faceUp: [0,0,0,0,0,0,0],
    stock: [], waste: [],
    foundations: [12,12,12,12],
  };
  console.log('won state:', solve(s) === true ? 'OK' : 'FAIL');
}

// 2) One Ace on the tableau, foundations empty -> solvable.
{
  const s = {
    tableau: [[0],[],[],[],[],[],[]], // Ace of Clubs
    faceUp: [1,0,0,0,0,0,0],
    stock: [], waste: [],
    foundations: [-1,-1,-1,-1],
  };
  // Foundations need every suit completed, so this alone isn't winnable.
  console.log('only ace, no other cards:', solve(s) === false ? 'OK (unwinnable)' : 'FAIL');
}

// 3) Time some seeds.
let solved = 0, tried = 0;
const t0 = Date.now();
for (let i = 0; i < 20; i++) {
  const seed = (Math.random() * 0x7fffffff) >>> 0;
  const tStart = Date.now();
  const ok = isWinnableSeed(seed, 1500000);
  const dt = Date.now() - tStart;
  tried++;
  if (ok) solved++;
  console.log(`seed=${seed}  winnable=${ok}  time=${dt}ms`);
}
console.log(`Total: ${solved}/${tried} winnable, elapsed ${Date.now()-t0}ms`);
