import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { loadBoard } from "./boards.js";
import { pool } from "./db.js";
import type {
  Board,
  Clue,
  GameOptionsView,
  Contestant,
  FinalStage,
  FinalView,
  GameView,
  Mode,
  Phase,
  Player,
  Role,
  Team,
} from "./types.js";

/** How long contestants have to type a final round answer. */
export const FINAL_ANSWER_MS = 30_000;
/** Answers that arrive just after the deadline (network lag) still count. */
const FINAL_GRACE_MS = 1_500;

export const MAX_TEAMS = 8;
// Default team names, in order. Colours on screen follow the same order.
const TEAM_NAMES = ["Red", "Blue", "Green", "Gold", "Purple", "Orange", "Pink", "Teal"];

/** All final round maps are keyed by contestant id (player id or team id). */
type FinalState = {
  stage: FinalStage;
  /** Contestants taking part (had points when the round started), lowest score first. */
  order: string[];
  wagers: Map<string, number>;
  responses: Map<string, string>;
  /** Which player last set the wager / answer (matters in team mode). */
  wagerBy: Map<string, string>;
  responseBy: Map<string, string>;
  deadline: number | null;
  revealed: Set<string>;
  judged: Map<string, boolean>;
};

export type GameState = {
  id: number;
  code: string;
  hostKeyHash: string;
  board: Board;
  mode: Mode;
  players: Map<string, Player>;
  teams: Map<string, Team>;
  used: Set<number>;
  phase: Phase;
  activeClueId: number | null;
  /** Contestant ids, in buzz order. */
  buzzOrder: string[];
  /** Contestant id -> player id that pressed the buzzer. */
  buzzedBy: Map<string, string>;
  /** Contestant ids locked out of the current clue. */
  locked: Set<string>;
  buzzersOpen: boolean;
  final: FinalState | null;
  /** Tail of this game's database write queue (see write()). */
  writes: Promise<void>;
  options: GameOptionsView;
  /** Host's countdown for the open clue. */
  timer: { endsAt: number; durationMs: number; expired: boolean } | null;
  /** The host pressed Start game (before that, everyone's in the lobby). */
  started: boolean;
  /** Most recent wrong answer, for the big screen's feedback. */
  lastWrong: { seq: number; contestantId: string; name: string; value: number } | null;
  /** Buzzers stay locked until this time after a clue opens (see buzzDelaySeconds). */
  buzzLock: { until: number; durationMs: number } | null;
};

/** Clue timer lengths in seconds; 0 means no timer (the host's Start timer button is hidden). */
export const TIMER_CHOICES = [0, 5, 10, 15, 20, 30, 45, 60] as const;
/** Seconds buzzers stay locked after a clue opens, so the host can read it; 0 = off. */
export const BUZZ_DELAY_CHOICES = [0, 2, 3, 4, 5] as const;
/** Must match the ids in client/src/lib/themes.ts. */
export const THEME_IDS = [
  "classic",
  "thanksgiving",
  "christmas",
  "winter",
  "birthday",
  "halloween",
  "newyear",
  "valentines",
  "stpatricks",
] as const;

export class GameError extends Error {}

/** Live games are kept in memory and rehydrated from Postgres after a restart. */
const games = new Map<string, GameState>();
const loading = new Map<string, Promise<GameState | null>>();

// No I or O, so codes are easy to read aloud and type.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";

function makeCode(): string {
  const bytes = randomBytes(4);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function logDbError(action: string) {
  return (err: unknown) => console.error(`[db] ${action} failed`, err);
}

/**
 * Run a database write for this game after all earlier ones have finished.
 * Game state changes in memory immediately; writes are queued so they reach
 * Postgres in the same order (otherwise two quick changes, like switching
 * teams twice, could land out of order and the older value would stick).
 * Rejects if this write fails; the queue carries on either way.
 */
function write(game: GameState, label: string, sql: string, params: unknown[]): Promise<void> {
  const run = game.writes.then(() => pool.query(sql, params)).then(() => undefined);
  game.writes = run.catch(logDbError(label));
  return run;
}

/** Queue a write without waiting for it (failures are logged). */
function save(game: GameState, label: string, sql: string, params: unknown[]) {
  write(game, label, sql, params).catch(() => {});
}

export type GameOptions = { mode: Mode; teamCount: number; theme?: string };

export async function createGame(
  boardId: number,
  options: GameOptions = { mode: "single", teamCount: 2 },
): Promise<{ code: string; hostKey: string }> {
  const board = await loadBoard(boardId);
  if (!board) throw new GameError("Board not found");
  if (board.categories.length === 0) throw new GameError("Board has no categories");

  const hostKey = randomBytes(24).toString("base64url");
  const hostKeyHash = sha256(hostKey);
  const theme = options.theme ?? "classic";
  if (!(THEME_IDS as readonly string[]).includes(theme)) throw new GameError("Unknown theme");

  for (let attempt = 0; attempt < 10; attempt++) {
    const code = makeCode();
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO games (code, board_id, host_key_hash, mode, theme) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO NOTHING RETURNING id`,
      [code, boardId, hostKeyHash, options.mode, theme],
    );
    if (rows[0]) {
      const state = freshState(rows[0].id, code, hostKeyHash, board, options.mode);
      state.options.theme = theme;
      if (options.mode === "teams") {
        for (let i = 0; i < Math.min(Math.max(options.teamCount, 2), MAX_TEAMS); i++) await addTeam(state);
      }
      games.set(code, state);
      return { code, hostKey };
    }
  }
  throw new Error("Could not allocate a game code");
}

function freshState(id: number, code: string, hostKeyHash: string, board: Board, mode: Mode): GameState {
  return {
    id,
    code,
    hostKeyHash,
    board,
    mode,
    players: new Map(),
    teams: new Map(),
    used: new Set(),
    phase: "board",
    activeClueId: null,
    buzzOrder: [],
    buzzedBy: new Map(),
    locked: new Set(),
    buzzersOpen: false,
    final: null,
    writes: Promise.resolve(),
    options: { hideQuestions: false, timerSeconds: 10, buzzDelaySeconds: 3, theme: "classic" },
    timer: null,
    started: false,
    lastWrong: null,
    buzzLock: null,
  };
}

export async function getGame(code: string): Promise<GameState | null> {
  const cached = games.get(code);
  if (cached) return cached;
  let pending = loading.get(code);
  if (!pending) {
    pending = loadGame(code).finally(() => loading.delete(code));
    loading.set(code, pending);
  }
  return pending;
}

async function loadGame(code: string): Promise<GameState | null> {
  const { rows } = await pool.query<{
    id: number;
    board_id: number;
    host_key_hash: string;
    mode: Mode;
    hide_questions: boolean;
    timer_seconds: number;
    buzz_delay_seconds: number;
    theme: string;
    started: boolean;
  }>(
    "SELECT id, board_id, host_key_hash, mode, hide_questions, timer_seconds, buzz_delay_seconds, theme, started FROM games WHERE code = $1 AND kind = 'trivia'",
    [code],
  );
  const row = rows[0];
  if (!row) return null;
  const board = await loadBoard(row.board_id);
  if (!board) return null;

  const state = freshState(row.id, code, row.host_key_hash, board, row.mode === "teams" ? "teams" : "single");
  state.options = {
    hideQuestions: row.hide_questions,
    timerSeconds: row.timer_seconds,
    buzzDelaySeconds: row.buzz_delay_seconds,
    theme: row.theme,
  };
  state.started = row.started;
  const teams = await pool.query<Team>(
    "SELECT id, name, score, position FROM game_teams WHERE game_id = $1 ORDER BY position",
    [row.id],
  );
  for (const t of teams.rows) state.teams.set(t.id, t);
  const players = await pool.query<{ id: string; name: string; score: number; team_id: string | null }>(
    "SELECT id, name, score, team_id FROM game_players WHERE game_id = $1 ORDER BY joined_at",
    [row.id],
  );
  for (const p of players.rows) {
    state.players.set(p.id, { id: p.id, name: p.name, score: p.score, teamId: p.team_id, connected: false });
  }
  const used = await pool.query<{ clue_id: number }>(
    "SELECT clue_id FROM game_used_clues WHERE game_id = $1",
    [row.id],
  );
  for (const u of used.rows) state.used.add(u.clue_id);

  games.set(code, state);
  return state;
}

export function verifyHost(game: GameState, hostKey: string): boolean {
  const a = Buffer.from(sha256(hostKey));
  const b = Buffer.from(game.hostKeyHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

function findClue(game: GameState, clueId: number): { clue: Clue; categoryTitle: string } | null {
  for (const cat of game.board.categories) {
    const clue = cat.clues.find((c) => c.id === clueId);
    if (clue) return { clue, categoryTitle: cat.title };
  }
  return null;
}

/** Mode and teams are locked once the first clue has been opened. */
/**
 * Whether the host has started the game. Before that it's a lobby: players
 * join and pick teams, the big screen shows the join QR, and no clue can be
 * opened. Mode and teams lock once it starts. (Games from before the Start
 * button existed count as started once a clue has been played.)
 */
export function hasStarted(game: GameState): boolean {
  return game.started || game.used.size > 0 || game.phase !== "board";
}

/** Host: leave the lobby and begin play. */
export async function startGame(game: GameState) {
  if (hasStarted(game)) throw new GameError("The game has already started");
  if (game.players.size === 0) throw new GameError("Wait for at least one player to join");
  game.started = true;
  await write(game, "start game", "UPDATE games SET started = true WHERE id = $1", [game.id]);
}

// ---------------------------------------------------------------- contestants

function sortedTeams(game: GameState): Team[] {
  return [...game.teams.values()].sort((a, b) => a.position - b.position);
}

/** Players in single mode, teams in team mode. */
export function contestants(game: GameState): Contestant[] {
  if (game.mode === "single") {
    return [...game.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      memberIds: [p.id],
      teamIndex: -1,
    }));
  }
  return sortedTeams(game).map((t, i) => ({
    id: t.id,
    name: t.name,
    score: t.score,
    memberIds: [...game.players.values()].filter((p) => p.teamId === t.id).map((p) => p.id),
    teamIndex: i,
  }));
}

/** The contestant a player plays for, or null (e.g. a player without a team). */
export function contestantOf(game: GameState, playerId: string): string | null {
  const p = game.players.get(playerId);
  if (!p) return null;
  if (game.mode === "single") return p.id;
  return p.teamId && game.teams.has(p.teamId) ? p.teamId : null;
}

function contestantName(game: GameState, id: string): string {
  return (game.mode === "single" ? game.players.get(id)?.name : game.teams.get(id)?.name) ?? "?";
}

function contestantScore(game: GameState, id: string): number {
  return (game.mode === "single" ? game.players.get(id)?.score : game.teams.get(id)?.score) ?? 0;
}

function addScore(game: GameState, contestantId: string, delta: number) {
  if (game.mode === "teams") {
    const t = game.teams.get(contestantId);
    if (!t) throw new GameError("Unknown team");
    t.score += delta;
    save(game, "team score update", "UPDATE game_teams SET score = $1 WHERE id = $2", [t.score, t.id]);
    return;
  }
  const p = game.players.get(contestantId);
  if (!p) throw new GameError("Unknown player");
  p.score += delta;
  save(game, "score update", "UPDATE game_players SET score = $1 WHERE id = $2", [p.score, p.id]);
}

// ---------------------------------------------------------------- views

/**
 * `viewerId` personalises a player's view: which side they're on, and their
 * own side's final round wager and answer.
 */
export function viewFor(game: GameState, role: Role, viewerId?: string): GameView {
  const found = game.activeClueId === null ? null : findClue(game, game.activeClueId);
  const showAnswer = role === "host" || game.phase === "answer";
  // Buzzer-only mode: players don't get the clue text until the answer is revealed.
  // The big screen always shows the question: "hide questions" only affects phones.
  const showQuestion = role !== "player" || !game.options.hideQuestions || game.phase === "answer";
  const viewerContestant = viewerId ? contestantOf(game, viewerId) : null;
  return {
    code: game.code,
    role,
    mode: game.mode,
    started: hasStarted(game),
    boardTitle: game.board.title,
    categories: game.board.categories.map((cat) => ({
      id: cat.id,
      title: cat.title,
      clues: cat.clues.map((c) => ({ id: c.id, value: c.value, used: game.used.has(c.id) })),
    })),
    players: [...game.players.values()],
    contestants: contestants(game),
    phase: game.phase,
    active: found
      ? {
          clueId: found.clue.id,
          categoryTitle: found.categoryTitle,
          value: found.clue.value,
          ...(showQuestion ? { question: found.clue.question } : {}),
          ...(showAnswer ? { answer: found.clue.answer } : {}),
        }
      : null,
    buzzOrder: game.buzzOrder,
    buzzedBy: Object.fromEntries(
      [...game.buzzedBy].map(([cid, pid]) => [cid, game.players.get(pid)?.name ?? "?"]),
    ),
    locked: [...game.locked],
    buzzersOpen: game.buzzersOpen,
    timer: game.timer
      ? {
          remainingMs: Math.max(0, game.timer.endsAt - Date.now()),
          durationMs: game.timer.durationMs,
          expired: game.timer.expired,
        }
      : null,
    options: { ...game.options },
    lastWrong: game.lastWrong,
    buzzLock: game.buzzLock
      ? { remainingMs: Math.max(0, game.buzzLock.until - Date.now()), durationMs: game.buzzLock.durationMs }
      : null,
    hasFinal: !!game.board.final,
    final: game.phase === "final" ? finalViewFor(game, role, viewerContestant) : null,
    ...(role === "player" && viewerId ? { you: { playerId: viewerId, contestantId: viewerContestant } } : {}),
  };
}

/**
 * What each side may see of the final round. Players never see other sides'
 * wagers or answers until the host reveals them, nor the correct answer until
 * the round is over. They do see their own side's entries (so teammates stay
 * in sync).
 */
function finalViewFor(game: GameState, role: Role, viewerContestant: string | null): FinalView | null {
  const f = game.final;
  const clue = game.board.final;
  if (!f || !clue) return null;
  const isHost = role === "host";
  const pastWager = f.stage !== "wager";
  const nameOf = (pid: string | undefined) => (pid ? game.players.get(pid)?.name : undefined);
  const mine =
    !isHost && viewerContestant && f.order.includes(viewerContestant)
      ? {
          wager: f.wagerBy.has(viewerContestant) ? f.wagers.get(viewerContestant) : undefined,
          wagerBy: nameOf(f.wagerBy.get(viewerContestant)),
          response: f.responses.get(viewerContestant),
          responseBy: nameOf(f.responseBy.get(viewerContestant)),
        }
      : undefined;
  return {
    stage: f.stage,
    category: clue.category,
    ...(pastWager ? { question: clue.question } : {}),
    ...(isHost || f.stage === "done" ? { answer: clue.answer } : {}),
    remainingMs: f.stage === "answer" && f.deadline ? Math.max(0, f.deadline - Date.now()) : null,
    durationMs: FINAL_ANSWER_MS,
    participants: f.order.map((id) => {
      const revealed = f.revealed.has(id);
      // "wagered" means someone chose a wager, not the automatic 0 added when the question is shown.
      const showWager = (isHost && f.wagers.has(id)) || revealed;
      const showResponse = (isHost && (f.stage === "reveal" || f.stage === "done")) || revealed;
      return {
        contestantId: id,
        name: contestantName(game, id),
        wagered: f.wagerBy.has(id),
        answered: f.responses.has(id),
        revealed,
        ...(showWager ? { wager: f.wagers.get(id) ?? 0 } : {}),
        ...(showResponse ? { response: f.responses.get(id) ?? "" } : {}),
        correct: f.judged.has(id) ? f.judged.get(id)! : null,
      };
    }),
    ...(mine ? { mine } : {}),
  };
}

// ---------------------------------------------------------------- players

export async function joinPlayer(game: GameState, name: string, playerId?: string): Promise<Player> {
  if (playerId) {
    const existing = game.players.get(playerId);
    if (existing) {
      existing.connected = true;
      return existing;
    }
  }
  const taken = [...game.players.values()].some(
    (p) => p.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken) throw new GameError("That name is already taken in this game");

  // In team mode, new players pick (or start) a team right after joining.
  const player: Player = { id: randomUUID(), name, score: 0, connected: true, teamId: null };
  await write(game, "add player", "INSERT INTO game_players (id, game_id, name) VALUES ($1, $2, $3)", [
    player.id,
    game.id,
    name,
  ]);
  game.players.set(player.id, player);
  return player;
}

export function setConnected(game: GameState, playerId: string, connected: boolean) {
  const p = game.players.get(playerId);
  if (p) p.connected = connected;
}

// ---------------------------------------------------------------- teams & mode

function smallestTeam(game: GameState): Team | undefined {
  const counts = new Map<string, number>();
  for (const p of game.players.values()) if (p.teamId) counts.set(p.teamId, (counts.get(p.teamId) ?? 0) + 1);
  return sortedTeams(game).sort((a, b) => (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0) || a.position - b.position)[0];
}

async function addTeam(game: GameState, name?: string): Promise<Team> {
  if (game.teams.size >= MAX_TEAMS) throw new GameError(`At most ${MAX_TEAMS} teams`);
  const usedNames = new Set([...game.teams.values()].map((t) => t.name.toLowerCase()));
  const defaultName =
    TEAM_NAMES.map((c) => `${c} Team`).find((n) => !usedNames.has(n.toLowerCase())) ?? `Team ${game.teams.size + 1}`;
  const finalName = name?.trim() || defaultName;
  if (usedNames.has(finalName.toLowerCase())) throw new GameError("Another team already has that name");
  const position = Math.max(-1, ...[...game.teams.values()].map((t) => t.position)) + 1;
  const team: Team = { id: randomUUID(), name: finalName, score: 0, position };
  await write(game, "add team", "INSERT INTO game_teams (id, game_id, name, position) VALUES ($1, $2, $3, $4)", [
    team.id,
    game.id,
    team.name,
    position,
  ]);
  game.teams.set(team.id, team);
  return team;
}

function savePlayerTeam(game: GameState, player: Player) {
  save(game, "player team update", "UPDATE game_players SET team_id = $1 WHERE id = $2", [player.teamId, player.id]);
}

/** Host: switch between single and team play. Only before the first clue. */
export async function setMode(game: GameState, mode: Mode) {
  if (hasStarted(game)) throw new GameError("The mode can't change once the game has started");
  if (game.mode === mode) return;
  game.mode = mode;
  await write(game, "set mode", "UPDATE games SET mode = $1 WHERE id = $2", [mode, game.id]);
  if (mode === "teams") {
    // Players who aren't on a team yet will be asked to pick one.
    while (game.teams.size < 2) await addTeam(game);
  }
}

export async function createTeam(game: GameState, name?: string) {
  if (game.mode !== "teams") throw new GameError("Switch to team mode first");
  if (hasStarted(game)) throw new GameError("Teams can't be added once the game has started");
  await addTeam(game, name);
}

/** Player: start a new team (before the first clue) and join it. */
export async function createTeamAndJoin(game: GameState, playerId: string, name: string) {
  if (game.mode !== "teams") throw new GameError("This game isn't in team mode");
  if (hasStarted(game)) throw new GameError("New teams can't be started once the game is underway. Join one instead.");
  const player = game.players.get(playerId);
  if (!player) throw new GameError("Unknown player");
  if (!name.trim()) throw new GameError("Give your team a name");
  const team = await addTeam(game, name);
  player.teamId = team.id;
  savePlayerTeam(game, player);
}

export async function renameTeam(game: GameState, teamId: string, name: string) {
  const team = game.teams.get(teamId);
  if (!team) throw new GameError("Unknown team");
  const clean = name.trim();
  if (!clean) throw new GameError("Team name can't be empty");
  const clash = [...game.teams.values()].some((t) => t.id !== teamId && t.name.toLowerCase() === clean.toLowerCase());
  if (clash) throw new GameError("Another team already has that name");
  team.name = clean;
  await write(game, "rename team", "UPDATE game_teams SET name = $1 WHERE id = $2", [clean, teamId]);
}

/** Host: delete a team. Its players move to the smallest remaining team. */
export async function removeTeam(game: GameState, teamId: string) {
  if (!game.teams.has(teamId)) throw new GameError("Unknown team");
  if (hasStarted(game)) throw new GameError("Teams can't be removed once the game has started");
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
 * Move a player to a team (the player themselves, or the host). Only between
 * clues, so nobody can hop teams to buzz again on the same clue.
 */
export function setPlayerTeam(game: GameState, playerId: string, teamId: string) {
  if (game.mode !== "teams") throw new GameError("This game isn't in team mode");
  const player = game.players.get(playerId);
  if (!player) throw new GameError("Unknown player");
  // Someone without a team (a late arrival) can join at any time; switching
  // waits until the board is showing.
  if (player.teamId && game.phase !== "board") throw new GameError("Teams can only change between clues");
  if (!game.teams.has(teamId)) throw new GameError("Unknown team");
  player.teamId = teamId;
  savePlayerTeam(game, player);
}

// ---------------------------------------------------------------- host actions

/**
 * Host: open a clue. If a buzzer delay is set, buzzers stay locked for that
 * long so the host can read the clue first; returns when the lock ends (the
 * caller schedules releaseBuzzLock), or null if buzzers open straight away.
 */
export function openClue(game: GameState, clueId: number): number | null {
  if (!hasStarted(game)) throw new GameError("Press Start game first");
  if (game.phase !== "board") throw new GameError("Close the current clue first");
  if (!findClue(game, clueId)) throw new GameError("Unknown clue");
  if (game.used.has(clueId)) throw new GameError("That clue was already played");
  game.phase = "clue";
  game.activeClueId = clueId;
  game.buzzOrder = [];
  game.buzzedBy = new Map();
  game.locked = new Set();
  game.timer = null;
  const delayMs = game.options.buzzDelaySeconds * 1000;
  if (delayMs > 0) {
    game.buzzersOpen = false;
    game.buzzLock = { until: Date.now() + delayMs, durationMs: delayMs };
    return game.buzzLock.until;
  }
  game.buzzersOpen = true;
  game.buzzLock = null;
  return null;
}

/**
 * Open the buzzers once the delay is over (or now, when the host skips it).
 * With `until`, it only acts if that same lock is still in place (a new clue
 * or a skip may have replaced it). Returns true if anything changed.
 */
export function releaseBuzzLock(game: GameState, until?: number): boolean {
  if (!game.buzzLock || game.phase !== "clue") return false;
  if (until !== undefined && game.buzzLock.until !== until) return false;
  game.buzzLock = null;
  game.buzzersOpen = true;
  return true;
}

/**
 * Judge the contestant at the front of the buzz queue. After a wrong answer
 * the clue timer restarts automatically (unless it's turned off), giving the
 * next in line or everyone else a fresh countdown. Returns the new timer's end
 * time so the caller can schedule its expiry, or null if none was started.
 */
export function judge(game: GameState, correct: boolean): number | null {
  if (game.phase !== "clue" || game.activeClueId === null) throw new GameError("No clue is open");
  const contestantId = game.buzzOrder[0];
  if (!contestantId) throw new GameError("Nobody has buzzed in");
  const { clue } = findClue(game, game.activeClueId)!;

  if (correct) {
    addScore(game, contestantId, clue.value);
    revealAnswer(game);
    return null;
  }
  addScore(game, contestantId, -clue.value);
  game.locked.add(contestantId);
  game.buzzOrder = game.buzzOrder.slice(1);
  // Tells the big screen to show "wrong" feedback (seq changes every time).
  game.lastWrong = {
    seq: (game.lastWrong?.seq ?? 0) + 1,
    contestantId,
    name: contestantName(game, contestantId),
    value: clue.value,
  };
  return game.options.timerSeconds > 0 ? startTimer(game) : null;
}

export function revealAnswer(game: GameState) {
  if (game.phase !== "clue") throw new GameError("No clue is open");
  game.phase = "answer";
  game.buzzersOpen = false;
  game.timer = null;
  game.buzzLock = null;
}

export function closeClue(game: GameState) {
  if (game.activeClueId === null) throw new GameError("No clue is open");
  const clueId = game.activeClueId;
  game.used.add(clueId);
  save(game, "mark clue used", "INSERT INTO game_used_clues (game_id, clue_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
    game.id,
    clueId,
  ]);
  game.phase = "board";
  game.activeClueId = null;
  game.buzzOrder = [];
  game.buzzedBy = new Map();
  game.locked = new Set();
  game.buzzersOpen = false;
  game.timer = null;
  game.buzzLock = null;
}

export function adjustScore(game: GameState, contestantId: string, delta: number) {
  addScore(game, contestantId, delta);
}

export function resetBoard(game: GameState) {
  game.used.clear();
  game.final = null;
  game.phase = "board";
  game.activeClueId = null;
  game.buzzOrder = [];
  game.buzzedBy = new Map();
  game.locked = new Set();
  game.buzzersOpen = false;
  game.timer = null;
  game.buzzLock = null;
  save(game, "reset board", "DELETE FROM game_used_clues WHERE game_id = $1", [game.id]);
}

// ---------------------------------------------------------------- timer & options

/**
 * Host: start (or restart) the countdown on the open clue. Restarting reopens
 * buzzers for anyone not locked out. Returns the end time, so the caller can
 * schedule expireTimer().
 */
export function startTimer(game: GameState): number {
  if (game.phase !== "clue") throw new GameError("Open a clue first");
  if (game.options.timerSeconds === 0) throw new GameError("The clue timer is turned off in Options");
  const durationMs = game.options.timerSeconds * 1000;
  game.timer = { endsAt: Date.now() + durationMs, durationMs, expired: false };
  // Starting the timer also ends any read-the-clue lock.
  game.buzzLock = null;
  game.buzzersOpen = true;
  return game.timer.endsAt;
}

/** Host: cancel the countdown. Buzzers stay as they are. */
export function stopTimer(game: GameState) {
  game.timer = null;
}

/**
 * Time's up: close the buzzers. Ignored if the timer was stopped or restarted
 * since (endsAt no longer matches). Returns true if anything changed.
 */
export function expireTimer(game: GameState, endsAt: number): boolean {
  if (!game.timer || game.timer.endsAt !== endsAt || game.timer.expired) return false;
  game.timer.expired = true;
  game.buzzersOpen = false;
  return true;
}

/** Host: change options. Takes effect immediately, mid-game included. */
export async function setOptions(game: GameState, changes: Partial<GameOptionsView>) {
  if (changes.timerSeconds !== undefined && !(TIMER_CHOICES as readonly number[]).includes(changes.timerSeconds)) {
    throw new GameError("Pick one of the listed timer lengths");
  }
  if (
    changes.buzzDelaySeconds !== undefined &&
    !(BUZZ_DELAY_CHOICES as readonly number[]).includes(changes.buzzDelaySeconds)
  ) {
    throw new GameError("Pick one of the listed buzzer delays");
  }
  if (changes.theme !== undefined && !(THEME_IDS as readonly string[]).includes(changes.theme)) {
    throw new GameError("Unknown theme");
  }
  game.options = { ...game.options, ...changes };
  // Turning the timer off cancels one that's running.
  if (game.options.timerSeconds === 0) game.timer = null;
  await write(
    game,
    "set options",
    "UPDATE games SET hide_questions = $1, timer_seconds = $2, buzz_delay_seconds = $3, theme = $4 WHERE id = $5",
    [game.options.hideQuestions, game.options.timerSeconds, game.options.buzzDelaySeconds, game.options.theme, game.id],
  );
}

// ---------------------------------------------------------------- player actions

/**
 * Returns true if the buzz was accepted. In team mode any member's buzz
 * queues the whole team; later buzzes from teammates are ignored.
 */
export function buzz(game: GameState, playerId: string): boolean {
  if (!game.buzzersOpen) return false;
  const contestantId = contestantOf(game, playerId);
  if (!contestantId) return false;
  if (game.locked.has(contestantId) || game.buzzOrder.includes(contestantId)) return false;
  game.buzzOrder = [...game.buzzOrder, contestantId];
  game.buzzedBy.set(contestantId, playerId);
  return true;
}

// ---------------------------------------------------------------- final round

function requireFinal(game: GameState, stage: FinalStage): FinalState {
  if (game.phase !== "final" || !game.final) throw new GameError("The final round hasn't started");
  if (game.final.stage !== stage) throw new GameError(`The final round isn't in the ${stage} stage`);
  return game.final;
}

/** The contestant a player acts for in the final round. */
function finalContestant(game: GameState, f: FinalState, playerId: string, verb: string): string {
  const id = contestantOf(game, playerId);
  if (!id || !f.order.includes(id)) {
    throw new GameError(
      game.mode === "teams" ? `Your team needs points to ${verb} in the final round` : `You need points to ${verb} in the final round`,
    );
  }
  return id;
}

/** Host: begin the final round. Contestants with points take part; everyone else watches. */
export function startFinal(game: GameState) {
  if (!game.board.final) throw new GameError("This board has no final round. Add one in the board editor.");
  if (game.phase !== "board") throw new GameError("Close the current clue first");
  const order = contestants(game)
    .filter((c) => c.score > 0)
    .sort((a, b) => a.score - b.score)
    .map((c) => c.id);
  if (order.length === 0) throw new GameError("Nobody has points to wager yet");
  game.phase = "final";
  game.final = {
    stage: "wager",
    order,
    wagers: new Map(),
    responses: new Map(),
    wagerBy: new Map(),
    responseBy: new Map(),
    deadline: null,
    revealed: new Set(),
    judged: new Map(),
  };
}

/** Host: leave the final round (e.g. started by mistake). Scores already judged stay. */
export function cancelFinal(game: GameState) {
  if (game.phase !== "final") throw new GameError("The final round hasn't started");
  game.phase = "board";
  game.final = null;
}

/** Bet between 0 and your side's score. Any teammate can set or change it until the question is shown. */
export function submitWager(game: GameState, playerId: string, amount: number) {
  const f = requireFinal(game, "wager");
  const id = finalContestant(game, f, playerId, "wager");
  const score = contestantScore(game, id);
  if (!Number.isInteger(amount) || amount < 0 || amount > score) {
    throw new GameError(`Wager must be a whole number from 0 to ${score}`);
  }
  f.wagers.set(id, amount);
  f.wagerBy.set(id, playerId);
}

/** Host: show the question and start the answer timer. Anyone who didn't wager bets 0. */
export function revealFinalQuestion(game: GameState): number {
  const f = requireFinal(game, "wager");
  for (const id of f.order) if (!f.wagers.has(id)) f.wagers.set(id, 0);
  f.stage = "answer";
  f.deadline = Date.now() + FINAL_ANSWER_MS;
  return f.deadline;
}

/** Type an answer for your side. Any teammate can change it until time runs out. */
export function submitFinalResponse(game: GameState, playerId: string, response: string) {
  const f = requireFinal(game, "answer");
  const id = finalContestant(game, f, playerId, "answer");
  if (f.deadline && Date.now() > f.deadline + FINAL_GRACE_MS) throw new GameError("Time's up");
  f.responses.set(id, response.trim().slice(0, 200));
  f.responseBy.set(id, playerId);
}

/** Host (or the timer): stop taking answers and move to the reveal. */
export function lockFinalResponses(game: GameState) {
  const f = requireFinal(game, "answer");
  f.stage = "reveal";
  f.deadline = null;
}

/** Host: show one contestant's answer and wager to everyone. */
export function revealFinalResponse(game: GameState, contestantId: string) {
  const f = requireFinal(game, "reveal");
  if (!f.order.includes(contestantId)) throw new GameError("They aren't in the final round");
  f.revealed.add(contestantId);
}

/** Host: mark a revealed answer right (+wager) or wrong (-wager). */
export function judgeFinal(game: GameState, contestantId: string, correct: boolean) {
  const f = requireFinal(game, "reveal");
  if (!f.revealed.has(contestantId)) throw new GameError("Reveal that answer first");
  if (f.judged.has(contestantId)) throw new GameError("That answer was already judged");
  const wager = f.wagers.get(contestantId) ?? 0;
  f.judged.set(contestantId, correct);
  addScore(game, contestantId, correct ? wager : -wager);
}

/** Host: show final standings. Every answer must be revealed and judged first. */
export function finishFinal(game: GameState) {
  const f = requireFinal(game, "reveal");
  const pending = f.order.filter((id) => !f.judged.has(id));
  if (pending.length) {
    const names = pending.map((id) => contestantName(game, id)).join(", ");
    throw new GameError(`Judge every answer first (still waiting on ${names})`);
  }
  f.stage = "done";
}
