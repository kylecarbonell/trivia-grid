import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { pool } from "./db.js";
import { BUZZ_DELAY_CHOICES, GameError, MAX_TEAMS, THEME_IDS, TIMER_CHOICES } from "./game.js";
import { loadSurveySet, type SurveyQuestion } from "./surveys.js";

/**
 * Top Answers: a survey board game. Each question has hidden survey answers
 * worth points. A face-off (first to buzz) decides who controls the question;
 * the controller plays it (or passes it) and keeps naming answers until the
 * board is cleared or they get three strikes, and then someone else can steal
 * the pot with one answer. Answers are said out loud and the host taps them.
 *
 * Like the other games, turns and scores belong to a "contestant": a player in
 * single mode, a team in team mode (teammates share one buzzer and one score).
 *
 * Live state is in memory; the game row, players, teams and scores are saved,
 * so after a server restart the game resumes between questions.
 */

export const MAX_STRIKES = 3;
/** Bonus round: reach this many points over both turns and the points are doubled. */
export const BONUS_TARGET = 200;
/** Seconds on the clock for the first and second bonus turns (when the answer timer is on). */
export const BONUS_SECONDS = [20, 25] as const;
const TEAM_NAMES = ["Red", "Blue", "Green", "Gold", "Purple", "Orange", "Pink", "Teal"];

// ---------------------------------------------------------------- state

export type SurveyMode = "single" | "teams";

type SurveyPlayer = { id: string; name: string; score: number; connected: boolean; teamId: string | null };
type SurveyTeam = { id: string; name: string; score: number; position: number };

export type SurveyOptions = {
  theme: string;
  /** Phones show only the buzzer, not the question, until the round is over. */
  hideQuestions: boolean;
  /** Answer timer the host can start; 0 = no timer. */
  timerSeconds: number;
  /** Buzzers stay locked this long after a question appears, so the host can read it. */
  buzzDelaySeconds: number;
  /** The last two questions are worth double and triple. */
  rampUp: boolean;
};

type Stage =
  /** First to buzz answers; the better of the first two answers wins control. */
  | "faceoff"
  /** Face-off winner chooses to play the question or pass it. */
  | "decide"
  /** The controller names answers until the board is clear or they have 3 strikes. */
  | "play"
  /** After 3 strikes: one answer from someone else to steal the pot. */
  | "steal"
  /** Points banked; the host can show the answers nobody found. */
  | "over";

type Round = {
  index: number;
  question: SurveyQuestion;
  multiplier: number;
  /** Answer index -> whether it counted toward the pot (false: shown after the round). */
  revealed: Map<number, boolean>;
  stage: Stage;
  buzzersOpen: boolean;
  buzzLock: { until: number; durationMs: number } | null;
  /** Contestant ids in buzz order (face-off, or the steal when 3+ are playing). */
  buzzOrder: string[];
  /** Contestant id -> player who pressed the buzzer. */
  buzzedBy: Map<string, string>;
  /** Face-off answers so far: which answer they found, or null for a miss. */
  attempts: { contestantId: string; answer: number | null }[];
  controlId: string | null;
  strikes: number;
  stealId: string | null;
  timer: { endsAt: number; durationMs: number; expired: boolean } | null;
  winnerId: string | null;
  banked: number;
};

/** One bonus answer: which survey answer it matched (null = no match). */
type BonusResult = { answer: number | null; entered: boolean; revealed: boolean };

/**
 * Bonus round: one contestant, two turns (two players, or one player twice).
 * Each turn answers the same 5 questions against the clock; the host taps the
 * matching survey answer. The answers are revealed one by one after each turn,
 * and a second-turn answer that repeats the first turn's must be changed.
 */
type Bonus = {
  /** setup: host picks who plays · turn: answering · reveal: flipping the answers · between: second player gets ready · done */
  stage: "setup" | "turn" | "reveal" | "between" | "done";
  contestantId: string;
  playerIds: [string, string];
  turn: 0 | 1;
  /** Question being answered (during a turn). */
  current: number;
  results: [BonusResult[], BonusResult[]];
  timer: { endsAt: number; durationMs: number; expired: boolean } | null;
  won: boolean;
  banked: number;
};

export type SurveyGame = {
  id: number;
  code: string;
  hostKeyHash: string;
  setTitle: string;
  questions: SurveyQuestion[];
  /** Bonus round questions (5, or none if the set has no bonus round). */
  bonusQuestions: SurveyQuestion[];
  mode: SurveyMode;
  players: Map<string, SurveyPlayer>;
  order: string[];
  teams: Map<string, SurveyTeam>;
  phase: "lobby" | "playing" | "bonus" | "done";
  round: Round | null;
  bonus: Bonus | null;
  /** The bonus round has been played (it's played once per game). */
  bonusDone: boolean;
  nextIndex: number;
  options: SurveyOptions;
  event: { seq: number; text: string; tone: "good" | "bad" | "info" } | null;
  /** Changes on every strike so screens can play the big X. */
  strike: { seq: number; count: number } | null;
  writes: Promise<void>;
};

const games = new Map<string, SurveyGame>();
const loading = new Map<string, Promise<SurveyGame | null>>();

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const makeCode = () => Array.from(randomBytes(4), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");

/** Database writes for a game run in order (see the same pattern in game.ts). */
function write(game: SurveyGame, label: string, sql: string, params: unknown[]): Promise<void> {
  const run = game.writes.then(() => pool.query(sql, params)).then(() => undefined);
  game.writes = run.catch((err) => console.error(`[db] survey ${label} failed`, err));
  return run;
}
const save = (game: SurveyGame, label: string, sql: string, params: unknown[]) =>
  void write(game, label, sql, params).catch(() => {});

const DEFAULT_OPTIONS: SurveyOptions = { theme: "classic", hideQuestions: false, timerSeconds: 10, buzzDelaySeconds: 3, rampUp: false };

function freshGame(
  id: number,
  code: string,
  hostKeyHash: string,
  setTitle: string,
  questions: SurveyQuestion[],
  bonusQuestions: SurveyQuestion[],
  mode: SurveyMode,
  options: SurveyOptions,
): SurveyGame {
  return {
    id,
    code,
    hostKeyHash,
    setTitle,
    questions,
    bonusQuestions,
    mode,
    players: new Map(),
    order: [],
    teams: new Map(),
    phase: "lobby",
    round: null,
    bonus: null,
    bonusDone: false,
    nextIndex: 0,
    options,
    event: null,
    strike: null,
    writes: Promise.resolve(),
  };
}

export type SurveyGameOptions = { theme?: string; mode?: SurveyMode; teamCount?: number };

export async function createSurveyGame(setId: number, opts: SurveyGameOptions = {}): Promise<{ code: string; hostKey: string }> {
  const theme = opts.theme ?? "classic";
  const mode = opts.mode ?? "single";
  const set = await loadSurveySet(setId);
  if (!set) throw new GameError("Survey set not found");
  if (set.questions.length === 0) throw new GameError("That survey set is empty");
  if (!(THEME_IDS as readonly string[]).includes(theme)) throw new GameError("Unknown theme");
  const options = { ...DEFAULT_OPTIONS, theme };

  const hostKey = randomBytes(24).toString("base64url");
  const hostKeyHash = sha256(hostKey);
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = makeCode();
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO games (code, kind, survey_set_id, host_key_hash, theme, mode, hide_questions, timer_seconds, buzz_delay_seconds, survey_ramp)
       VALUES ($1, 'survey', $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (code) DO NOTHING RETURNING id`,
      [code, setId, hostKeyHash, theme, mode, options.hideQuestions, options.timerSeconds, options.buzzDelaySeconds, options.rampUp],
    );
    if (rows[0]) {
      const game = freshGame(rows[0].id, code, hostKeyHash, set.title, set.questions, set.bonus, mode, options);
      if (mode === "teams") {
        const n = Math.min(Math.max(opts.teamCount ?? 2, 2), MAX_TEAMS);
        for (let i = 0; i < n; i++) await addTeam(game);
      }
      games.set(code, game);
      return { code, hostKey };
    }
  }
  throw new Error("Could not allocate a game code");
}

export async function getSurveyGame(code: string): Promise<SurveyGame | null> {
  const cached = games.get(code);
  if (cached) return cached;
  let pending = loading.get(code);
  if (!pending) {
    pending = loadSurveyGame(code).finally(() => loading.delete(code));
    loading.set(code, pending);
  }
  return pending;
}

async function loadSurveyGame(code: string): Promise<SurveyGame | null> {
  const { rows } = await pool.query<{
    id: number;
    survey_set_id: number;
    host_key_hash: string;
    theme: string;
    started: boolean;
    survey_round: number;
    mode: SurveyMode;
    hide_questions: boolean;
    timer_seconds: number;
    buzz_delay_seconds: number;
    survey_ramp: boolean;
    survey_bonus_done: boolean;
  }>(
    `SELECT id, survey_set_id, host_key_hash, theme, started, survey_round, mode, hide_questions, timer_seconds,
            buzz_delay_seconds, survey_ramp, survey_bonus_done
       FROM games WHERE code = $1 AND kind = 'survey'`,
    [code],
  );
  const row = rows[0];
  if (!row) return null;
  const set = await loadSurveySet(row.survey_set_id);
  if (!set) return null;
  const options: SurveyOptions = {
    theme: row.theme,
    hideQuestions: row.hide_questions,
    timerSeconds: row.timer_seconds,
    buzzDelaySeconds: row.buzz_delay_seconds,
    rampUp: row.survey_ramp,
  };
  const game = freshGame(row.id, code, row.host_key_hash, set.title, set.questions, set.bonus, row.mode === "teams" ? "teams" : "single", options);
  game.bonusDone = row.survey_bonus_done;
  const teams = await pool.query<SurveyTeam>("SELECT id, name, score, position FROM game_teams WHERE game_id = $1 ORDER BY position", [row.id]);
  for (const t of teams.rows) game.teams.set(t.id, t);
  const players = await pool.query<{ id: string; name: string; score: number; team_id: string | null }>(
    "SELECT id, name, score, team_id FROM game_players WHERE game_id = $1 ORDER BY joined_at",
    [row.id],
  );
  for (const p of players.rows) {
    game.players.set(p.id, { id: p.id, name: p.name, score: p.score, connected: false, teamId: p.team_id });
    game.order.push(p.id);
  }
  // Resume between questions: a question that was interrupted is played again.
  game.nextIndex = row.survey_round;
  if (row.started) game.phase = row.survey_round >= set.questions.length ? "done" : "playing";
  games.set(code, game);
  return game;
}

export function verifySurveyHost(game: SurveyGame, hostKey: string): boolean {
  const a = Buffer.from(sha256(hostKey));
  const b = Buffer.from(game.hostKeyHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------- contestants

type Contestant = { id: string; name: string; score: number; memberIds: string[]; teamIndex: number };

const sortedTeams = (game: SurveyGame) => [...game.teams.values()].sort((a, b) => a.position - b.position);

export function contestants(game: SurveyGame): Contestant[] {
  if (game.mode === "single") {
    return game.order.map((id) => {
      const p = game.players.get(id)!;
      return { id, name: p.name, score: p.score, memberIds: [id], teamIndex: -1 };
    });
  }
  return sortedTeams(game).map((t, i) => ({
    id: t.id,
    name: t.name,
    score: t.score,
    memberIds: game.order.filter((id) => game.players.get(id)?.teamId === t.id),
    teamIndex: i,
  }));
}

function contestantOf(game: SurveyGame, playerId: string): string | null {
  const p = game.players.get(playerId);
  if (!p) return null;
  if (game.mode === "single") return p.id;
  return p.teamId && game.teams.has(p.teamId) ? p.teamId : null;
}

function contestantName(game: SurveyGame, id: string | null | undefined): string {
  if (!id) return "?";
  return (game.mode === "single" ? game.players.get(id)?.name : game.teams.get(id)?.name) ?? "?";
}

/** Contestants who can play: in team mode, teams with at least one player. */
const playable = (game: SurveyGame) => contestants(game).filter((c) => c.memberIds.length > 0);

function addScore(game: SurveyGame, contestantId: string, delta: number) {
  if (game.mode === "teams") {
    const t = game.teams.get(contestantId);
    if (!t) throw new GameError("Unknown team");
    t.score += delta;
    save(game, "team score", "UPDATE game_teams SET score = $1 WHERE id = $2", [t.score, t.id]);
    return;
  }
  const p = game.players.get(contestantId);
  if (!p) throw new GameError("Unknown player");
  p.score += delta;
  save(game, "score", "UPDATE game_players SET score = $1 WHERE id = $2", [p.score, p.id]);
}

// ---------------------------------------------------------------- players & teams

export async function joinSurveyPlayer(game: SurveyGame, name: string, playerId?: string): Promise<SurveyPlayer> {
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
  const player: SurveyPlayer = { id: randomUUID(), name, score: 0, connected: true, teamId: null };
  await write(game, "add player", "INSERT INTO game_players (id, game_id, name) VALUES ($1, $2, $3)", [player.id, game.id, name]);
  game.players.set(player.id, player);
  game.order.push(player.id);
  return player;
}

export function setSurveyConnected(game: SurveyGame, playerId: string, connected: boolean) {
  const p = game.players.get(playerId);
  if (p) p.connected = connected;
}

async function addTeam(game: SurveyGame, name?: string): Promise<SurveyTeam> {
  if (game.teams.size >= MAX_TEAMS) throw new GameError(`At most ${MAX_TEAMS} teams`);
  const used = new Set([...game.teams.values()].map((t) => t.name.toLowerCase()));
  const fallback = TEAM_NAMES.map((c) => `${c} Team`).find((n) => !used.has(n.toLowerCase())) ?? `Team ${game.teams.size + 1}`;
  const finalName = name?.trim() || fallback;
  if (used.has(finalName.toLowerCase())) throw new GameError("Another team already has that name");
  const position = Math.max(-1, ...[...game.teams.values()].map((t) => t.position)) + 1;
  const team: SurveyTeam = { id: randomUUID(), name: finalName, score: 0, position };
  await write(game, "add team", "INSERT INTO game_teams (id, game_id, name, position) VALUES ($1, $2, $3, $4)", [team.id, game.id, team.name, position]);
  game.teams.set(team.id, team);
  return team;
}

function smallestTeam(game: SurveyGame): SurveyTeam | undefined {
  const counts = new Map<string, number>();
  for (const p of game.players.values()) if (p.teamId) counts.set(p.teamId, (counts.get(p.teamId) ?? 0) + 1);
  return sortedTeams(game).sort((a, b) => (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0) || a.position - b.position)[0];
}

const savePlayerTeam = (game: SurveyGame, p: SurveyPlayer) =>
  save(game, "player team", "UPDATE game_players SET team_id = $1 WHERE id = $2", [p.teamId, p.id]);

function requireLobby(game: SurveyGame, what: string) {
  if (game.phase !== "lobby") throw new GameError(`${what} can't change once the game has started`);
}

export async function setSurveyMode(game: SurveyGame, mode: SurveyMode) {
  requireLobby(game, "The mode");
  if (game.mode === mode) return;
  game.mode = mode;
  await write(game, "mode", "UPDATE games SET mode = $1 WHERE id = $2", [mode, game.id]);
  if (mode === "teams") while (game.teams.size < 2) await addTeam(game);
}

export async function surveyCreateTeam(game: SurveyGame, name?: string) {
  if (game.mode !== "teams") throw new GameError("Switch to team mode first");
  requireLobby(game, "Teams");
  await addTeam(game, name);
}

export async function surveyCreateTeamAndJoin(game: SurveyGame, playerId: string, name: string) {
  if (game.mode !== "teams") throw new GameError("This game isn't in team mode");
  if (game.phase !== "lobby") throw new GameError("New teams can't be started once the game is underway. Join one instead.");
  const p = game.players.get(playerId);
  if (!p) throw new GameError("Unknown player");
  if (!name.trim()) throw new GameError("Give your team a name");
  p.teamId = (await addTeam(game, name)).id;
  savePlayerTeam(game, p);
}

export async function surveyRenameTeam(game: SurveyGame, teamId: string, name: string) {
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

export async function surveyRemoveTeam(game: SurveyGame, teamId: string) {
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
 * join any time; switching waits until between questions, so nobody can hop
 * teams to buzz twice.
 */
export function surveySetPlayerTeam(game: SurveyGame, playerId: string, teamId: string) {
  if (game.mode !== "teams") throw new GameError("This game isn't in team mode");
  const p = game.players.get(playerId);
  if (!p) throw new GameError("Unknown player");
  if (!game.teams.has(teamId)) throw new GameError("Unknown team");
  const busy = game.phase === "playing" && game.round && game.round.stage !== "over";
  if (p.teamId && busy) throw new GameError("Teams can only change between questions");
  p.teamId = teamId;
  savePlayerTeam(game, p);
}

// ---------------------------------------------------------------- helpers

function event(game: SurveyGame, text: string, tone: "good" | "bad" | "info") {
  game.event = { seq: (game.event?.seq ?? 0) + 1, text, tone };
}

function requireRound(game: SurveyGame, ...stages: Stage[]): Round {
  const r = game.round;
  if (game.phase !== "playing" || !r) throw new GameError("No question is in play");
  if (!stages.includes(r.stage)) throw new GameError("Not right now");
  return r;
}

/** Last question x3, the one before x2, when ramp-up is on (and there are at least 3). */
export function multiplierFor(index: number, count: number, rampUp: boolean): number {
  if (!rampUp || count < 3) return 1;
  if (index === count - 1) return 3;
  if (index === count - 2) return 2;
  return 1;
}

/** Points on the board so far this question (already multiplied). */
function pot(r: Round): number {
  let sum = 0;
  for (const [i, counted] of r.revealed) if (counted) sum += r.question.answers[i].points;
  return sum * r.multiplier;
}

const allFound = (r: Round) => r.revealed.size >= r.question.answers.length;

/** The face-off contestant who should answer now: first in the buzz queue who hasn't. */
function faceoffAnswerer(r: Round): string | null {
  return r.buzzOrder.find((id) => !r.attempts.some((a) => a.contestantId === id)) ?? null;
}

/** Who is answering right now, if anyone. */
function answeringId(r: Round): string | null {
  if (r.stage === "faceoff") return faceoffAnswerer(r);
  if (r.stage === "decide" || r.stage === "play") return r.controlId;
  if (r.stage === "steal") return r.stealId;
  return null;
}

function revealAnswer(r: Round, index: number, counted: boolean) {
  if (!Number.isInteger(index) || index < 0 || index >= r.question.answers.length) throw new GameError("Unknown answer");
  if (r.revealed.has(index)) throw new GameError("That answer is already on the board");
  r.revealed.set(index, counted);
}

function strikeFx(game: SurveyGame, count: number) {
  game.strike = { seq: (game.strike?.seq ?? 0) + 1, count };
}

/** Restart the answer timer if it's on. Returns its end time, or null. */
function autoTimer(game: SurveyGame, r: Round): number | null {
  if (game.options.timerSeconds === 0) return null;
  const durationMs = game.options.timerSeconds * 1000;
  r.timer = { endsAt: Date.now() + durationMs, durationMs, expired: false };
  return r.timer.endsAt;
}

/** Lock the buzzers for the read-the-question delay; returns when it ends (or null if off). */
function lockBuzzers(game: SurveyGame, r: Round): number | null {
  r.buzzOrder = [];
  r.buzzedBy = new Map();
  const delayMs = game.options.buzzDelaySeconds * 1000;
  if (delayMs > 0) {
    r.buzzersOpen = false;
    r.buzzLock = { until: Date.now() + delayMs, durationMs: delayMs };
    return r.buzzLock.until;
  }
  r.buzzersOpen = true;
  r.buzzLock = null;
  return null;
}

/** Bank the pot and end the question. */
function finish(game: SurveyGame, r: Round, winnerId: string | null) {
  const amount = winnerId ? pot(r) : 0;
  if (winnerId && amount) addScore(game, winnerId, amount);
  r.stage = "over";
  r.winnerId = winnerId;
  r.banked = amount;
  r.buzzersOpen = false;
  r.buzzLock = null;
  r.timer = null;
  saveProgress(game);
}

const saveProgress = (game: SurveyGame) =>
  save(game, "progress", "UPDATE games SET survey_round = $1 WHERE id = $2", [game.nextIndex, game.id]);

const fmt = (n: number) => n.toLocaleString("en-US");

// ---------------------------------------------------------------- host: flow

export async function startSurveyGame(game: SurveyGame): Promise<number | null> {
  if (game.phase !== "lobby") throw new GameError("The game has already started");
  if (game.players.size === 0) throw new GameError("Wait for at least one player to join");
  if (playable(game).length === 0) throw new GameError("Nobody is on a team yet");
  game.phase = "playing";
  await write(game, "start", "UPDATE games SET started = true WHERE id = $1", [game.id]);
  return startRound(game);
}

/**
 * Host: bring up the next question (or the final standings after the last).
 * Returns when the read-the-question buzzer lock ends, or null.
 */
export function nextQuestion(game: SurveyGame): number | null {
  if (game.phase === "bonus") {
    // After the bonus round: final standings.
    if (game.bonus?.stage !== "done") throw new GameError("Finish the bonus round first");
    game.phase = "done";
    game.bonus = null;
    return null;
  }
  if (game.phase !== "playing") throw new GameError("The game isn't in progress");
  if (game.round && game.round.stage !== "over") throw new GameError("Finish this question first (or end it)");
  if (game.nextIndex >= game.questions.length) {
    game.phase = "done";
    game.round = null;
    event(game, "That's the game!", "info");
    return null;
  }
  return startRound(game);
}

function startRound(game: SurveyGame): number | null {
  if (!playable(game).length) throw new GameError("Nobody is on a team yet");
  const index = game.nextIndex;
  game.nextIndex = index + 1;
  const multiplier = multiplierFor(index, game.questions.length, game.options.rampUp);
  game.round = {
    index,
    question: game.questions[index],
    multiplier,
    revealed: new Map(),
    stage: "faceoff",
    buzzersOpen: false,
    buzzLock: null,
    buzzOrder: [],
    buzzedBy: new Map(),
    attempts: [],
    controlId: null,
    strikes: 0,
    stealId: null,
    timer: null,
    winnerId: null,
    banked: 0,
  };
  game.strike = null;
  const bonus = multiplier > 1 ? ` ${multiplier === 2 ? "Double" : "Triple"} points!` : "";
  event(game, `Question ${index + 1}: face-off! Buzz in when the buzzers open.${bonus}`, "info");
  return lockBuzzers(game, game.round);
}

/** The read-the-question lock is over (or the host skipped it). With `until`, only that lock. */
export function releaseSurveyLock(game: SurveyGame, until?: number): boolean {
  const r = game.round;
  if (!r || !r.buzzLock) return false;
  if (until !== undefined && r.buzzLock.until !== until) return false;
  r.buzzLock = null;
  r.buzzersOpen = true;
  return true;
}

/**
 * Host: the person answering said this answer (index on the board). Returns a
 * timer end time to schedule if the answer timer restarted.
 */
export function hostAnswer(game: SurveyGame, index: number): number | null {
  const r = requireRound(game, "faceoff", "play", "steal", "over");
  if (r.stage === "over") {
    // After the question: show an answer nobody found (no points).
    revealAnswer(r, index, false);
    return null;
  }
  if (r.stage === "faceoff") {
    const who = faceoffAnswerer(r);
    if (!who) throw new GameError("Nobody has buzzed in yet");
    revealAnswer(r, index, true);
    r.attempts.push({ contestantId: who, answer: index });
    r.timer = null;
    const pts = r.question.answers[index].points;
    event(game, `${contestantName(game, who)}: "${r.question.answers[index].text}" is on the board! (${pts})`, "good");
    resolveFaceoff(game, r);
    return null;
  }
  if (r.stage === "play") {
    revealAnswer(r, index, true);
    const a = r.question.answers[index];
    if (allFound(r)) {
      const id = r.controlId!;
      finish(game, r, id);
      event(game, `🎉 ${contestantName(game, id)} cleared the board! +${fmt(r.banked)}`, "good");
      return null;
    }
    event(game, `"${a.text}" is up there! (${a.points})`, "good");
    return autoTimer(game, r);
  }
  // steal: a right answer takes the pot
  const stealer = r.stealId;
  if (!stealer) throw new GameError("Nobody is stealing yet");
  revealAnswer(r, index, true);
  finish(game, r, stealer);
  event(game, `💰 ${contestantName(game, stealer)} stole it with "${r.question.answers[index].text}"! +${fmt(r.banked)}`, "good");
  return null;
}

/** Host: not on the board. Returns a timer end time to schedule, or null. */
export function hostStrike(game: SurveyGame): number | null {
  const r = requireRound(game, "faceoff", "play", "steal");
  if (r.stage === "faceoff") {
    const who = faceoffAnswerer(r);
    if (!who) throw new GameError("Nobody has buzzed in yet");
    r.attempts.push({ contestantId: who, answer: null });
    r.timer = null;
    strikeFx(game, 1);
    event(game, `✕ Not on the board, ${contestantName(game, who)}.`, "bad");
    resolveFaceoff(game, r);
    return null;
  }
  if (r.stage === "play") {
    r.strikes++;
    strikeFx(game, r.strikes);
    if (r.strikes < MAX_STRIKES) {
      event(game, `✕ Strike ${r.strikes}!`, "bad");
      return autoTimer(game, r);
    }
    r.timer = null;
    beginSteal(game, r);
    return null;
  }
  // steal missed: the controller keeps the pot
  strikeFx(game, 1);
  const control = r.controlId!;
  finish(game, r, control);
  event(game, `The steal fails! ${contestantName(game, control)} banks ${fmt(r.banked)}.`, "info");
  return null;
}

/** Work out the face-off after an answer (or miss). */
function resolveFaceoff(game: SurveyGame, r: Round) {
  const hits = r.attempts.filter((a) => a.answer !== null) as { contestantId: string; answer: number }[];
  const onlyOne = playable(game).length === 1;
  // The #1 answer, or a lone contestant: control straight away.
  const first = r.attempts[0];
  if (r.attempts.length === 1 && (first.answer === 0 || onlyOne)) return giveControl(game, r, first.contestantId);
  if (onlyOne && hits.length) return giveControl(game, r, hits[0].contestantId);
  if (r.attempts.length < 2) {
    // Wait for (or move on to) the next buzzer from another side.
    r.buzzersOpen = true;
    return;
  }
  if (hits.length) {
    // The better (higher-ranked) answer wins.
    const best = hits.reduce((a, b) => (b.answer < a.answer ? b : a));
    return giveControl(game, r, best.contestantId);
  }
  // Two misses: everyone can buzz again.
  r.attempts = [];
  r.buzzOrder = [];
  r.buzzedBy = new Map();
  r.buzzersOpen = true;
  event(game, "Nobody found it. Buzzers are open again!", "info");
}

function giveControl(game: SurveyGame, r: Round, contestantId: string) {
  r.controlId = contestantId;
  r.stage = "decide";
  r.buzzersOpen = false;
  r.buzzLock = null;
  r.timer = null;
  const name = contestantName(game, contestantId);
  if (allFound(r)) {
    finish(game, r, contestantId);
    event(game, `🎉 ${name} found everything in the face-off! +${fmt(r.banked)}`, "good");
    return;
  }
  event(game, `${name} wins the face-off! Play or pass?`, "good");
}

/** After 3 strikes: with one other contestant they steal; with more, the others buzz for it. */
function beginSteal(game: SurveyGame, r: Round) {
  r.stage = "steal";
  const others = playable(game).filter((c) => c.id !== r.controlId);
  r.buzzOrder = [];
  r.buzzedBy = new Map();
  r.buzzLock = null;
  if (others.length === 0) {
    // Nobody to steal: the controller keeps what they found.
    const id = r.controlId!;
    finish(game, r, id);
    event(game, `Three strikes! ${contestantName(game, id)} keeps ${fmt(r.banked)}.`, "info");
    return;
  }
  if (others.length === 1) {
    r.stealId = others[0].id;
    r.buzzersOpen = false;
    event(game, `✕✕✕ Three strikes! ${others[0].name}, one answer to steal ${fmt(pot(r))}!`, "bad");
    return;
  }
  r.stealId = null;
  r.buzzersOpen = true;
  event(game, `✕✕✕ Three strikes! Everyone else: buzz in to steal ${fmt(pot(r))}!`, "bad");
}

/** Play the question or pass it (the face-off winner, or the host for them). */
function decide(game: SurveyGame, r: Round, play: boolean): number | null {
  const winner = r.controlId!;
  if (!play) {
    // Pass to the face-off opponent if there was one, otherwise the next contestant in order.
    const list = playable(game);
    const opponent = r.attempts.find((a) => a.contestantId !== winner)?.contestantId;
    const i = list.findIndex((c) => c.id === winner);
    const next = opponent ?? list[(i + 1) % list.length]?.id ?? winner;
    r.controlId = next;
  }
  r.stage = "play";
  r.strikes = 0;
  const name = contestantName(game, r.controlId);
  event(
    game,
    play ? `${name} will play it! Name the answers.` : `${contestantName(game, winner)} passes. ${name}, it's yours to play!`,
    "info",
  );
  return autoTimer(game, r);
}

export function playerDecide(game: SurveyGame, playerId: string, play: boolean): number | null {
  const r = requireRound(game, "decide");
  if (contestantOf(game, playerId) !== r.controlId) throw new GameError(`It's ${contestantName(game, r.controlId)}'s choice`);
  return decide(game, r, play);
}

export function hostDecide(game: SurveyGame, play: boolean): number | null {
  return decide(game, requireRound(game, "decide"), play);
}

/** Host override: hand control of the question to someone (e.g. after a mis-tap in the face-off). */
export function hostGiveControl(game: SurveyGame, contestantId: string) {
  const r = requireRound(game, "faceoff", "decide", "play");
  if (!playable(game).some((c) => c.id === contestantId)) throw new GameError("Unknown player or team");
  giveControl(game, r, contestantId);
}

/** Host: end the question now; nobody scores, and the board is shown. */
export function endQuestion(game: SurveyGame) {
  const r = requireRound(game, "faceoff", "decide", "play", "steal");
  finish(game, r, null);
  for (let i = 0; i < r.question.answers.length; i++) if (!r.revealed.has(i)) r.revealed.set(i, false);
  event(game, "Question ended. Here's the board.", "info");
}

/** Host: after the question, show every answer nobody found. */
export function revealRest(game: SurveyGame) {
  const r = requireRound(game, "over");
  for (let i = 0; i < r.question.answers.length; i++) if (!r.revealed.has(i)) r.revealed.set(i, false);
}

export function adjustSurveyScore(game: SurveyGame, contestantId: string, delta: number) {
  addScore(game, contestantId, delta);
}

// ---------------------------------------------------------------- timer & options

export function startSurveyTimer(game: SurveyGame): number {
  const r = requireRound(game, "faceoff", "decide", "play", "steal");
  if (game.options.timerSeconds === 0) throw new GameError("The answer timer is turned off in Options");
  const durationMs = game.options.timerSeconds * 1000;
  r.timer = { endsAt: Date.now() + durationMs, durationMs, expired: false };
  return r.timer.endsAt;
}

export function stopSurveyTimer(game: SurveyGame) {
  if (game.round) game.round.timer = null;
}

/** Time's up (shown on screens; the host decides whether it's a strike). */
export function expireSurveyTimer(game: SurveyGame, endsAt: number): boolean {
  const t = game.round?.timer;
  if (!t || t.endsAt !== endsAt || t.expired) return false;
  t.expired = true;
  return true;
}

export async function setSurveyOptions(game: SurveyGame, changes: Partial<SurveyOptions>) {
  if (changes.timerSeconds !== undefined && !(TIMER_CHOICES as readonly number[]).includes(changes.timerSeconds)) {
    throw new GameError("Pick one of the listed timer lengths");
  }
  if (changes.buzzDelaySeconds !== undefined && !(BUZZ_DELAY_CHOICES as readonly number[]).includes(changes.buzzDelaySeconds)) {
    throw new GameError("Pick one of the listed buzzer delays");
  }
  if (changes.theme !== undefined && !(THEME_IDS as readonly string[]).includes(changes.theme)) {
    throw new GameError("Unknown theme");
  }
  game.options = { ...game.options, ...changes };
  if (game.options.timerSeconds === 0 && game.round) game.round.timer = null;
  // Ramp-up applies to questions that haven't been played yet.
  await write(
    game,
    "options",
    "UPDATE games SET hide_questions = $1, timer_seconds = $2, buzz_delay_seconds = $3, theme = $4, survey_ramp = $5 WHERE id = $6",
    [game.options.hideQuestions, game.options.timerSeconds, game.options.buzzDelaySeconds, game.options.theme, game.options.rampUp, game.id],
  );
}

// ---------------------------------------------------------------- players

/**
 * Buzz in (face-off, or a steal with 3+ contestants). In team mode any member's
 * buzz queues the whole team. Returns true if the buzz counted.
 */
export function surveyBuzz(game: SurveyGame, playerId: string): boolean {
  const r = game.round;
  if (game.phase !== "playing" || !r || !r.buzzersOpen) return false;
  const id = contestantOf(game, playerId);
  if (!id || r.buzzOrder.includes(id)) return false;
  if (r.stage === "faceoff") {
    if (r.attempts.some((a) => a.contestantId === id)) return false;
  } else if (r.stage === "steal") {
    if (id === r.controlId || r.stealId) return false;
    r.stealId = id;
    r.buzzersOpen = false;
    event(game, `${contestantName(game, id)} buzzed in to steal!`, "info");
  } else {
    return false;
  }
  r.buzzOrder = [...r.buzzOrder, id];
  r.buzzedBy.set(id, playerId);
  return true;
}

// ---------------------------------------------------------------- bonus round

const bonusResults = (): BonusResult[] =>
  Array.from({ length: BONUS_QUESTIONS_COUNT }, () => ({ answer: null, entered: false, revealed: false }));
const BONUS_QUESTIONS_COUNT = 5;

function requireBonus(game: SurveyGame, ...stages: Bonus["stage"][]): Bonus {
  const b = game.bonus;
  if (game.phase !== "bonus" || !b) throw new GameError("The bonus round isn't on");
  if (!stages.includes(b.stage)) throw new GameError("Not right now");
  return b;
}

/** Whether the host can start the bonus round now (and why not). */
export function bonusBlocker(game: SurveyGame): string | null {
  if (game.bonusQuestions.length !== BONUS_QUESTIONS_COUNT) return "This survey set has no bonus round questions";
  if (game.bonusDone) return "The bonus round has already been played";
  const between = game.phase === "playing" && (!game.round || game.round.stage === "over") && game.nextIndex >= game.questions.length;
  if (!between && game.phase !== "done") return "The bonus round comes after the last question";
  if (!playable(game).length) return "Nobody can play it";
  return null;
}

/** Players who can play for a contestant: its members (team), or anyone (single mode: pick a partner). */
function bonusCandidates(game: SurveyGame, contestantId: string): string[] {
  if (game.mode === "teams") return contestants(game).find((c) => c.id === contestantId)?.memberIds ?? [];
  return game.order;
}

function defaultBonusPlayers(game: SurveyGame, contestantId: string): [string, string] {
  if (game.mode === "teams") {
    const m = bonusCandidates(game, contestantId);
    return [m[0], m[1] ?? m[0]];
  }
  // Single mode: the leader plays both turns unless the host picks a partner.
  return [contestantId, contestantId];
}

/** Host: start the bonus round, for the leader by default. */
export function startBonus(game: SurveyGame) {
  const blocked = bonusBlocker(game);
  if (blocked) throw new GameError(blocked);
  const leader = [...playable(game)].sort((a, b) => b.score - a.score)[0];
  game.phase = "bonus";
  game.round = null;
  game.bonus = {
    stage: "setup",
    contestantId: leader.id,
    playerIds: defaultBonusPlayers(game, leader.id),
    turn: 0,
    current: 0,
    results: [bonusResults(), bonusResults()],
    timer: null,
    won: false,
    banked: 0,
  };
  event(game, `⚡ Bonus round for ${leader.name}! Score ${BONUS_TARGET} points to double them.`, "info");
}

/** Host: choose who plays the bonus round (before it starts). */
export function setupBonus(game: SurveyGame, contestantId?: string, playerIds?: [string, string]) {
  const b = requireBonus(game, "setup");
  if (contestantId && contestantId !== b.contestantId) {
    if (!playable(game).some((c) => c.id === contestantId)) throw new GameError("Unknown player or team");
    b.contestantId = contestantId;
    b.playerIds = defaultBonusPlayers(game, contestantId);
  }
  if (playerIds) {
    const ok = bonusCandidates(game, b.contestantId);
    if (!playerIds.every((id) => ok.includes(id))) {
      throw new GameError(game.mode === "teams" ? "Pick players from that team" : "Unknown player");
    }
    b.playerIds = playerIds;
  }
}

/** Host: start a turn (first from setup, second once the first is revealed). Returns the clock's end, or null. */
export function startBonusTurn(game: SurveyGame): number | null {
  const b = requireBonus(game, "setup", "between");
  b.stage = "turn";
  b.current = 0;
  const name = game.players.get(b.playerIds[b.turn])?.name ?? "?";
  const seconds = BONUS_SECONDS[b.turn];
  if (game.options.timerSeconds > 0) {
    b.timer = { endsAt: Date.now() + seconds * 1000, durationMs: seconds * 1000, expired: false };
  }
  event(game, `${name}: ${BONUS_QUESTIONS_COUNT} questions${b.timer ? `, ${seconds} seconds` : ""}. Go!`, "info");
  return b.timer?.endsAt ?? null;
}

/** The next unanswered question after `from` (wrapping), or -1 when all are in. */
function nextOpen(results: BonusResult[], from: number): number {
  for (let step = 1; step <= results.length; step++) {
    const i = (from + step) % results.length;
    if (!results[i].entered) return i;
  }
  return -1;
}

function endBonusTurn(game: SurveyGame, b: Bonus) {
  for (const r of b.results[b.turn]) r.entered = true;
  b.stage = "reveal";
  b.timer = null;
  event(game, "Time to see the answers!", "info");
}

/**
 * Host: the answer the player gave for the current question (index of the
 * matching survey answer, or null for no match). In the second turn, repeating
 * the first turn's answer doesn't count: they're asked to answer again.
 */
export function bonusAnswer(game: SurveyGame, index: number | null) {
  const b = requireBonus(game, "turn");
  const q = game.bonusQuestions[b.current];
  if (index !== null && (!Number.isInteger(index) || index < 0 || index >= q.answers.length)) throw new GameError("Unknown answer");
  if (index !== null && b.turn === 1 && b.results[0][b.current].answer === index) {
    strikeFx(game, 1);
    event(game, "Already said! Try another answer.", "bad");
    return;
  }
  b.results[b.turn][b.current] = { answer: index, entered: true, revealed: false };
  const next = nextOpen(b.results[b.turn], b.current);
  if (next === -1) endBonusTurn(game, b);
  else b.current = next;
}

/** Host: the player passed; come back to this question after the others. */
export function bonusPass(game: SurveyGame) {
  const b = requireBonus(game, "turn");
  const next = nextOpen(b.results[b.turn], b.current);
  if (next === -1 || next === b.current) throw new GameError("This is the only question left");
  b.current = next;
}

/** Host: end the turn now (anything unanswered scores nothing). */
export function bonusEndTurn(game: SurveyGame) {
  endBonusTurn(game, requireBonus(game, "turn"));
}

/** The clock ran out: the turn ends. Returns true if anything changed. */
export function expireBonusTimer(game: SurveyGame, endsAt: number): boolean {
  const b = game.bonus;
  if (game.phase !== "bonus" || !b || b.stage !== "turn" || b.timer?.endsAt !== endsAt) return false;
  endBonusTurn(game, b);
  event(game, "⏰ Time's up! Let's see the answers.", "info");
  return true;
}

const bonusPoints = (game: SurveyGame, results: BonusResult[], onlyRevealed: boolean) =>
  results.reduce((sum, r, i) => {
    if (r.answer === null || (onlyRevealed && !r.revealed)) return sum;
    return sum + game.bonusQuestions[i].answers[r.answer].points;
  }, 0);

/** Host: flip the next answer of this turn. After the second turn's last one, the round is scored. */
export function bonusReveal(game: SurveyGame) {
  const b = requireBonus(game, "reveal");
  const col = b.results[b.turn];
  const i = col.findIndex((r) => !r.revealed);
  if (i === -1) throw new GameError("All answers are showing");
  col[i].revealed = true;
  const r = col[i];
  const a = r.answer === null ? null : game.bonusQuestions[i].answers[r.answer];
  event(game, a ? `"${a.text}": ${a.points}!` : "No match: 0", a ? "good" : "bad");
  if (b.turn === 1 && col.every((x) => x.revealed)) scoreBonus(game, b);
}

function scoreBonus(game: SurveyGame, b: Bonus) {
  const total = bonusPoints(game, b.results[0], false) + bonusPoints(game, b.results[1], false);
  b.won = total >= BONUS_TARGET;
  b.banked = b.won ? total * 2 : total;
  if (b.banked) addScore(game, b.contestantId, b.banked);
  b.stage = "done";
  game.bonusDone = true;
  save(game, "bonus done", "UPDATE games SET survey_bonus_done = true WHERE id = $1", [game.id]);
  const name = contestantName(game, b.contestantId);
  event(
    game,
    b.won
      ? `🏆 ${total} points! ${name} hit ${BONUS_TARGET} and doubles it: +${fmt(b.banked)}`
      : `${total} points: so close! ${name} banks ${fmt(b.banked)}.`,
    b.won ? "good" : "info",
  );
}

/** Host: first turn revealed; the second player gets ready (the first turn's answers are covered). */
export function bonusNextPlayer(game: SurveyGame) {
  const b = requireBonus(game, "reveal");
  if (b.turn !== 0 || b.results[0].some((r) => !r.revealed)) throw new GameError("Reveal all of the first turn's answers first");
  b.turn = 1;
  b.stage = "between";
  b.current = 0;
  const name = game.players.get(b.playerIds[1])?.name ?? "?";
  event(game, `${name}'s turn next. No peeking at the first answers!`, "info");
}

// ---------------------------------------------------------------- views

export type SurveyRole = "host" | "player" | "screen";

/** What each client sees. Only the host sees answers before they're revealed. */
export function surveyView(game: SurveyGame, role: SurveyRole, viewerId?: string) {
  const r = game.round;
  const over = r?.stage === "over";
  const showQuestion = role !== "player" || !game.options.hideQuestions || over;
  const answering = r ? answeringId(r) : null;
  return {
    code: game.code,
    role,
    mode: game.mode,
    phase: game.phase,
    setTitle: game.setTitle,
    options: game.options,
    maxStrikes: MAX_STRIKES,
    questionCount: game.questions.length,
    nextIndex: game.nextIndex,
    players: game.order.map((id) => {
      const p = game.players.get(id)!;
      return { id, name: p.name, connected: p.connected, teamId: p.teamId };
    }),
    contestants: contestants(game),
    bonusTarget: BONUS_TARGET,
    /** Why the bonus round can't start now (null when it can). */
    bonusBlocker: role === "host" ? bonusBlocker(game) : null,
    hasBonus: game.bonusQuestions.length === BONUS_QUESTIONS_COUNT && !game.bonusDone,
    bonus: game.bonus ? bonusView(game, game.bonus, role) : null,
    round: r
      ? {
          index: r.index,
          question: showQuestion ? r.question.question : null,
          multiplier: r.multiplier,
          stage: r.stage,
          answers: r.question.answers.map((a, i) => {
            const shown = r.revealed.has(i);
            return {
              rank: i + 1,
              revealed: shown,
              counted: r.revealed.get(i) ?? false,
              ...(shown || role === "host" ? { text: a.text, points: a.points } : {}),
            };
          }),
          pot: pot(r),
          strikes: r.strikes,
          controlId: r.controlId,
          stealId: r.stealId,
          answeringId: answering,
          /** Which player pressed the buzzer for the contestant answering (teams). */
          answeringBy: answering && r.buzzedBy.get(answering) ? game.players.get(r.buzzedBy.get(answering)!)?.name ?? null : null,
          buzzOrder: r.buzzOrder,
          attempts: r.attempts,
          buzzersOpen: r.buzzersOpen,
          buzzLock: r.buzzLock ? { remainingMs: Math.max(0, r.buzzLock.until - Date.now()), durationMs: r.buzzLock.durationMs } : null,
          timer: r.timer
            ? { remainingMs: Math.max(0, r.timer.endsAt - Date.now()), durationMs: r.timer.durationMs, expired: r.timer.expired }
            : null,
          winnerId: r.winnerId,
          banked: r.banked,
        }
      : null,
    event: game.event,
    strike: game.strike,
    ...(role === "player" && viewerId ? { you: { playerId: viewerId, contestantId: contestantOf(game, viewerId) } } : {}),
  };
}
export type SurveyView = ReturnType<typeof surveyView>;

function bonusView(game: SurveyGame, b: Bonus, role: SurveyRole) {
  const host = role === "host";
  // While the second player answers (and gets ready), the first turn's answers are covered.
  const coverFirst = !host && b.turn === 1 && (b.stage === "between" || b.stage === "turn");
  const showQ = role !== "player" || !game.options.hideQuestions || b.stage === "reveal" || b.stage === "done";
  const columns = b.results.map((col, t) =>
    col.map((r, i) => {
      const visible = host || (r.revealed && !(t === 0 && coverFirst));
      const a = r.answer === null ? null : game.bonusQuestions[i].answers[r.answer];
      return {
        entered: r.entered,
        revealed: r.revealed && !(t === 0 && coverFirst),
        ...(visible && r.entered ? { matched: !!a, text: a?.text ?? null, points: a?.points ?? 0 } : {}),
      };
    }),
  );
  const total = columns.flat().reduce((s, c) => s + ((c.revealed || host) && "points" in c ? (c.points ?? 0) : 0), 0);
  return {
    stage: b.stage,
    contestantId: b.contestantId,
    playerIds: b.playerIds,
    playerNames: b.playerIds.map((id) => game.players.get(id)?.name ?? "?"),
    candidates: bonusCandidates(game, b.contestantId),
    turn: b.turn,
    current: b.current,
    seconds: BONUS_SECONDS,
    questions: game.bonusQuestions.map((q) => ({
      question: showQ ? q.question : null,
      ...(host ? { answers: q.answers } : {}),
    })),
    columns,
    total,
    timer: b.timer
      ? { remainingMs: Math.max(0, b.timer.endsAt - Date.now()), durationMs: b.timer.durationMs, expired: b.timer.expired }
      : null,
    won: b.won,
    banked: b.banked,
  };
}
