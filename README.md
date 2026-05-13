# Solitaire Race

A multiplayer Klondike solitaire web app. Two players join the same room and play the **same deal** at the same time — whoever clears all four foundations first wins.

Every deal is verified solvable by a built-in thoughtful Klondike solver, so a game can always be won.

## How a match works

1. Open the site, type your name, click **Create a game**.
2. Send your friend the link (or just the 5-character room code).
3. As soon as they join, the race timer starts. You both play independently and the server tracks who finishes first.
4. Standard Klondike rules, draw one card at a time, unlimited redeals.
5. Each side has Undo and a Hint button — they don't affect the other player.

## Controls

- **Click** a card to select it (and any face-up cards stacked on top), then **click a destination** to move.
- **Double-click** a face-up tableau or waste card to auto-send it to the foundations.
- **Click the stock** to draw. When the stock is empty, clicking it recycles the waste.
- Keyboard: `Space` draws, `Esc` clears selection, `Ctrl/⌘+Z` undoes, `H` shows a hint.

## Run locally

```bash
npm install
npm start
# open http://localhost:3000
```

The first time the server starts it begins generating verified-winnable seeds in the background. You can play immediately if `seeds.json` exists, otherwise wait a few seconds for the first one. To pre-generate seeds:

```bash
npm run gen-seeds 50   # writes seeds.json with 50 verified seeds
```

Commit `seeds.json` so a freshly-deployed server has them on cold start.

## Deploy to Railway

This repo is ready to deploy as-is.

1. Push to a Git repo (GitHub, etc.).
2. In Railway, **New Project → Deploy from GitHub repo**, pick this repo.
3. Railway auto-detects Node from `package.json`, runs `npm install`, then `npm start`.
4. In your service settings, **Generate Domain** to get a public URL.
5. (Optional) Set `PORT` is handled automatically by Railway; no other env vars needed.

That's it — share the public URL with your friend and play.

### Pre-generating seeds before deploying

To make sure brand-new visitors don't have to wait for the solver:

```bash
npm install
npm run gen-seeds 50
git add seeds.json
git commit -m "Add pre-verified deals"
git push
```

The server reads `seeds.json` on boot and serves those instantly while quietly generating more in the background.

## Project layout

```
server.js              Express + Socket.IO entry point; serves frontend, manages rooms, fills seed queue.
lib/solver.js          Thoughtful-Klondike DFS solver used to verify "winnable" deals.
scripts/generate-seeds.js  CLI that pre-computes a JSON file of verified seeds.
public/                Static frontend (lobby, game, styles, shared shuffle code).
public/klondike.js       Shared deck/shuffle/deal — same code runs on Node and in the browser so both sides build the identical layout from a seed.
public/game.js           In-browser game logic + Socket.IO client.
public/lobby.js          Home-page logic.
seeds.json             Optional: pre-verified seeds (auto-grown by the server).
```
