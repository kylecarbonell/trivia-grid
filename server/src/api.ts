import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { boardInput, createBoard, listBoards, loadBoard } from "./boards.js";
import { pool } from "./db.js";
import { createGame, GameError } from "./game.js";

export const api = Router();

// Express 5 forwards rejected promises to the error handler, so handlers can be async.

api.get("/health", async (_req, res) => {
  await pool.query("SELECT 1");
  res.json({ ok: true });
});

/**
 * The address players should use to join. PUBLIC_URL wins if set (permanent
 * deploys); otherwise ask the Cloudflare quick tunnel, whose URL changes every
 * time it restarts. Null means "no public address — use whatever the host has open".
 */
let tunnelCache: { url: string | null; at: number } = { url: null, at: 0 };
async function currentPublicUrl(): Promise<string | null> {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, "");
  const metrics = process.env.TUNNEL_METRICS_URL;
  if (!metrics) return null;
  if (Date.now() - tunnelCache.at < 10_000) return tunnelCache.url;
  let url: string | null = null;
  try {
    const res = await fetch(`${metrics}/quicktunnel`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json()) as { hostname?: string };
    if (body.hostname && /^[a-z0-9.-]+$/i.test(body.hostname)) url = `https://${body.hostname}`;
  } catch {
    // Tunnel not running (no "public" profile) — fall back to the host's address.
  }
  tunnelCache = { url, at: Date.now() };
  return url;
}

api.get("/public-url", async (_req, res) => {
  res.json({ url: await currentPublicUrl() });
});

api.get("/boards", async (_req, res) => {
  res.json(await listBoards());
});

api.get("/boards/:id", async (req, res) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid board id" });
  const board = await loadBoard(id.data);
  if (!board) return void res.status(404).json({ error: "Board not found" });
  // Answers are fine here: boards are authored content, not a live game.
  res.json(board);
});

api.post("/boards", async (req, res) => {
  const parsed = boardInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: parsed.error.flatten() });
  const id = await createBoard(parsed.data);
  res.status(201).json({ id });
});

api.post("/games", async (req, res) => {
  const parsed = z.object({ boardId: z.number().int().positive() }).safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "boardId is required" });
  const game = await createGame(parsed.data.boardId);
  res.status(201).json(game);
});

api.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof GameError) return void res.status(400).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});
