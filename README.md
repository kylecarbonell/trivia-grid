# Trivia Grid

A live, multiplayer trivia board game. A **host** runs the game from one screen; **players** join from their own devices with a 4-letter code and race to buzz in.

- **Frontend:** Svelte 5 + TypeScript (Vite), 3D CSS flip animations
- **Backend:** Node + TypeScript, Express REST API + Socket.IO for realtime
- **Database:** PostgreSQL 16 in Docker
- **Hosting:** one server, one port, serves both the host UI (`/host/:code`) and player UI (`/play/:code`)

## Quick start (everything in Docker)

```bash
docker compose up -d --build
```

Open http://localhost:3000, choose **Start hosting**, then open the join link shown on the host screen in another browser or on a phone (same network: use your machine's LAN IP instead of `localhost`).

## Letting players join from other devices

The admin page shows a QR code and link built from **the address you opened it with**, so start the game from an address the players can reach.

**Same Wi-Fi:** find your computer's address with `ipconfig getifaddr en0` (macOS) and open `http://<that-ip>:3000`.

**Any network (public URL):** run a free Cloudflare quick tunnel alongside the app. No account needed.

```bash
docker compose --profile public up -d
docker compose logs tunnel | grep trycloudflare.com
```

Start hosting from any address (even `localhost`): the admin page asks the server for the tunnel's current URL (`GET /api/public-url`) and builds the QR code and join link from it. Notes:
- The URL changes every time the tunnel restarts (not on page reloads). The admin page re-checks every 20 seconds, so the QR code updates by itself. Players who already joined need the new link.
- For a permanent deploy, set `PUBLIC_URL=https://your-domain` and the QR code uses that instead.
- Anyone with the URL can reach the app. Games are protected by the host key, but `POST /api/boards` and `POST /api/games` are open, so stop the tunnel when you're done: `docker compose stop tunnel`.
- Your computer has to stay on. For a permanent address, deploy the image to a host (Fly.io, Render, Railway, a VPS) with a managed Postgres and set `DATABASE_URL`.

## Local development (hot reload)

```bash
cp .env.example .env
npm install
npm run db:up      # Postgres in Docker, seeded on first start
npm run dev        # server on :3000, Vite UI on :5173
```

Open http://localhost:5173. Vite proxies `/api` and `/socket.io` to the server.

`npm run db:reset` wipes the database volume and re-seeds it.

## How a round plays

| Step | Host screen | Player screens |
|---|---|---|
| Pick a tile | Clicks a value on the board | Tile flips; clue card zooms in and flips to the question |
| Buzz | Sees the answer privately, plus the buzz queue | Big **BUZZ** button (or spacebar) |
| Judge | **Correct** adds the value and reveals; **Wrong** subtracts it and passes to the next buzzer | Wrong players are locked out for that clue |
| Reveal | **Reveal answer** (or automatic on correct) | Card flips again to the answer |
| Close | **Back to board** | Tile is shown as played |

The host can also nudge scores ±100 and reset the board.

## Architecture

```
browser (host)  ─┐                         ┌─ room game:CODE:host     → full view (with answers)
                 ├─ Socket.IO ─ server ────┤
browser (player)─┘     │                   └─ room game:CODE:players  → answers stripped until revealed
                       │
                REST /api/*  ──  PostgreSQL (boards, categories, clues, games, players, used clues)
```

- Live game state lives in memory for speed and is written through to Postgres (players, scores, used clues). If the server restarts, the game is rebuilt from the database the next time someone connects.
- Host authority: creating a game returns a random **host key** that is stored only in the host's browser; the database keeps its SHA-256 hash. Every host action is checked against the socket that proved it holds the key.
- Players reconnect with a saved player id, so a refresh keeps their seat and score.

### REST API

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/api/health` | | Checks DB connectivity |
| GET | `/api/boards` | | List boards |
| GET | `/api/boards/:id` | | Full board incl. answers (authoring) |
| POST | `/api/boards` | `{ title, categories: [{ title, clues: [{ value, question, answer }] }] }` | Create a board |
| POST | `/api/games` | `{ boardId }` | Returns `{ code, hostKey }` |

### Socket events

Host: `host:join {code, hostKey}`, `host:open {clueId}`, `host:judge {correct}`, `host:reveal`, `host:close`, `host:adjust {playerId, delta}`, `host:reset`
Player: `player:join {code, name, playerId?}`, `player:buzz`
Server → client: `state` (a `GameView`, different for host and players)

## Project layout

```
db/init/          schema + starter board (run by Postgres on first boot)
server/src/       index.ts (http + static), api.ts, realtime.ts, game.ts (rules), boards.ts, db.ts
client/src/       views/{Home,Host,Play}.svelte, components/{Board,ClueCard,Scoreboard}.svelte
Dockerfile        multi-stage: builds client + server, runs one Node process
docker-compose.yml  db + app
```

## Checks

```bash
npm run check   # tsc (server) + svelte-check (client)
npm run build
```
