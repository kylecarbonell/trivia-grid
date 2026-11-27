# Trivia Grid

A live, multiplayer trivia board game. A **host** runs the game from one screen; **players** join from their own devices with a 4-letter code and race to buzz in.

- **Frontend:** Svelte 5 + TypeScript (Vite), 3D CSS flip animations
- **Backend:** Node + TypeScript, Express REST API + Socket.IO for realtime
- **Database:** PostgreSQL 16 in Docker
- **Hosting:** one server, one port, serves both the host UI (`/host/:code`) and player UI (`/play/:code`)

**Two games in one app:** *Trivia Grid* (the category board game below) and *Spin & Solve* (a prize-wheel phrase-puzzle game). Pick one under **Host a game** on the home page; players join either kind with the same 4-letter code box.

## Quick start (everything in Docker)

```bash
docker compose up -d --build
```

Open http://localhost:3000, choose **Start hosting**, then open the join link shown on the host screen in another browser or on a phone (same network: use your machine's LAN IP instead of `localhost`).

## Board editor

Home → **Create or edit boards** (or go to `/boards`). Boards have 1–8 categories with 1–10 clues each. In the editor you can:
- add, remove and reorder categories and clues
- set any point value
- preview a clue with the same flip card players see
- save; empty fields are highlighted

Edits apply to new games. A game that's already running keeps the version of the board it started with.

**Open editing.** The board editor and board API have no password: anyone who can reach the server can read full boards (answers included) and create, edit or delete them. Keep that in mind before sharing a public link.

## Writing boards and puzzles with Claude Desktop

`mcp/` is an [MCP](https://modelcontextprotocol.io) server that gives Claude Desktop tools to save Trivia Grid boards and Spin & Solve puzzle sets straight into the app. Claude writes the clues and puzzles in your normal chat, so no API key or extra cost is involved.

| Tool | What it does |
|---|---|
| `list_boards` | Lists saved boards |
| `get_board` | Reads a board's clues and answers (before editing one) |
| `create_board` | Saves a new board |
| `update_board` | Replaces a board's content, e.g. to fill in blanks or swap a category |
| `list_puzzle_sets` | Lists saved Spin & Solve puzzle sets |
| `get_puzzle_set` | Reads a set's categories and answers (before editing one) |
| `create_puzzle_set` | Saves a new puzzle set |
| `update_puzzle_set` | Replaces a set's title and puzzles |

The tool descriptions carry the clue-writing rules: short answers that are easy to judge, no time-sensitive facts, answers never given away in the clue, difficulty rising with value. The puzzle tools carry the puzzle rules: well-known phrases of mostly two to four words, a short category each, only letters, digits, spaces and ' & - . , ! ? :, no word over 14 letters, no repeats. If the app rejects a puzzle, Claude sees which one and why, and fixes it. Claude Desktop's "+" menu has a **make_board** prompt (asks for a topic) and a **make_puzzles** prompt (asks for a theme and how many puzzles).

**Setup (once):**

1. Build it: `npm install && npm run build -w mcp`
2. In Claude Desktop, open **Settings → Developer → Edit Config** and add this under `mcpServers` (use the output of `node -p process.execPath` for `command`, since Claude Desktop doesn't load your shell's PATH):

   ```json
   {
     "mcpServers": {
       "trivia-grid": {
         "command": "/absolute/path/to/node",
         "args": ["/Users/you/trivia-grid/mcp/dist/index.js"]
       }
     }
   }
   ```
3. Quit and reopen Claude Desktop. "trivia-grid" appears under the tools (🔨) icon.

Then ask: *"Make a Trivia Grid board about 80s movies for family night, medium difficulty."* Or: *"Make 8 Spin & Solve puzzles for a Christmas party."* Claude writes it, saves it, and replies with the editor link.

Optional `env` setting in the config: `TRIVIA_GRID_URL` (default `http://localhost:3000`). The app must be running for the tools to work.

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

If another Postgres is already installed on your machine and listening on `localhost:5432`, the dev server connects to that one instead of Docker's and fails with `role "trivia" does not exist`. Stop the other Postgres, or point `DATABASE_URL` in `.env` at your machine's network address (e.g. `postgres://trivia:trivia@192.168.x.x:5432/trivia`).

`npm run db:reset` wipes the database volume and re-seeds it.

## Three screens

| Screen | Address | Who uses it | Shows |
|---|---|---|---|
| Host | `/host/CODE` | The person running the game | Board, answers, buzz queue, controls, settings |
| Player | `/play/CODE` | Everyone's phone | Just their buzzer and the question (plus final-round wager/answer forms) |
| Big screen | `/screen/CODE` | A TV or projector | Join QR in the lobby, then the board, the open question, who's answering, the timer and the scores |

Open the big screen from the host's **📺 Open big screen** link and drag that tab to the TV. It needs only the game code, never receives an answer before the host reveals it, and always shows the question (even with **Hide questions** on, which only affects phones). Background music lives on the host and big screen.

**Lobby and Start game.** A new game waits in a lobby: players join (and pick teams), and the big screen shows a large QR code and who's in. The host presses **▶ Start game** to begin; until then no clue can be opened and the mode and teams can still change.

## How a round plays

| Step | Host screen | Player screens |
|---|---|---|
| Pick a tile | Clicks a value on the board | Tile flips; clue card zooms in and flips to the question |
| Buzz | Sees the answer privately, plus the buzz queue | Big **BUZZ** button (or spacebar) |
| Judge | **Correct** adds the value and reveals; **Wrong** subtracts it and passes to the next buzzer | Wrong players are locked out for that clue |
| Reveal | **Reveal answer** (or automatic on correct) | Card flips again to the answer |
| Close | **Back to board** | Tile is shown as played |

The host can also nudge scores ±100 and reset the board.

**Wrong answers on the big screen.** When the host marks an answer wrong, the big screen shakes the clue card, flashes red and shows "✗ Wrong! *name* −*points*" (no shake for anyone with reduced motion turned on).

**Buzzer delay.** When the host opens a clue, buzzers stay locked for a few seconds (default 3) so the host can read it. Phones show "Get ready… 3, 2, 1" on a greyed-out **WAIT** button, the big screen shows "Buzzers open in 3…", and early presses are ignored. The host can skip the wait with **Open buzzers now** (starting the timer also opens them), and set the delay under **Options → Buzzer delay** (Off, 2–5 seconds).

**Clue timer.** While a clue is open the host can press **⏱ Start timer**. After a wrong answer it restarts by itself, so the next player or team has a fresh countdown. The **Clue timer** switch under **Options** turns it off entirely (no Start timer button, no automatic restart). Everyone sees the same countdown; when it hits zero the buzzers close ("Time's up!"). **Restart timer** starts it again and reopens the buzzers; **Stop timer** cancels it. The length (5–60 seconds, default 10) is under **Options** in the host panel.

**Hide questions (buzzer-only mode).** Turn on **Hide questions** under **Options** and players' screens show only the category, value, countdown and a big buzzer ("Listen to the host"). The host reads each clue aloud; players see the question and answer once it's revealed. It can be switched on or off at any time, and only affects regular clues: the final round still shows its question, since players type an answer.

### Themes

Pick a theme when starting a game on the Home page; the page previews it as you click. The host and every player's screen use it for that game, and the host can switch it any time under **Options** (it changes on everyone's screen live).

| Theme | Look |
|---|---|
| 🌌 Classic | Midnight blue with mint and coral |
| 🦃 Thanksgiving | Autumn browns, pumpkin and gold; drifting leaves |
| 🎄 Christmas | Pine green with red tiles and gold; gifts, stars, bells |
| ❄️ Winter Holidays | Icy blues and white; snowflakes and snowmen |
| 🎂 Birthday | Party pinks and purples, yellow buzzer; balloons and cake |
| 🎃 Halloween | Pumpkin orange on deep purple, slime green; bats and ghosts |
| 🎆 New Year's | Black and gold; fireworks and champagne |
| 💖 Valentine's | Rose pinks and reds; hearts and roses |
| ☘️ St. Patrick's | Shamrock green and gold; clovers and rainbows |

Themes are sets of CSS variables in `client/src/lib/themes.ts` (the ids must match `THEME_IDS` in `server/src/game.ts`). The background emoji are decorative, sit behind everything, and hold still for anyone with reduced motion turned on.

### Music and the QR code

**Background music.** The host screen and each player's screen have a **🔇 Music off / 🔊 Music on** button in the bottom corner. The music is generated in the browser (Web Audio, no audio files): a soft four-chord loop whose key, tempo and sound follow the theme (bells for Christmas and Winter, a minor key for Halloween, upbeat for Birthday and St. Patrick's, and so on). It gets quieter while a clue is open so the host can be heard, and switches tune at the next bar if the theme changes. It's off by default and each device decides for itself (usually only the TV or host screen needs it); the choice is remembered on that device, and because browsers only allow sound after a click, a device that had it on shows **Tap to play** until the first tap.

**Hide / show QR.** The host's join panel has **Hide QR**, which shrinks it to just the game code (handy once everyone has joined, or when the screen is being shared), and **Show QR** to bring it back. This is remembered in the host's browser.

### Single or team mode

The host picks **Single** or **Teams** when starting a game (Home page), and can switch in the host panel's **Game mode** section until the first clue is opened.

- **Single:** everyone buzzes and scores for themselves.
- **Teams:** 2–8 teams share one buzzer and one score. If anyone on a team buzzes, the whole team goes into the queue; the other members' buzzes are ignored, every member's screen says "Your team is up!", and the host sees which member pressed it. A wrong answer locks out the whole team for that clue.
- After entering their name, players pick a team: join one of the existing teams, or (before the first clue) start a new one with their own name. Someone who arrives mid-game can join an existing team at any time; switching teams waits until between clues. The host can rename teams, add or remove them (before the first clue), move players, and assign anyone still picking.
- In the final round, each team with points plays as one: any member can set or change the team's wager and answer, and teammates see what's currently entered and who entered it.

### Final round

Boards can have one optional final clue (set it at the bottom of the board editor, or have Claude Desktop write one). When the host clicks **Start final round**:

| Stage | Host screen | Player screens |
|---|---|---|
| Wager | Category only; sees each wager as it comes in | Players with points bet 0 up to their score (Nothing / Half / Everything shortcuts). Players at 0 or below watch. |
| Answer | **Show the question**: the card flips over and a 30-second timer starts. Host can **Lock answers now** | Type an answer; it can be changed until time's up. The server locks answers when the timer ends. |
| Reveal | Reveals each player's card, lowest score first, then marks it **Right** (+wager) or **Wrong** (−wager) | Each card flips to show that player's answer and wager |
| Standings | **Show final standings**, then **Back to the board** | Correct answer and ranked scores, winner crowned |

Players never receive other players' wagers or answers, or the correct answer, before the host reveals them. Live final-round progress is kept in memory, so restarting the server mid-round returns the game to the board; scores are kept.

## Spin & Solve

An original prize-wheel puzzle game, built on the same stack and the same three screens.

| Screen | Address | Shows |
|---|---|---|
| Host | `/spin/host/CODE` | The answer, the board with hidden letters shown faintly, whose turn it is, and controls: **Start game**, **Next puzzle**, **Skip turn**, **✓ *player* solved it** (for spoken answers), **Reveal puzzle**, score ±100, theme |
| Big screen | `/spin/screen/CODE` | Lobby with a big join QR, then the wheel (about three-quarters of the screen height) beside the puzzle board (tiles flip as letters are found), whose turn, banners ("3 T's! +1,350", "Bust!"), scores and called letters; final standings at the end |
| Player | `/spin/play/CODE` | The puzzle and your money; on your turn just three buttons: **Spin**, **Buy a vowel** or **Solve**. Letters and answers are said out loud (the phone shows what to say) |

**How a turn works**

1. **Spin.** The server picks where the wheel lands (screens animate to it, so it can't be faked). There are 24 wedges: cash from 300 to 1,500, two **💥 Bust** (lose this puzzle's money and the turn) and two **⏭ Skip** (lose the turn).
2. **Call a consonant** out loud; the host clicks it on their letter pad. Earn the wedge's value for each time it appears and keep your turn; a letter that isn't there passes the turn.
3. **Buy a vowel** (needs at least 250 this puzzle): tap it, say the vowel, the host clicks it and 250 comes off.
4. **Solve**: tap it and say the answer; the host marks it **✓ Correct** or **✗ Wrong**. Right: you bank this puzzle's money, at least 500, and everyone else's resets. Wrong: the turn passes.

The host can **Cancel** a Buy a vowel or Solve that was tapped by mistake (nothing is charged).

**Wheel odds.** 24 equal wedges: 20 cash (300–1,500, averaging about 600), 2 **Bust**, 2 **Skip**, so each spin is a 1 in 12 (8.3%) chance of Bust and the same for Skip. A 240,000-spin simulation of the server code matched this exactly.

Players take turns in join order; whoever starts rotates each puzzle. The game ends after the last puzzle in the set.

**Team mode.** Works like Trivia Grid's: pick **Single** or **Teams** (2–8) on the home page, or switch in the host's **Game mode** panel until **Start game**. After entering a name, players join a team or start a new one (before the start; late arrivals can join an existing team any time). Teams take turns; **any teammate** can tap Spin, Buy a vowel or Solve for the team, and everyone sees who did ("Red Team (Ana) is spinning…"). Puzzle money and banked totals belong to the team. Teams with no players are skipped in the turn order. The host can rename, add or remove teams in the lobby, move players between turns, and adjust team totals.

**Puzzles.** A *Starter Puzzles* set of 8 is added automatically. Make your own at **Create or edit puzzles** (`/spin/sets`): a category and a phrase per puzzle, with a live board preview. Phrases are shown in capitals and use letters, numbers and `' & - . , ! ? :`; words can be at most 14 letters so they fit on a row.

**Saving.** Players and banked totals are saved. If the server restarts mid-puzzle, that puzzle is replayed from the start; finished puzzles stay finished.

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
| GET | `/api/public-url` | | Public join address (tunnel or `PUBLIC_URL`), or null |
| GET | `/api/boards/:id` | | Full board incl. answers |
| POST | `/api/boards` | `{ title, categories: [{ title, clues: [{ value, question, answer }] }] }` | Create a board |
| PUT | `/api/boards/:id` | same as POST | Replace a board's content |
| DELETE | `/api/boards/:id` | | Delete a board and its past games |
| GET | `/api/games/:code/kind` | | `trivia` or `spin`, so the Join form can route |
| GET/POST | `/api/puzzle-sets` | `{ title, puzzles: [{ category, phrase }] }` | List / create Spin & Solve puzzle sets |
| GET/PUT/DELETE | `/api/puzzle-sets/:id` | same as POST | Read / replace / delete a set |
| POST | `/api/spin/games` | `{ setId, theme?, mode?: "single" \| "teams", teamCount?: 2-8 }` | New Spin & Solve game: `{ code, hostKey }` |
| POST | `/api/games` | `{ boardId, mode?: "single" \| "teams", teamCount?: 2-8, theme? }` | Returns `{ code, hostKey }` |

### Socket events

Host: `host:join {code, hostKey}`, `host:start-game`, `host:open {clueId}`, `host:judge {correct}`, `host:reveal`, `host:close`, `host:adjust {contestantId, delta}`, `host:set-mode {mode}`, `host:team-add {name?}`, `host:team-rename {teamId, name}`, `host:team-remove {teamId}`, `host:team-assign {playerId, teamId}`, `host:timer-start`, `host:timer-stop`, `host:set-options {hideQuestions?, timerSeconds?, buzzDelaySeconds?, theme?}`, `host:open-buzzers`, `host:reset`, `host:final-start`, `host:final-question`, `host:final-lock`, `host:final-reveal {contestantId}`, `host:final-judge {contestantId, correct}`, `host:final-finish`, `host:final-cancel`
Big screen: `screen:join {code}`
Spin & Solve (`spin:` prefix, state arrives as `spin:state`): `spin:host:join`, `spin:screen:join`, `spin:player:join`, `spin:spin`, `spin:buy-vowel`, `spin:solve`, `spin:set-team {teamId}`, `spin:create-team {name}`, host `spin:start`, `spin:letter {letter}`, `spin:solve-result {correct}`, `spin:cancel`, `spin:mode {mode}`, `spin:team-add`, `spin:team-rename`, `spin:team-remove`, `spin:team-assign`, `spin:next`, `spin:reveal`, `spin:skip-turn`, `spin:accept-solve`, `spin:adjust`, `spin:theme`
Player: `player:join {code, name, playerId?}`, `player:buzz`, `player:set-team {teamId}`, `player:create-team {name}`, `player:final-wager {amount}`, `player:final-answer {response}`
Server → client: `state` (a `GameView`, different for host and players)

## Project layout

```
db/init/          schema + starter board (run by Postgres on first boot)
server/src/       index.ts (http + static), api.ts, realtime.ts, game.ts (trivia rules), boards.ts, db.ts, migrate.ts,
                  spin.ts + spinRealtime.ts (Spin & Solve rules and events), puzzles.ts (puzzle sets)
client/src/       views/{Home,Host,Play,Screen,Boards,BoardEditor}.svelte, views/spin/{SpinHost,SpinPlay,SpinScreen,PuzzleSets,PuzzleSetEditor}.svelte, components/spin/{Wheel,PuzzleBoard,LetterPad,SpinTeamEditor}.svelte, components/{Board,ClueCard,ClueTimerBar,FinalRound,GameSettings,MusicToggle,Scoreboard,TeamPicker,ThemeScope}.svelte, lib/{themes,music,joinLink,api}.ts
mcp/src/          MCP server for Claude Desktop (list/get/create/update boards and puzzle sets)
Dockerfile        multi-stage: builds client + server, runs one Node process
docker-compose.yml  db + app
```

## Checks

```bash
npm run check   # tsc (server) + svelte-check (client)
npm run build
```
