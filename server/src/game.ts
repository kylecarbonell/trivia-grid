import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { loadBoard } from "./boards.js";
import { pool } from "./db.js";
import type { Board, Clue, GameView, Phase, Player, Role } from "./types.js";

export type GameState = {
  id: number;
  code: string;
  hostKeyHash: string;
  board: Board;
  players: Map<string, Player>;
  used: Set<number>;
  phase: Phase;
  activeClueId: number | null;
  buzzOrder: string[];
  locked: Set<string>;
  buzzersOpen: boolean;
};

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

export async function createGame(boardId: number): Promise<{ code: string; hostKey: string }> {
  const board = await loadBoard(boardId);
  if (!board) throw new GameError("Board not found");
  if (board.categories.length === 0) throw new GameError("Board has no categories");

  const hostKey = randomBytes(24).toString("base64url");
  const hostKeyHash = sha256(hostKey);

  for (let attempt = 0; attempt < 10; attempt++) {
    const code = makeCode();
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO games (code, board_id, host_key_hash) VALUES ($1, $2, $3)
       ON CONFLICT (code) DO NOTHING RETURNING id`,
      [code, boardId, hostKeyHash],
    );
    if (rows[0]) {
      games.set(code, freshState(rows[0].id, code, hostKeyHash, board));
      return { code, hostKey };
    }
  }
  throw new Error("Could not allocate a game code");
}

function freshState(id: number, code: string, hostKeyHash: string, board: Board): GameState {
  return {
    id,
    code,
    hostKeyHash,
    board,
    players: new Map(),
    used: new Set(),
    phase: "board",
    activeClueId: null,
    buzzOrder: [],
    locked: new Set(),
    buzzersOpen: false,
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
  const { rows } = await pool.query<{ id: number; board_id: number; host_key_hash: string }>(
    "SELECT id, board_id, host_key_hash FROM games WHERE code = $1",
    [code],
  );
  const row = rows[0];
  if (!row) return null;
  const board = await loadBoard(row.board_id);
  if (!board) return null;

  const state = freshState(row.id, code, row.host_key_hash, board);
  const players = await pool.query<{ id: string; name: string; score: number }>(
    "SELECT id, name, score FROM game_players WHERE game_id = $1 ORDER BY joined_at",
    [row.id],
  );
  for (const p of players.rows) state.players.set(p.id, { ...p, connected: false });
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

export function viewFor(game: GameState, role: Role): GameView {
  const found = game.activeClueId === null ? null : findClue(game, game.activeClueId);
  const showAnswer = role === "host" || game.phase === "answer";
  return {
    code: game.code,
    role,
    boardTitle: game.board.title,
    categories: game.board.categories.map((cat) => ({
      id: cat.id,
      title: cat.title,
      clues: cat.clues.map((c) => ({ id: c.id, value: c.value, used: game.used.has(c.id) })),
    })),
    players: [...game.players.values()],
    phase: game.phase,
    active: found
      ? {
          clueId: found.clue.id,
          categoryTitle: found.categoryTitle,
          value: found.clue.value,
          question: found.clue.question,
          ...(showAnswer ? { answer: found.clue.answer } : {}),
        }
      : null,
    buzzOrder: game.buzzOrder,
    locked: [...game.locked],
    buzzersOpen: game.buzzersOpen,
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

  const player: Player = { id: randomUUID(), name, score: 0, connected: true };
  await pool.query("INSERT INTO game_players (id, game_id, name) VALUES ($1, $2, $3)", [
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

function addScore(game: GameState, playerId: string, delta: number) {
  const p = game.players.get(playerId);
  if (!p) throw new GameError("Unknown player");
  p.score += delta;
  pool
    .query("UPDATE game_players SET score = $1 WHERE id = $2", [p.score, p.id])
    .catch(logDbError("score update"));
}

// ---------------------------------------------------------------- host actions

export function openClue(game: GameState, clueId: number) {
  if (game.phase !== "board") throw new GameError("Close the current clue first");
  if (!findClue(game, clueId)) throw new GameError("Unknown clue");
  if (game.used.has(clueId)) throw new GameError("That clue was already played");
  game.phase = "clue";
  game.activeClueId = clueId;
  game.buzzOrder = [];
  game.locked = new Set();
  game.buzzersOpen = true;
}

/** Judge the player at the front of the buzz queue. */
export function judge(game: GameState, correct: boolean) {
  if (game.phase !== "clue" || game.activeClueId === null) throw new GameError("No clue is open");
  const playerId = game.buzzOrder[0];
  if (!playerId) throw new GameError("Nobody has buzzed in");
  const { clue } = findClue(game, game.activeClueId)!;

  if (correct) {
    addScore(game, playerId, clue.value);
    revealAnswer(game);
  } else {
    addScore(game, playerId, -clue.value);
    game.locked.add(playerId);
    game.buzzOrder = game.buzzOrder.slice(1);
  }
}

export function revealAnswer(game: GameState) {
  if (game.phase !== "clue") throw new GameError("No clue is open");
  game.phase = "answer";
  game.buzzersOpen = false;
}

export function closeClue(game: GameState) {
  if (game.activeClueId === null) throw new GameError("No clue is open");
  const clueId = game.activeClueId;
  game.used.add(clueId);
  pool
    .query(
      "INSERT INTO game_used_clues (game_id, clue_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [game.id, clueId],
    )
    .catch(logDbError("mark clue used"));
  game.phase = "board";
  game.activeClueId = null;
  game.buzzOrder = [];
  game.locked = new Set();
  game.buzzersOpen = false;
}

export function adjustScore(game: GameState, playerId: string, delta: number) {
  addScore(game, playerId, delta);
}

export function resetBoard(game: GameState) {
  game.used.clear();
  game.phase = "board";
  game.activeClueId = null;
  game.buzzOrder = [];
  game.locked = new Set();
  game.buzzersOpen = false;
  pool
    .query("DELETE FROM game_used_clues WHERE game_id = $1", [game.id])
    .catch(logDbError("reset board"));
}

// ---------------------------------------------------------------- player actions

/** Returns true if the buzz was accepted. */
export function buzz(game: GameState, playerId: string): boolean {
  if (!game.buzzersOpen) return false;
  if (game.locked.has(playerId) || game.buzzOrder.includes(playerId)) return false;
  if (!game.players.has(playerId)) return false;
  game.buzzOrder = [...game.buzzOrder, playerId];
  return true;
}
