#!/usr/bin/env node
/*
 * Pre-generate a list of verified winnable seeds and write them to seeds.json.
 * Run this once locally and commit the file so the server can serve seeds
 * instantly on cold-start. The server will keep generating more in the
 * background even without this file.
 *
 *   node scripts/generate-seeds.js [count]
 */
const fs = require('fs');
const path = require('path');
const { isWinnableSeed } = require('../lib/solver');

const TARGET = parseInt(process.argv[2] || '50', 10);
const OUT = path.join(__dirname, '..', 'seeds.json');

const existing = fs.existsSync(OUT)
  ? JSON.parse(fs.readFileSync(OUT, 'utf8'))
  : [];

const seen = new Set(existing);
const list = existing.slice();

let tried = 0, started = Date.now();
console.log(`Have ${list.length} verified seeds; targeting ${TARGET}.`);

while (list.length < TARGET) {
  const candidate = (Math.random() * 0x7fffffff) >>> 0;
  if (seen.has(candidate)) continue;
  seen.add(candidate);
  tried++;
  const t0 = Date.now();
  const ok = isWinnableSeed(candidate, 250000);
  const dt = Date.now() - t0;
  if (ok) {
    list.push(candidate);
    console.log(`  +${list.length}/${TARGET}  seed=${candidate}  (verified in ${dt}ms)`);
    fs.writeFileSync(OUT, JSON.stringify(list, null, 2));
  } else {
    if (tried % 5 === 0) {
      console.log(`  (tried ${tried}; ${list.length}/${TARGET}; elapsed ${(Date.now()-started)/1000 | 0}s)`);
    }
  }
}
console.log(`Done. Wrote ${list.length} seeds to ${OUT}.`);
