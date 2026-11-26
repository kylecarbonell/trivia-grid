import { createHash, timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { boardInput, createBoard, deleteBoard, listBoards, loadBoard, updateBoard } from "./boards.js";
import { pool } from "./db.js";
import { createGame, GameError, MAX_TEAMS } from "./game.js";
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

/**
 * Board authoring is protected by ADMIN_KEY when it's set, because full boards
 * include every answer (a player could look them up mid-game) and edits are
 * destructive. With no ADMIN_KEY (local dev) these routes are open.
 */
function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.ADMIN_KEY;
  if (!expected) return next();
  const given = req.get("x-admin-key") ?? "";
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  if (!timingSafeEqual(a, b)) return void res.status(401).json({ error: "Admin key required" });
  next();
}

const boardId = z.coerce.number().int().positive();

api.get("/admin/check", requireAdmin, (_req, res) => {
  res.json({ ok: true, keyRequired: !!process.env.ADMIN_KEY });
});

api.get("/boards/:id", requireAdmin, async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid board id" });
  const board = await loadBoard(id.data);
  if (!board) return void res.status(404).json({ error: "Board not found" });
  res.json(board);
});

api.post("/boards", requireAdmin, async (req, res) => {
  const parsed = boardInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "Invalid board", details: parsed.error.flatten() });
  const id = await createBoard(parsed.data);
  res.status(201).json({ id });
});

api.put("/boards/:id", requireAdmin, async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid board id" });
  const parsed = boardInput.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "Invalid board", details: parsed.error.flatten() });
  if (!(await updateBoard(id.data, parsed.data))) return void res.status(404).json({ error: "Board not found" });
  res.json({ id: id.data });
});

api.delete("/boards/:id", requireAdmin, async (req, res) => {
  const id = boardId.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: "Invalid board id" });
  if (!(await deleteBoard(id.data))) return void res.status(404).json({ error: "Board not found" });
  res.status(204).end();
});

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
