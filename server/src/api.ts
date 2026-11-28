import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { boardInput, createBoard, deleteBoard, listBoards, loadBoard, updateBoard } from "./boards.js";
import { pool } from "./db.js";
import { createGame, GameError, MAX_TEAMS } from "./game.js";
import { createPuzzleSet, deletePuzzleSet, listPuzzleSets, loadPuzzleSet, puzzleSetInput, updatePuzzleSet } from "./puzzles.js";
import { createSpinGame } from "./spin.js";
import { createSurveyGame } from "./survey.js";
import { createSurveySet, deleteSurveySet, listSurveySets, loadSurveySet, surveySetInput, updateSurveySet } from "./surveys.js";
export const api = Router();

// Express 5 forwards rejected promises to the error handler, so handlers can be async.

api.get("/health", async (_req, res) => {
  await pool.query("SELECT 1");
  res.json({ ok: true });
});

/**
 * The address players should use to join. PUBLIC_URL wins if set (permanent
 * deploys); otherwise ask the Cloudflare quick tunnel, whose URL changes every
 * time it restarts. If neither is available, use the configured LAN origin.
 */
let tunnelCache: { url: string | null; at: number } = { url: null, at: 0 };
function configuredLanOrigin(): string | null {
  const value = process.env.LAN_URL?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) {
      return url.origin;
    }
  } catch {
    // An invalid LAN_URL leaves invitations using the host's browser address.
  }
  return null;
}

async function currentPublicUrl(): Promise<string | null> {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, "");
  const lanOrigin = configuredLanOrigin();
  const metrics = process.env.TUNNEL_METRICS_URL;
  if (!metrics) return lanOrigin;
  if (Date.now() - tunnelCache.at < 10_000) return tunnelCache.url ?? lanOrigin;
  let url: string | null = null;
  try {
    const res = await fetch(`${metrics}/quicktunnel`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json()) as { hostname?: string };
    if (body.hostname && /^[a-z0-9.-]+$/i.test(body.hostname)) url = `https://${body.hostname}`;
  } catch {
    // Tunnel not running (no "public" profile).
  }
  tunnelCache = { url, at: Date.now() };
  return url ?? lanOrigin;
}

api.get("/public-url", async (_req, res) => {
  res.json({ url: await currentPublicUrl() });
});

api.get("/boards", async (_req, res) => {
  res.json(await listBoards());
});

// Board authoring routes are open: anyone who can reach the server can read
// full boards (answers included) and create, edit or delete them.
const boardId = z.coerce.number().int().positive();

api.get("/boards/:id", async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid board id" });
  const board = await loadBoard(id.data);
  if (!board) return void res.status(404).json({ error: "Board not found" });
  res.json(board);
});

api.post("/boards", async (req, res) => {
  const parsed = boardInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "Invalid board", details: parsed.error.flatten() });
  const id = await createBoard(parsed.data);
  res.status(201).json({ id });
});

api.put("/boards/:id", async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid board id" });
  const parsed = boardInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "Invalid board", details: parsed.error.flatten() });
  if (!(await updateBoard(id.data, parsed.data))) return void res.status(404).json({ error: "Board not found" });
  res.json({ id: id.data });
});

api.delete("/boards/:id", async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid board id" });
  if (!(await deleteBoard(id.data))) return void res.status(404).json({ error: "Board not found" });
  res.status(204).end();
});

// ---------------------------------------------------------------- Spin & Solve

api.get("/puzzle-sets", async (_req, res) => {
  res.json(await listPuzzleSets());
});

api.get("/puzzle-sets/:id", async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid id" });
  const set = await loadPuzzleSet(id.data);
  if (!set) return void res.status(404).json({ error: "Puzzle set not found" });
  res.json(set);
});

api.post("/puzzle-sets", async (req, res) => {
  const parsed = puzzleSetInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error), details: parsed.error.flatten() });
  res.status(201).json({ id: await createPuzzleSet(parsed.data) });
});

api.put("/puzzle-sets/:id", async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid id" });
  const parsed = puzzleSetInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error), details: parsed.error.flatten() });
  if (!(await updatePuzzleSet(id.data, parsed.data))) return void res.status(404).json({ error: "Puzzle set not found" });
  res.json({ id: id.data });
});

api.delete("/puzzle-sets/:id", async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid id" });
  if (!(await deletePuzzleSet(id.data))) return void res.status(404).json({ error: "Puzzle set not found" });
  res.status(204).end();
});

api.post("/spin/games", async (req, res) => {
  const parsed = z
    .object({
      setId: z.number().int().positive(),
      theme: z.string().max(40).default("classic"),
      mode: z.enum(["single", "teams"]).default("single"),
      teamCount: z.number().int().min(2).max(MAX_TEAMS).default(2),
    })
    .safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "setId is required" });
  const { setId, ...options } = parsed.data;
  res.status(201).json(await createSpinGame(setId, options));
});

// ---------------------------------------------------------------- Top Answers

api.get("/survey-sets", async (_req, res) => {
  res.json(await listSurveySets());
});

api.get("/survey-sets/:id", async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid id" });
  const set = await loadSurveySet(id.data);
  if (!set) return void res.status(404).json({ error: "Survey set not found" });
  res.json(set);
});

api.post("/survey-sets", async (req, res) => {
  const parsed = surveySetInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error), details: parsed.error.flatten() });
  res.status(201).json({ id: await createSurveySet(parsed.data) });
});

api.put("/survey-sets/:id", async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid id" });
  const parsed = surveySetInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: firstIssue(parsed.error), details: parsed.error.flatten() });
  if (!(await updateSurveySet(id.data, parsed.data))) return void res.status(404).json({ error: "Survey set not found" });
  res.json({ id: id.data });
});

api.delete("/survey-sets/:id", async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid id" });
  if (!(await deleteSurveySet(id.data))) return void res.status(404).json({ error: "Survey set not found" });
  res.status(204).end();
});

api.post("/survey/games", async (req, res) => {
  const parsed = z
    .object({
      setId: z.number().int().positive(),
      theme: z.string().max(40).default("classic"),
      mode: z.enum(["single", "teams"]).default("single"),
      teamCount: z.number().int().min(2).max(MAX_TEAMS).default(2),
    })
    .safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "setId is required" });
  const { setId, ...options } = parsed.data;
  res.status(201).json(await createSurveyGame(setId, options));
});

/** Which game a code belongs to, so the Join form can send players to the right page. */
api.get("/games/:code/kind", async (req, res) => {
  const code = String(req.params.code).toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) return void res.status(400).json({ error: "Invalid code" });
  const { rows } = await pool.query<{ kind: string }>("SELECT kind FROM games WHERE code = $1", [code]);
  if (!rows[0]) return void res.status(404).json({ error: "No game with that code" });
  res.json({ kind: rows[0].kind });
});

/** The first validation message, in words a person can act on. */
function firstIssue(err: z.ZodError): string {
  const issue = err.issues[0];
  if (!issue) return "Invalid input";
  const label = { puzzles: "Puzzle", questions: "Question", bonus: "Bonus question" }[String(issue.path[0])];
  let where = label && issue.path.length >= 2 ? `${label} ${Number(issue.path[1]) + 1}: ` : "";
  if (label && issue.path[2] === "answers" && typeof issue.path[3] === "number") where += `answer ${issue.path[3] + 1}: `;
  return where + issue.message;
}

// ---------------------------------------------------------------- trivia games

api.post("/games", async (req, res) => {
  const parsed = z
    .object({
      boardId: z.number().int().positive(),
      mode: z.enum(["single", "teams"]).default("single"),
      teamCount: z.number().int().min(2).max(MAX_TEAMS).default(2),
      theme: z.string().max(40).default("classic"),
    })
    .safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "boardId is required" });
  const { boardId, mode, teamCount, theme } = parsed.data;
  const game = await createGame(boardId, { mode, teamCount, theme });
  res.status(201).json(game);
});

api.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof GameError) return void res.status(400).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});
