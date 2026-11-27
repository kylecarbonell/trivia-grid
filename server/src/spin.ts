import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { pool } from "./db.js";
import { GameError, MAX_TEAMS, THEME_IDS } from "./game.js";
import { loadPuzzleSet, type Puzzle } from "./puzzles.js";

/**
 * Spin & Solve: players (or teams) take turns spinning a prize wheel, calling
 * consonants, buying vowels and solving a hidden phrase. Phones only choose an
 * action; letters and answers are said out loud and entered by the host.
 *
 * Like Trivia Grid, turns, money and solving belong to a "contestant": a player
 * in single mode, a team in team mode (any teammate can act for the team).
 *
 * Live state is in memory; the game row, players, teams and banked totals are
 * saved, so after a server restart the game resumes between puzzles.
 */

// ---------------------------------------------------------------- rules & wheel

export type Wedge = { kind: "cash"; value: number } | { kind: "bust" } | { kind: "skip" };

const cash = (value: number): Wedge => ({ kind: "cash", value });
const BUST: Wedge = { kind: "bust" };
const SKIP: Wedge = { kind: "skip" };

/** 24 wedges, clockwise from the top: 20 cash, 2 Bust, 2 Skip (8.3% each per spin). */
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
// Default team names, in order (colours on screen follow the same order).
const TEAM_NAMES = ["Red", "Blue", "Green", "Gold", "Purple", "Orange", "Pink", "Teal"];

// ---------------------------------------------------------------- state

export type SpinMode = "single" | "teams";

type SpinPlayer = {
  id: string;
  name: string;
  /** Banked total in single mode (teams hold the total in team mode). */
  total: number;
  connected: boolean;
  /** Team mode only; null while still picking a team. */
  teamId: string | null;
};

type SpinTeam = { id: string; name: string; total: number; position: number };

type Round = {
  index: number;
  puzzle: Puzzle;
  /** Letters that have been called (right or wrong). */
  called: Set<string>;
  /** Money earned this puzzle, per contestant; lost on Bust or when someone else solves. */
  scores: Map<string, number>;
  /** Contestant whose turn it is (player id, or team id in team mode). */
  turnId: string;
  /** Player who last pressed a button for the turn (shown as "Red Team · Ana"). */
  actorId: string | null;
  /**
   * turn: pick spin / buy a vowel / solve · spinning: wheel moving ·
   * guess: they say a consonant, host enters it · vowel: they say a vowel,
   * host enters it · solving: they say the answer, host judges · solved: over
   */
  phase: "turn" | "spinning" | "guess" | "vowel" | "solving" | "solved";
  spin: { seq: number; wedge: number; endsAt: number } | null;
  /** Cash value landed on (guess phase). */
  value: number;
  winnerId: string | null;
};

export type SpinGame = {
  id: number;
  code: string;
  hostKeyHash: string;
  setTitle: string;
  puzzles: Puzzle[];
  mode: SpinMode;
  players: Map<string, SpinPlayer>;
  /** Player join order (single-mode turn order). */
  order: string[];
  teams: Map<string, SpinTeam>;
  /** lobby: joining · playing: puzzles in progress (round is null between puzzles) · done: standings */
  phase: "lobby" | "playing" | "done";
  round: Round | null;
  /** Index of the next puzzle to play. */
  nextIndex: number;
  theme: string;
  /** Last thing that happened, for banners ("3 T's! +1,800"). */
  event: { seq: number; text: string; tone: "good" | "bad" | "info" } | null;
  spinSeq: number;
  /** Who starts the next puzzle (rotates through the contestants). */
  starterIndex: number;
  writes: Promise<void>;
};

const games = new Map<string, SpinGame>();
const loading = new Map<string, Promise<SpinGame | null>>();

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const makeCode = () => Array.from(randomBytes(4), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");

/** Database writes for a game run in order (see the same pattern in game.ts). */
function write(game: SpinGame, label: string, sql: string, params: unknown[]): Promise<void> {
  const run = game.writes.then(() => pool.query(sql, params)).then(() => undefined);
  game.writes = run.catch((err) => console.error(`[db] spin ${label} failed`, err));
  return run;
}
const save = (game: SpinGame, label: string, sql: string, params: unknown[]) =>
  void write(game, label, sql, params).catch(() => {});

function freshGame(id: number, code: string, hostKeyHash: string, setTitle: string, puzzles: Puzzle[], theme: string, mode: SpinMode): SpinGame {
  return {
    id,
    code,
    hostKeyHash,
    setTitle,
    puzzles,
    mode,
    players: new Map(),
    order: [],
    teams: new Map(),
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

export type SpinGameOptions = { theme?: string; mode?: SpinMode; teamCount?: number };

export async function createSpinGame(setId: number, options: SpinGameOptions = {}): Promise<{ code: string; hostKey: string }> {
  const theme = options.theme ?? "classic";
  const mode = options.mode ?? "single";
  const set = await loadPuzzleSet(setId);
  if (!set) throw new GameError("Puzzle set not found");
  if (set.puzzles.length === 0) throw new GameError("That puzzle set is empty");
  if (!(THEME_IDS as readonly string[]).includes(theme)) throw new GameError("Unknown theme");

  const hostKey = randomBytes(24).toString("base64url");
  const hostKeyHash = sha256(hostKey);
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = makeCode();
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO games (code, kind, puzzle_set_id, host_key_hash, theme, mode) VALUES ($1, 'spin', $2, $3, $4, $5)
       ON CONFLICT (code) DO NOTHING RETURNING id`,
      [code, setId, hostKeyHash, theme, mode],
    );
    if (rows[0]) {
      const game = freshGame(rows[0].id, code, hostKeyHash, set.title, set.puzzles, theme, mode);
      if (mode === "teams") {
        const n = Math.min(Math.max(options.teamCount ?? 2, 2), MAX_TEAMS);
        for (let i = 0; i < n; i++) await addTeam(game);
      }
      games.set(code, game);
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
    mode: SpinMode;
  }>(
    "SELECT id, puzzle_set_id, host_key_hash, theme, started, spin_round, mode FROM games WHERE code = $1 AND kind = 'spin'",
    [code],
  );
  const row = rows[0];
  if (!row) return null;
  const set = await loadPuzzleSet(row.puzzle_set_id);
  if (!set) return null;
  const game = freshGame(row.id, code, row.host_key_hash, set.title, set.puzzles, row.theme, row.mode === "teams" ? "teams" : "single");
  const teams = await pool.query<SpinTeam>(
    "SELECT id, name, score AS total, position FROM game_teams WHERE game_id = $1 ORDER BY position",
    [row.id],
  );
  for (const t of teams.rows) game.teams.set(t.id, t);
  const players = await pool.query<{ id: string; name: string; score: number; team_id: string | null }>(
    "SELECT id, name, score, team_id FROM game_players WHERE game_id = $1 ORDER BY joined_at",
    [row.id],
  );
  for (const p of players.rows) {
    game.players.set(p.id, { id: p.id, name: p.name, total: p.score, connected: false, teamId: p.team_id });
    game.order.push(p.id);
  }
  // Resume between puzzles: a puzzle that was interrupted is played again.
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

// ---------------------------------------------------------------- contestants

type Contestant = { id: string; name: string; total: number; memberIds: string[]; teamIndex: number };

const sortedTeams = (game: SpinGame) => [...game.teams.values()].sort((a, b) => a.position - b.position);

/** Players in single mode, teams in team mode (in turn order). */
export function contestants(game: SpinGame): Contestant[] {
  if (game.mode === "single") {
    return game.order.map((id) => {
      const p = game.players.get(id)!;
      return { id, name: p.name, total: p.total, memberIds: [id], teamIndex: -1 };
    });
  }
  return sortedTeams(game).map((t, i) => ({
    id: t.id,
    name: t.name,
    total: t.total,
    memberIds: game.order.filter((id) => game.players.get(id)?.teamId === t.id),
    teamIndex: i,
  }));
}

/** The contestant a player acts for, or null (a player without a team). */
function contestantOf(game: SpinGame, playerId: string): string | null {
  const p = game.players.get(playerId);
  if (!p) return null;
  if (game.mode === "single") return p.id;
  return p.teamId && game.teams.has(p.teamId) ? p.teamId : null;
}

function contestantName(game: SpinGame, id: string | null | undefined): string {
  if (!id) return "?";
  return (game.mode === "single" ? game.players.get(id)?.name : game.teams.get(id)?.name) ?? "?";
}

/** "Ana", or "Red Team (Ana)" when a teammate acted. */
function actorLabel(game: SpinGame, contestantId: string, playerId: string | null) {
  const name = contestantName(game, contestantId);
  if (game.mode === "single" || !playerId) return name;
  return `${name} (${game.players.get(playerId)?.name ?? "?"})`;
}

function bank(game: SpinGame, contestantId: string, delta: number) {
  if (game.mode === "teams") {
    const t = game.teams.get(contestantId);
    if (!t) throw new GameError("Unknown team");
    t.total += delta;
    save(game, "team total", "UPDATE game_teams SET score = $1 WHERE id = $2", [t.total, t.id]);
    return;
  }
  const p = game.players.get(contestantId);
  if (!p) throw new GameError("Unknown player");
  p.total += delta;
  save(game, "total", "UPDATE game_players SET score = $1 WHERE id = $2", [p.total, p.id]);
}

/** Contestants who can take a turn: in team mode, teams with at least one player. */
function playable(game: SpinGame) {
  return contestants(game).filter((c) => c.memberIds.length > 0);
}

const isOnline = (game: SpinGame, c: Contestant) => c.memberIds.some((id) => game.players.get(id)?.connected);

// ---------------------------------------------------------------- players & teams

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
  // In team mode, new players pick (or start) a team right after joining.
  const player: SpinPlayer = { id: randomUUID(), name, total: 0, connected: true, teamId: null };
  await write(game, "add player", "INSERT INTO game_players (id, game_id, name) VALUES ($1, $2, $3)", [player.id, game.id, name]);
  game.players.set(player.id, player);
  game.order.push(player.id);
  return player;
}

export function setSpinConnected(game: SpinGame, playerId: string, connected: boolean) {
  const p = game.players.get(playerId);
  if (p) p.connected = connected;
}

async function addTeam(game: SpinGame, name?: string): Promise<SpinTeam> {
  if (game.teams.size >= MAX_TEAMS) throw new GameError(`At most ${MAX_TEAMS} teams`);
  const used = new Set([...game.teams.values()].map((t) => t.name.toLowerCase()));
  const fallback = TEAM_NAMES.map((c) => `${c} Team`).find((n) => !used.has(n.toLowerCase())) ?? `Team ${game.teams.size + 1}`;
  const finalName = name?.trim() || fallback;
  if (used.has(finalName.toLowerCase())) throw new GameError("Another team already has that name");
  const position = Math.max(-1, ...[...game.teams.values()].map((t) => t.position)) + 1;
  const team: SpinTeam = { id: randomUUID(), name: finalName, total: 0, position };
  await write(game, "add team", "INSERT INTO game_teams (id, game_id, name, position) VALUES ($1, $2, $3, $4)", [team.id, game.id, team.name, position]);
  game.teams.set(team.id, team);
  return team;
}

function smallestTeam(game: SpinGame): SpinTeam | undefined {
  const counts = new Map<string, number>();
  for (const p of game.players.values()) if (p.teamId) counts.set(p.teamId, (counts.get(p.teamId) ?? 0) + 1);
  return sortedTeams(game).sort((a, b) => (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0) || a.position - b.position)[0];
}

const savePlayerTeam = (game: SpinGame, p: SpinPlayer) =>
  save(game, "player team", "UPDATE game_players SET team_id = $1 WHERE id = $2", [p.teamId, p.id]);

function requireLobby(game: SpinGame, what: string) {
  if (game.phase !== "lobby") throw new GameError(`${what} can't change once the game has started`);
}

/** Host: single or team play. Lobby only. */
export async function setSpinMode(game: SpinGame, mode: SpinMode) {
  requireLobby(game, "The mode");
  if (game.mode === mode) return;
  game.mode = mode;
  await write(game, "mode", "UPDATE games SET mode = $1 WHERE id = $2", [mode, game.id]);
  if (mode === "teams") while (game.teams.size < 2) await addTeam(game);
}

export async function spinCreateTeam(game: SpinGame, name?: string) {
  if (game.mode !== "teams") throw new GameError("Switch to team mode first");
  requireLobby(game, "Teams");
  await addTeam(game, name);
}

/** Player: start a new team (lobby only) and join it. */
export async function spinCreateTeamAndJoin(game: SpinGame, playerId: string, name: string) {
  if (game.mode !== "teams") throw new GameError("This game isn't in team mode");
  if (game.phase !== "lobby") throw new GameError("New teams can't be started once the game is underway. Join one instead.");
  const p = game.players.get(playerId);
  if (!p) throw new GameError("Unknown player");
  if (!name.trim()) throw new GameError("Give your team a name");
  p.teamId = (await addTeam(game, name)).id;
  savePlayerTeam(game, p);
}

export async function spinRenameTeam(game: SpinGame, teamId: string, name: string) {
  const team = game.teams.get(teamId);
  if (!team) throw new GameError("Unknown team");
  const clean = name.trim();
  if (!clean) throw new GameError("Team name can't be empty");
  if ([...game.teams.values()].some((t) => t.id !== teamId && t.name.toLowerCase() === clean.toLowerCase())) {
    throw new GameError("Another team already has that name");
  }
  team.name = clean;
  await write(game, "rename team", "UPDATE game_teams SET name = $1 WHERE id = $2", [clean, teamId]);
}

/** Host: delete a team (lobby only); its players move to the smallest remaining team. */
export async function spinRemoveTeam(game: SpinGame, teamId: string) {
  if (!game.teams.has(teamId)) throw new GameError("Unknown team");
  requireLobby(game, "Teams");
  if (game.teams.size <= 2) throw new GameError("Team mode needs at least 2 teams");
  game.teams.delete(teamId);
  await write(game, "remove team", "DELETE FROM game_teams WHERE id = $1", [teamId]);
  for (const p of game.players.values()) {
    if (p.teamId === teamId) {
      p.teamId = smallestTeam(game)!.id;
      savePlayerTeam(game, p);
    }
  }
}

/**
 * Put a player on a team (the player, or the host). Someone without a team can
 * join any time; switching waits until no team is mid-turn (lobby or between turns).
 */
export function spinSetPlayerTeam(game: SpinGame, playerId: string, teamId: string) {
  if (game.mode !== "teams") throw new GameError("This game isn't in team mode");
  const p = game.players.get(playerId);
  if (!p) throw new GameError("Unknown player");
  if (!game.teams.has(teamId)) throw new GameError("Unknown team");
  const r = game.round;
  const busy = game.phase === "playing" && r && r.phase !== "solved" && r.phase !== "turn";
  if (p.teamId && busy) throw new GameError("Teams can only change between turns");
  p.teamId = teamId;
  savePlayerTeam(game, p);
}

// ---------------------------------------------------------------- helpers

function event(game: SpinGame, text: string, tone: "good" | "bad" | "info") {
  game.event = { seq: (game.event?.seq ?? 0) + 1, text, tone };
}

function requireRound(game: SpinGame, ...phases: Round["phase"][]): Round {
  const r = game.round;
  if (game.phase !== "playing" || !r) throw new GameError("No puzzle is in play");
  if (!phases.includes(r.phase)) throw new GameError("Not right now");
  return r;
}

/** The round, if it's this player's (or their team's) turn in one of these phases. */
function requireTurn(game: SpinGame, playerId: string, ...phases: Round["phase"][]): Round {
  const r = requireRound(game, ...phases);
  const mine = contestantOf(game, playerId);
  if (!mine) throw new GameError("Pick a team first");
  if (r.turnId !== mine) throw new GameError(`It's ${contestantName(game, r.turnId)}'s turn`);
  r.actorId = playerId;
  return r;
}

const count = (r: Round, letter: string) => [...r.puzzle.phrase].filter((c) => c === letter).length;
const consonantsLeft = (r: Round) => [...new Set(lettersOnly(r.puzzle.phrase))].some((c) => !VOWELS.has(c) && !r.called.has(c));
const vowelsLeft = (r: Round) => [...new Set(lettersOnly(r.puzzle.phrase))].some((c) => VOWELS.has(c) && !r.called.has(c));

/** Pass the turn to the next contestant, preferring one with someone connected. */
function nextTurn(game: SpinGame, r: Round) {
  const list = playable(game);
  if (list.length) {
    const i = Math.max(0, list.findIndex((c) => c.id === r.turnId));
    for (let step = 1; step <= list.length; step++) {
      const c = list[(i + step) % list.length];
      if (isOnline(game, c) || step === list.length) {
        r.turnId = c.id;
        break;
      }
    }
  }
  r.phase = "turn";
  r.actorId = null;
  r.spin = null;
  r.value = 0;
}

/** Remember that a puzzle is finished, so after a restart the game moves on. */
const saveProgress = (game: SpinGame) =>
  save(game, "progress", "UPDATE games SET spin_round = $1 WHERE id = $2", [game.nextIndex, game.id]);

// ---------------------------------------------------------------- host actions

export async function startSpinGame(game: SpinGame) {
  if (game.phase !== "lobby") throw new GameError("The game has already started");
  if (game.players.size === 0) throw new GameError("Wait for at least one player to join");
  if (playable(game).length === 0) throw new GameError("Nobody is on a team yet");
  game.phase = "playing";
  await write(game, "start", "UPDATE games SET started = true WHERE id = $1", [game.id]);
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
  const list = playable(game);
  if (!list.length) throw new GameError("Nobody is on a team yet");
  const index = game.nextIndex;
  game.nextIndex = index + 1;
  const starter = list[game.starterIndex % list.length];
  game.starterIndex++;
  game.round = {
    index,
    puzzle: game.puzzles[index],
    called: new Set(),
    scores: new Map(),
    turnId: starter.id,
    actorId: null,
    phase: "turn",
    spin: null,
    value: 0,
    winnerId: null,
  };
  event(game, `Puzzle ${index + 1}: ${game.round.puzzle.category}. ${starter.name} goes first!`, "info");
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

/** Host: move on to the next player or team. */
export function skipTurn(game: SpinGame) {
  const r = requireRound(game, "turn", "guess", "vowel", "solving");
  event(game, `${contestantName(game, r.turnId)}'s turn was skipped.`, "info");
  nextTurn(game, r);
}

/** Host: they said the right answer without pressing Solve. */
export function hostAcceptSolve(game: SpinGame) {
  const r = requireRound(game, "turn", "guess", "vowel", "solving");
  win(game, r);
}

/** Host: adjust a player's (single) or team's (teams) banked total. */
export function adjustTotal(game: SpinGame, contestantId: string, delta: number) {
  bank(game, contestantId, delta);
}

export async function setSpinTheme(game: SpinGame, theme: string) {
  if (!(THEME_IDS as readonly string[]).includes(theme)) throw new GameError("Unknown theme");
  game.theme = theme;
  await write(game, "theme", "UPDATE games SET theme = $1 WHERE id = $2", [theme, game.id]);
}

// ---------------------------------------------------------------- turns

/**
 * Spin the wheel (any member of the team whose turn it is). The landing wedge
 * is picked here; screens animate to it. Returns the spin's sequence number and
 * end time so the caller can apply the result (finishSpin) when it stops.
 */
export function spinWheel(game: SpinGame, playerId: string): { seq: number; endsAt: number } {
  const r = requireTurn(game, playerId, "turn");
  if (!consonantsLeft(r)) throw new GameError("No consonants left: buy a vowel or solve");
  const seq = ++game.spinSeq;
  r.spin = { seq, wedge: randomInt(WEDGES.length), endsAt: Date.now() + SPIN_MS };
  r.phase = "spinning";
  event(game, `${actorLabel(game, r.turnId, playerId)} is spinning…`, "info");
  return { seq, endsAt: r.spin.endsAt };
}

/** The wheel has stopped: apply what it landed on. Returns true if anything changed. */
export function finishSpin(game: SpinGame, seq: number): boolean {
  const r = game.round;
  if (game.phase !== "playing" || !r || r.phase !== "spinning" || r.spin?.seq !== seq) return false;
  const wedge = WEDGES[r.spin.wedge];
  const who = contestantName(game, r.turnId);
  if (wedge.kind === "cash") {
    r.phase = "guess";
    r.value = wedge.value;
    event(game, `${who} landed on ${wedge.value.toLocaleString("en-US")}! Call a consonant.`, "info");
  } else if (wedge.kind === "bust") {
    r.scores.set(r.turnId, 0);
    event(game, `💥 Bust! ${who} loses this puzzle's money.`, "bad");
    nextTurn(game, r);
  } else {
    event(game, `⏭ Skip! ${who} loses the turn.`, "bad");
    nextTurn(game, r);
  }
  return true;
}

// Phones only pick an action. Letters and answers are said out loud; the host enters them.

/** Wants to buy a vowel; they then say which one and the host enters it. */
export function requestVowel(game: SpinGame, playerId: string) {
  const r = requireTurn(game, playerId, "turn");
  if (!vowelsLeft(r)) throw new GameError("There are no vowels left to buy");
  const money = r.scores.get(r.turnId) ?? 0;
  if (money < VOWEL_COST) throw new GameError(`A vowel costs ${VOWEL_COST}; you have ${money} this puzzle`);
  r.phase = "vowel";
  event(game, `${actorLabel(game, r.turnId, playerId)} is buying a vowel…`, "info");
}

/** Wants to solve; they say the answer out loud and the host judges it. */
export function requestSolve(game: SpinGame, playerId: string) {
  const r = requireTurn(game, playerId, "turn");
  r.phase = "solving";
  event(game, `${actorLabel(game, r.turnId, playerId)} is solving…`, "info");
}

/** Host: enter the letter they said (a consonant after a spin, a vowel when buying one). */
export function hostLetter(game: SpinGame, raw: string) {
  const r = requireRound(game, "guess", "vowel");
  const letter = raw.toUpperCase();
  if (letter.length !== 1 || !isLetter(letter)) throw new GameError("Pick a letter");
  const buying = r.phase === "vowel";
  if (buying && !VOWELS.has(letter)) throw new GameError("They're buying a vowel: A, E, I, O or U");
  if (!buying && VOWELS.has(letter)) throw new GameError("That's a vowel: after a spin they call a consonant");
  if (r.called.has(letter)) throw new GameError(`${letter} has already been called`);
  const id = r.turnId;
  const who = contestantName(game, id);
  r.called.add(letter);
  const n = count(r, letter);
  const plural = `${letter}${n === 1 ? "" : "'s"}`;
  if (buying) {
    r.scores.set(id, (r.scores.get(id) ?? 0) - VOWEL_COST);
    if (n > 0) {
      event(game, `${who} bought ${n === 1 ? "an" : n} ${plural}!`, "good");
      r.phase = "turn";
    } else {
      event(game, `No ${letter}'s. Next ${game.mode === "teams" ? "team" : "player"}!`, "bad");
      nextTurn(game, r);
    }
    return;
  }
  if (n > 0) {
    const earned = r.value * n;
    r.scores.set(id, (r.scores.get(id) ?? 0) + earned);
    event(game, `${n === 1 ? "There's 1" : `There are ${n}`} ${plural}! ${who} +${earned.toLocaleString("en-US")}`, "good");
    r.phase = "turn";
    r.value = 0;
    r.spin = null;
  } else {
    event(game, `No ${letter}'s. Next ${game.mode === "teams" ? "team" : "player"}!`, "bad");
    nextTurn(game, r);
  }
}

/** Host: was the spoken answer right? Right banks the money; wrong passes the turn. */
export function hostSolveResult(game: SpinGame, correct: boolean) {
  const r = requireRound(game, "solving");
  if (correct) return win(game, r);
  event(game, `That's not it, ${contestantName(game, r.turnId)}. Next ${game.mode === "teams" ? "team" : "player"}!`, "bad");
  nextTurn(game, r);
}

/** Host: back out of buying a vowel or solving (tapped by mistake); same turn, nothing charged. */
export function hostCancel(game: SpinGame) {
  const r = requireRound(game, "vowel", "solving");
  r.phase = "turn";
  event(game, `Back to ${contestantName(game, r.turnId)}: spin, buy a vowel, or solve.`, "info");
}

/** The contestant whose turn it is solved it: bank this puzzle's money (at least the minimum). */
function win(game: SpinGame, r: Round) {
  const id = r.turnId;
  const banked = Math.max(r.scores.get(id) ?? 0, SOLVE_MINIMUM);
  bank(game, id, banked);
  for (const c of lettersOnly(r.puzzle.phrase)) r.called.add(c);
  r.phase = "solved";
  r.spin = null;
  r.winnerId = id;
  saveProgress(game);
  event(game, `🎉 ${actorLabel(game, id, r.actorId)} solved it! +${banked.toLocaleString("en-US")}`, "good");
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
    mode: game.mode,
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
      return { id, name: p.name, connected: p.connected, teamId: p.teamId };
    }),
    /** Who holds money and takes turns: players (single) or teams (teams). */
    contestants: contestants(game).map((c) => ({ ...c, round: r?.scores.get(c.id) ?? 0 })),
    round: r
      ? {
          index: r.index,
          category: r.puzzle.category,
          // Hidden letters are "_"; spaces and punctuation always show.
          board: [...r.puzzle.phrase].map((c) => (isLetter(c) && !r.called.has(c) ? "_" : c)).join(""),
          ...(role === "host" || solved ? { answer: r.puzzle.phrase } : {}),
          called: [...r.called].sort(),
          phase: r.phase,
          turnId: r.turnId,
          actorName: r.actorId ? game.players.get(r.actorId)?.name ?? null : null,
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
    ...(role === "player" && viewerId ? { you: { playerId: viewerId, contestantId: contestantOf(game, viewerId) } } : {}),
  };
}
export type SpinView = ReturnType<typeof spinView>;
