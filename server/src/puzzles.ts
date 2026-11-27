import { z } from "zod";
import { pool, tx } from "./db.js";

/** Spin & Solve puzzle sets: a title and an ordered list of category + phrase. */

export type Puzzle = { id: number; category: string; phrase: string };
export type PuzzleSet = { id: number; title: string; puzzles: Puzzle[] };

/** Longest word that still fits on one row of the puzzle board. */
export const MAX_WORD = 14;

const phrase = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase().replace(/\s+/g, " "))
  .refine((s) => s.length >= 2 && s.length <= 60, "Phrases are 2 to 60 characters")
  .refine((s) => /^[A-Z0-9 '&\-.,!?:]+$/.test(s), "Use letters, numbers, spaces and ' & - . , ! ? : only")
  .refine((s) => /[A-Z]/.test(s), "A phrase needs at least one letter")
  .refine((s) => s.split(" ").every((w) => w.length <= MAX_WORD), `Words can be at most ${MAX_WORD} characters`);

export const puzzleSetInput = z.object({
  title: z.string().trim().min(1).max(100),
  puzzles: z
    .array(z.object({ category: z.string().trim().min(1).max(30), phrase }))
    .min(1)
    .max(40),
});
export type PuzzleSetInput = z.infer<typeof puzzleSetInput>;

export async function listPuzzleSets() {
  const { rows } = await pool.query<{ id: number; title: string; puzzles: number }>(
    `SELECT s.id, s.title, COUNT(p.id)::int AS puzzles
       FROM puzzle_sets s LEFT JOIN puzzles p ON p.set_id = s.id
      GROUP BY s.id ORDER BY s.created_at DESC`,
  );
  return rows;
}

export async function loadPuzzleSet(id: number): Promise<PuzzleSet | null> {
  const set = await pool.query<{ id: number; title: string }>("SELECT id, title FROM puzzle_sets WHERE id = $1", [id]);
  if (!set.rows[0]) return null;
  const { rows } = await pool.query<Puzzle>(
    "SELECT id, category, phrase FROM puzzles WHERE set_id = $1 ORDER BY position",
    [id],
  );
  return { ...set.rows[0], puzzles: rows };
}

async function insertPuzzles(client: import("pg").PoolClient, setId: number, input: PuzzleSetInput) {
  for (const [i, p] of input.puzzles.entries()) {
    await client.query("INSERT INTO puzzles (set_id, category, phrase, position) VALUES ($1, $2, $3, $4)", [
      setId,
      p.category,
      p.phrase,
      i,
    ]);
  }
}

export async function createPuzzleSet(input: PuzzleSetInput): Promise<number> {
  return tx(async (client) => {
    const { rows } = await client.query<{ id: number }>("INSERT INTO puzzle_sets (title) VALUES ($1) RETURNING id", [
      input.title,
    ]);
    await insertPuzzles(client, rows[0].id, input);
    return rows[0].id;
  });
}

/** Replace a set's title and puzzles. Games already running keep the puzzles they loaded. */
export async function updatePuzzleSet(id: number, input: PuzzleSetInput): Promise<boolean> {
  return tx(async (client) => {
    const { rowCount } = await client.query("UPDATE puzzle_sets SET title = $1 WHERE id = $2", [input.title, id]);
    if (!rowCount) return false;
    await client.query("DELETE FROM puzzles WHERE set_id = $1", [id]);
    await insertPuzzles(client, id, input);
    return true;
  });
}

/** Delete a set and any games played with it. */
export async function deletePuzzleSet(id: number): Promise<boolean> {
  return tx(async (client) => {
    await client.query("DELETE FROM games WHERE puzzle_set_id = $1", [id]);
    const { rowCount } = await client.query("DELETE FROM puzzle_sets WHERE id = $1", [id]);
    return !!rowCount;
  });
}
