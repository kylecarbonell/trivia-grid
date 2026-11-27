import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { pool } from "./db.js";
import { GameError, THEME_IDS } from "./game.js";
import { loadPuzzleSet, type Puzzle } from "./puzzles.js";

/**
 * Spin & Solve: players take turns spinning a prize wheel, calling consonants,
 * buying vowels and solving a hidden phrase. Live state is in memory; the game
 * row, players and their banked totals are saved, so after a server restart
 * the game resumes between puzzles with everyone's totals intact.
 */

// ---------------------------------------------------------------- rules & wheel

export type Wedge = { kind: "cash"; value: number } | { kind: "bust" } | { kind: "skip" };

const cash = (value: number): Wedge => ({ kind: "cash", value });
const BUST: Wedge = { kind: "bust" };
const SKIP: Wedge = { kind: "skip" };

/** 24 wedges, clockwise from the top. */
export const WEDGES: Wedge[] = [
  cash(500), cash(300), cash(900), cash(400), BUST, cash(600),
  cash(350), cash(700), SKIP, cash(450), cash(800), cash(300),
  cash(1500), cash(400), cash(550), BUST, cash(650), cash(350),
  cash(1000), cash(500), SKIP, cash(400), cash(750), cash(600),
];

export const VOWEL_COST = 250;
/** Solving banks your round money, or this much if you had less. */
export const SOLVE_MINIMUM = 500;
/** How long the wheel spins on screen before the result counts. */
export const SPIN_MS = 4500;

const VOWELS = new Set(["A", "E", "I", "O", "U"]);
const isLetter = (c: string) => c >= "A" && c <= "Z";
const lettersOnly = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, "");

// ---------------------------------------------------------------- state

type SpinPlayer = { id: string; name: string; total: number; connected: boolean };

type Round = {
  index: number;
  puzzle: Puzzle;
  /** Letters that have been called (right or wrong). */
  called: Set<string>;
  /** Money earned this round, per player; lost on Bust or when someone else solves. */
  scores: Map<string, number>;
  turnPlayerId: string;
  /**
   * turn: player picks spin / buy a vowel / solve · spinning: wheel moving ·
   * guess: player says a consonant, host enters it · vowel: player says a vowel,
   * host enters it · solving: player says the answer, host judges · solved: over
   */
  phase: "turn" | "spinning" | "guess" | "vowel" | "solving" | "solved";
  spin: { seq: number; wedge: number; endsAt: number } | null;
  /** Cash value the current player landed on (guess phase). */
  value: number;
  winnerId: string | null;
};

export type SpinGame = {
  id: number;
  code: string;
  hostKeyHash: string;
  setTitle: string;
  puzzles: Puzzle[];
  players: Map<string, SpinPlayer>;
  /** Turn order (join order). */
  order: string[];
  /** lobby: joining · playing: rounds in progress (round is null between puzzles) · done: final standings */
  phase: "lobby" | "playing" | "done";
  round: Round | null;
  /** Index of the next puzzle to play. */
  nextIndex: number;
  theme: string;
  /** Last thing that happened, for banners ("3 T's! +1,800"). */
  event: { seq: number; text: string; tone: "good" | "bad" | "info" } | null;
  spinSeq: number;
  /** Who starts the next round (rotates). */
  starterIndex: number;
  writes: Promise<void>;
};

const games = new Map<string, SpinGame>();
const loading = new Map<string, Promise<SpinGame | null>>();

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const makeCode = () => Array.from(randomBytes(4), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");

/** Database writes for a game run in order (see the same pattern in game.ts). */
function save(game: SpinGame, label: string, sql: string, params: unknown[]) {
  const run = game.writes.then(() => pool.query(sql, params)).then(() => undefined);
  game.writes = run.catch((err) => console.error(`[db] spin ${label} failed`, err));
  return run;
}

function freshGame(id: number, code: string, hostKeyHash: string, setTitle: string, puzzles: Puzzle[], theme: string): SpinGame {
  return {
    id,
    code,
    hostKeyHash,
    setTitle,
    puzzles,
    players: new Map(),
    order: [],
    phase: "lobby",
    round: null,
    nextIndex: 0,
    theme,
    event: null,
    spinSeq: 0,
    starterIndex: 0,
    writes: Promise.resolve(),
  };
}

export async function createSpinGame(setId: number, theme = "classic"): Promise<{ code: string; hostKey: string }> {
  const set = await loadPuzzleSet(setId);
  if (!set) throw new GameError("Puzzle set not found");
  if (set.puzzles.length === 0) throw new GameError("That puzzle set is empty");
  if (!(THEME_IDS as readonly string[]).includes(theme)) throw new GameError("Unknown theme");

  const hostKey = randomBytes(24).toString("base64url");
  const hostKeyHash = sha256(hostKey);
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = makeCode();
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO games (code, kind, puzzle_set_id, host_key_hash, theme) VALUES ($1, 'spin', $2, $3, $4)
       ON CONFLICT (code) DO NOTHING RETURNING id`,
      [code, setId, hostKeyHash, theme],
    );
    if (rows[0]) {
      games.set(code, freshGame(rows[0].id, code, hostKeyHash, set.title, set.puzzles, theme));
      return { code, hostKey };
    }
  }
  throw new Error("Could not allocate a game code");
}

export async function getSpinGame(code: string): Promise<SpinGame | null> {
  const cached = games.get(code);
  if (cached) return cached;
  let pending = loading.get(code);
  if (!pending) {
    pending = loadSpinGame(code).finally(() => loading.delete(code));
    loading.set(code, pending);
  }
  return pending;
}

async function loadSpinGame(code: string): Promise<SpinGame | null> {
  const { rows } = await pool.query<{
    id: number;
    puzzle_set_id: number;
    host_key_hash: string;
    theme: string;
    started: boolean;
    spin_round: number;
  }>(
    "SELECT id, puzzle_set_id, host_key_hash, theme, started, spin_round FROM games WHERE code = $1 AND kind = 'spin'",
    [code],
  );
  const row = rows[0];
  if (!row) return null;
  const set = await loadPuzzleSet(row.puzzle_set_id);
  if (!set) return null;
  const game = freshGame(row.id, code, row.host_key_hash, set.title, set.puzzles, row.theme);
  const players = await pool.query<{ id: string; name: string; score: number }>(
    "SELECT id, name, score FROM game_players WHERE game_id = $1 ORDER BY joined_at",
    [row.id],
  );
  for (const p of players.rows) {
    game.players.set(p.id, { id: p.id, name: p.name, total: p.score, connected: false });
    game.order.push(p.id);
  }
  // Resume between puzzles: the round that was in progress starts over.
  game.nextIndex = row.spin_round;
  if (row.started) game.phase = row.spin_round >= set.puzzles.length ? "done" : "playing";
  games.set(code, game);
  return game;
}

export function verifySpinHost(game: SpinGame, hostKey: string): boolean {
  const a = Buffer.from(sha256(hostKey));
  const b = Buffer.from(game.hostKeyHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------- players

export async function joinSpinPlayer(game: SpinGame, name: string, playerId?: string): Promise<SpinPlayer> {
  if (playerId) {
    const existing = game.players.get(playerId);
    if (existing) {
      existing.connected = true;
      return existing;
    }
  }
  if ([...game.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw new GameError("That name is already taken in this game");
  }
  const player: SpinPlayer = { id: randomUUID(), name, total: 0, connected: true };
  await save(game, "add player", "INSERT INTO game_players (id, game_id, name) VALUES ($1, $2, $3)", [
    player.id,
    game.id,
    name,
  ]);
  game.players.set(player.id, player);
  game.order.push(player.id);
  return player;
}

export function setSpinConnected(game: SpinGame, playerId: string, connected: boolean) {
  const p = game.players.get(playerId);
  if (p) p.connected = connected;
}

function saveTotal(game: SpinGame, p: SpinPlayer) {
  save(game, "total", "UPDATE game_players SET score = $1 WHERE id = $2", [p.total, p.id]).catch(() => {});
}

// ---------------------------------------------------------------- helpers

function event(game: SpinGame, text: string, tone: "good" | "bad" | "info") {
  game.event = { seq: (game.event?.seq ?? 0) + 1, text, tone };
}

const nameOf = (game: SpinGame, id: string | null | undefined) => (id ? game.players.get(id)?.name ?? "?" : "?");

function requireRound(game: SpinGame, ...phases: Round["phase"][]): Round {
  const r = game.round;
  if (game.phase !== "playing" || !r) throw new GameError("No puzzle is in play");
  if (!phases.includes(r.phase)) throw new GameError("Not right now");
  return r;
}

function requireTurn(game: SpinGame, playerId: string, ...phases: Round["phase"][]): Round {
  const r = requireRound(game, ...phases);
  if (r.turnPlayerId !== playerId) throw new GameError(`It's ${nameOf(game, r.turnPlayerId)}'s turn`);
  return r;
}

function count(r: Round, letter: string) {
  return [...r.puzzle.phrase].filter((c) => c === letter).length;
}

function consonantsLeft(r: Round) {
  return [...new Set(lettersOnly(r.puzzle.phrase))].some((c) => !VOWELS.has(c) && !r.called.has(c));
}

function vowelsLeft(r: Round) {
  return [...new Set(lettersOnly(r.puzzle.phrase))].some((c) => VOWELS.has(c) && !r.called.has(c));
}

/** Pass the turn to the next player in join order, preferring someone who's connected. */
function nextTurn(game: SpinGame, r: Round) {
  const i = game.order.indexOf(r.turnPlayerId);
  for (let step = 1; step <= game.order.length; step++) {
    const id = game.order[(i + step) % game.order.length];
    if (game.players.get(id)?.connected || step === game.order.length) {
      r.turnPlayerId = id;
      break;
    }
  }
  r.phase = "turn";
  r.spin = null;
  r.value = 0;
}

// ---------------------------------------------------------------- host actions

export async function startSpinGame(game: SpinGame) {
  if (game.phase !== "lobby") throw new GameError("The game has already started");
  if (game.players.size === 0) throw new GameError("Wait for at least one player to join");
  game.phase = "playing";
  await save(game, "start", "UPDATE games SET started = true WHERE id = $1", [game.id]);
  startRound(game);
}

/** Host: bring up the next puzzle (or the final standings after the last one). */
export function nextRound(game: SpinGame) {
  if (game.phase !== "playing") throw new GameError("The game isn't in progress");
  if (game.round && game.round.phase !== "solved") throw new GameError("Finish this puzzle first (solve it or reveal it)");
  if (game.nextIndex >= game.puzzles.length) {
    game.phase = "done";
    game.round = null;
    event(game, "That's the game!", "info");
    return;
  }
  startRound(game);
}

function startRound(game: SpinGame) {
  const index = game.nextIndex;
  game.nextIndex = index + 1;
  const starter = game.order[game.starterIndex % game.order.length];
  game.starterIndex++;
  game.round = {
    index,
    puzzle: game.puzzles[index],
    called: new Set(),
    scores: new Map(),
    turnPlayerId: starter,
    phase: "turn",
    spin: null,
    value: 0,
    winnerId: null,
  };
  event(game, `Puzzle ${index + 1}: ${game.round.puzzle.category}. ${nameOf(game, starter)} goes first!`, "info");
}

/**
 * Remember that this puzzle is finished, so after a server restart the game
 * moves on to the next one. (A puzzle interrupted mid-way is replayed.)
 */
function saveProgress(game: SpinGame) {
  save(game, "progress", "UPDATE games SET spin_round = $1 WHERE id = $2", [game.nextIndex, game.id]).catch(() => {});
}

/** Host: end the puzzle with no winner and show the answer. */
export function revealPuzzle(game: SpinGame) {
  const r = requireRound(game, "turn", "spinning", "guess", "vowel", "solving");
  r.phase = "solved";
  r.spin = null;
  r.winnerId = null;
  r.scores = new Map();
  for (const c of lettersOnly(r.puzzle.phrase)) r.called.add(c);
  saveProgress(game);
  event(game, "Nobody got it this time.", "info");
}

/** Host: move on to the next player. */
export function skipTurn(game: SpinGame) {
  const r = requireRound(game, "turn", "guess", "vowel", "solving");
  event(game, `${nameOf(game, r.turnPlayerId)}'s turn was skipped.`, "info");
  nextTurn(game, r);
}

/** Host: the current player said the right answer out loud. */
export function hostAcceptSolve(game: SpinGame) {
  const r = requireRound(game, "turn", "guess", "vowel", "solving");
  win(game, r, r.turnPlayerId);
}

export function adjustTotal(game: SpinGame, playerId: string, delta: number) {
  const p = game.players.get(playerId);
  if (!p) throw new GameError("Unknown player");
  p.total += delta;
  saveTotal(game, p);
}

export async function setSpinTheme(game: SpinGame, theme: string) {
  if (!(THEME_IDS as readonly string[]).includes(theme)) throw new GameError("Unknown theme");
  game.theme = theme;
  await save(game, "theme", "UPDATE games SET theme = $1 WHERE id = $2", [theme, game.id]);
}

// ---------------------------------------------------------------- player actions

/**
 * Spin the wheel. The landing wedge is picked here, on the server; screens
 * animate to it. Returns the spin's sequence number and end time so the caller
 * can apply the result (finishSpin) when the wheel stops.
 */
export function spinWheel(game: SpinGame, playerId: string): { seq: number; endsAt: number } {
  const r = requireTurn(game, playerId, "turn");
  if (!consonantsLeft(r)) throw new GameError("No consonants left: buy a vowel or solve");
  const seq = ++game.spinSeq;
  r.spin = { seq, wedge: randomInt(WEDGES.length), endsAt: Date.now() + SPIN_MS };
  r.phase = "spinning";
  event(game, `${nameOf(game, playerId)} is spinning…`, "info");
  return { seq, endsAt: r.spin.endsAt };
}

/** The wheel has stopped: apply what it landed on. Returns true if anything changed. */
export function finishSpin(game: SpinGame, seq: number): boolean {
  const r = game.round;
  if (game.phase !== "playing" || !r || r.phase !== "spinning" || r.spin?.seq !== seq) return false;
  const wedge = WEDGES[r.spin.wedge];
  const who = nameOf(game, r.turnPlayerId);
  if (wedge.kind === "cash") {
    r.phase = "guess";
    r.value = wedge.value;
    event(game, `${who} landed on ${wedge.value.toLocaleString("en-US")}! Call a consonant.`, "info");
  } else if (wedge.kind === "bust") {
    r.scores.set(r.turnPlayerId, 0);
    event(game, `💥 Bust! ${who} loses this round's money.`, "bad");
    nextTurn(game, r);
  } else {
    event(game, `⏭ Skip! ${who} loses the turn.`, "bad");
    nextTurn(game, r);
  }
  return true;
}

// The player only picks an action on their phone (spin, buy a vowel, solve).
// They say the letter or answer out loud; the host enters it.

/** Player: wants to buy a vowel. They then say which one and the host enters it. */
export function requestVowel(game: SpinGame, playerId: string) {
  const r = requireTurn(game, playerId, "turn");
  if (!vowelsLeft(r)) throw new GameError("There are no vowels left to buy");
  const money = r.scores.get(playerId) ?? 0;
  if (money < VOWEL_COST) throw new GameError(`A vowel costs ${VOWEL_COST}; you have ${money} this puzzle`);
  r.phase = "vowel";
  event(game, `${nameOf(game, playerId)} is buying a vowel…`, "info");
}

/** Player: wants to solve. They say the answer out loud and the host judges it. */
export function requestSolve(game: SpinGame, playerId: string) {
  requireTurn(game, playerId, "turn").phase = "solving";
  event(game, `${nameOf(game, playerId)} is solving…`, "info");
}

/**
 * Host: enter the letter the player said. A consonant after a cash spin, or a
 * vowel when they're buying one (it costs VOWEL_COST then).
 */
export function hostLetter(game: SpinGame, raw: string) {
  const r = requireRound(game, "guess", "vowel");
  const letter = raw.toUpperCase();
  if (letter.length !== 1 || !isLetter(letter)) throw new GameError("Pick a letter");
  const buying = r.phase === "vowel";
  if (buying && !VOWELS.has(letter)) throw new GameError("They're buying a vowel: A, E, I, O or U");
  if (!buying && VOWELS.has(letter)) throw new GameError("That's a vowel: after a spin they call a consonant");
  if (r.called.has(letter)) throw new GameError(`${letter} has already been called`);
  const id = r.turnPlayerId;
  const who = nameOf(game, id);
  r.called.add(letter);
  const n = count(r, letter);
  if (buying) {
    r.scores.set(id, (r.scores.get(id) ?? 0) - VOWEL_COST);
    if (n > 0) {
      event(game, `${who} bought ${n === 1 ? "an" : n} ${letter}${n === 1 ? "" : "'s"}!`, "good");
      r.phase = "turn";
    } else {
      event(game, `No ${letter}'s. Next player!`, "bad");
      nextTurn(game, r);
    }
    return;
  }
  if (n > 0) {
    const earned = r.value * n;
    r.scores.set(id, (r.scores.get(id) ?? 0) + earned);
    event(game, `${n === 1 ? "There's 1" : `There are ${n}`} ${letter}${n === 1 ? "" : "'s"}! ${who} +${earned.toLocaleString("en-US")}`, "good");
    r.phase = "turn";
    r.value = 0;
    r.spin = null;
  } else {
    event(game, `No ${letter}'s. Next player!`, "bad");
    nextTurn(game, r);
  }
}

/** Host: was the spoken answer right? Right banks the money; wrong passes the turn. */
export function hostSolveResult(game: SpinGame, correct: boolean) {
  const r = requireRound(game, "solving");
  if (correct) return win(game, r, r.turnPlayerId);
  event(game, `That's not it, ${nameOf(game, r.turnPlayerId)}. Next player!`, "bad");
  nextTurn(game, r);
}

/** Host: back out of buying a vowel or solving (e.g. tapped by mistake); same player's turn. */
export function hostCancel(game: SpinGame) {
  const r = requireRound(game, "vowel", "solving");
  r.phase = "turn";
  event(game, `Back to ${nameOf(game, r.turnPlayerId)}: spin, buy a vowel, or solve.`, "info");
}

function win(game: SpinGame, r: Round, playerId: string) {
  const p = game.players.get(playerId);
  if (!p) throw new GameError("Unknown player");
  const banked = Math.max(r.scores.get(playerId) ?? 0, SOLVE_MINIMUM);
  p.total += banked;
  saveTotal(game, p);
  for (const c of lettersOnly(r.puzzle.phrase)) r.called.add(c);
  r.phase = "solved";
  r.spin = null;
  r.winnerId = playerId;
  saveProgress(game);
  event(game, `🎉 ${p.name} solved it! +${banked.toLocaleString("en-US")}`, "good");
}

// ---------------------------------------------------------------- views

export type SpinRole = "host" | "player" | "screen";

/** What each client sees. Only the host gets the answer before it's solved. */
export function spinView(game: SpinGame, role: SpinRole, viewerId?: string) {
  const r = game.round;
  const solved = r?.phase === "solved";
  return {
    code: game.code,
    role,
    phase: game.phase,
    setTitle: game.setTitle,
    theme: game.theme,
    wedges: WEDGES,
    vowelCost: VOWEL_COST,
    solveMinimum: SOLVE_MINIMUM,
    puzzleCount: game.puzzles.length,
    nextIndex: game.nextIndex,
    players: game.order.map((id) => {
      const p = game.players.get(id)!;
      return { id, name: p.name, total: p.total, connected: p.connected, round: r?.scores.get(id) ?? 0 };
    }),
    round: r
      ? {
          index: r.index,
          category: r.puzzle.category,
          // Hidden letters are "_"; spaces and punctuation always show.
          board: [...r.puzzle.phrase].map((c) => (isLetter(c) && !r.called.has(c) ? "_" : c)).join(""),
          ...(role === "host" || solved ? { answer: r.puzzle.phrase } : {}),
          called: [...r.called].sort(),
          phase: r.phase,
          turnPlayerId: r.turnPlayerId,
          value: r.value,
          spin: r.spin
            ? { seq: r.spin.seq, wedge: r.spin.wedge, remainingMs: Math.max(0, r.spin.endsAt - Date.now()), durationMs: SPIN_MS }
            : null,
          winnerId: r.winnerId,
          consonantsLeft: consonantsLeft(r),
          vowelsLeft: vowelsLeft(r),
        }
      : null,
    event: game.event,
    ...(role === "player" && viewerId ? { you: viewerId } : {}),
  };
}
export type SpinView = ReturnType<typeof spinView>;
