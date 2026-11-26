import type { PoolClient } from "pg";
import { z } from "zod";
import { pool, tx } from "./db.js";
import type { Board } from "./types.js";

export async function listBoards() {
  const { rows } = await pool.query<{ id: number; title: string; categories: number; hasFinal: boolean }>(
    `SELECT b.id, b.title, COUNT(c.id)::int AS categories,
            (b.final_question IS NOT NULL) AS "hasFinal"
       FROM boards b LEFT JOIN categories c ON c.board_id = b.id
      GROUP BY b.id ORDER BY b.created_at DESC`,
  );
  return rows;
}

export async function loadBoard(id: number): Promise<Board | null> {
  const board = await pool.query<{
    id: number;
    title: string;
    final_category: string | null;
    final_question: string | null;
    final_answer: string | null;
  }>("SELECT id, title, final_category, final_question, final_answer FROM boards WHERE id = $1", [id]);
  const b = board.rows[0];
  if (!b) return null;
  const final =
    b.final_category && b.final_question && b.final_answer
      ? { category: b.final_category, question: b.final_question, answer: b.final_answer }
      : null;

  const { rows } = await pool.query<{
    category_id: number;
    category_title: string;
    clue_id: number | null;
    value: number | null;
    question: string | null;
    answer: string | null;
  }>(
    `SELECT c.id AS category_id, c.title AS category_title,
            q.id AS clue_id, q.value, q.question, q.answer
       FROM categories c LEFT JOIN clues q ON q.category_id = c.id
      WHERE c.board_id = $1
      ORDER BY c.position, q.position`,
    [id],
  );

  const result: Board = { id: b.id, title: b.title, categories: [], final };
  for (const row of rows) {
    let cat = result.categories.find((c) => c.id === row.category_id);
    if (!cat) {
      cat = { id: row.category_id, title: row.category_title, clues: [] };
      result.categories.push(cat);
    }
    if (row.clue_id !== null) {
      cat.clues.push({
        id: row.clue_id,
        value: row.value!,
        question: row.question!,
        answer: row.answer!,
      });
    }
  }
  return result;
}

export const boardInput = z.object({
  title: z.string().trim().min(1).max(100),
  categories: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(60),
        clues: z
          .array(
            z.object({
              value: z.number().int().positive().max(100_000),
              question: z.string().trim().min(1).max(500),
              answer: z.string().trim().min(1).max(200),
            }),
          )
          .min(1)
          .max(10),
      }),
    )
    .min(1)
    .max(8),
  /** Optional final round clue. Omit or null for a board without one. */
  final: z
    .object({
      category: z.string().trim().min(1).max(60),
      question: z.string().trim().min(1).max(500),
      answer: z.string().trim().min(1).max(200),
    })
    .nullish(),
});

export type BoardInput = z.infer<typeof boardInput>;

async function insertCategories(client: PoolClient, boardId: number, input: BoardInput) {
  for (const [ci, cat] of input.categories.entries()) {
    const c = await client.query<{ id: number }>(
      "INSERT INTO categories (board_id, title, position) VALUES ($1, $2, $3) RETURNING id",
      [boardId, cat.title, ci],
    );
    for (const [qi, clue] of cat.clues.entries()) {
      await client.query(
        "INSERT INTO clues (category_id, value, question, answer, position) VALUES ($1, $2, $3, $4, $5)",
        [c.rows[0].id, clue.value, clue.question, clue.answer, qi],
      );
    }
  }
}

export async function createBoard(input: BoardInput): Promise<number> {
  return tx(async (client) => {
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO boards (title, final_category, final_question, final_answer)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [input.title, input.final?.category ?? null, input.final?.question ?? null, input.final?.answer ?? null],
    );
    await insertCategories(client, rows[0].id, input);
    return rows[0].id;
  });
}

/**
 * Replace a board's title and all of its content. Games already running keep
 * the copy of the board they loaded at start; new games get the edited one.
 * Returns false if the board doesn't exist.
 */
export async function updateBoard(id: number, input: BoardInput): Promise<boolean> {
  return tx(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE boards SET title = $1, final_category = $2, final_question = $3, final_answer = $4
        WHERE id = $5`,
      [input.title, input.final?.category ?? null, input.final?.question ?? null, input.final?.answer ?? null, id],
    );
    if (!rowCount) return false;
    await client.query("DELETE FROM categories WHERE board_id = $1", [id]);
    await insertCategories(client, id, input);
    return true;
  });
}

/** Delete a board and any games that were played on it. */
export async function deleteBoard(id: number): Promise<boolean> {
  return tx(async (client) => {
    await client.query("DELETE FROM games WHERE board_id = $1", [id]);
    const { rowCount } = await client.query("DELETE FROM boards WHERE id = $1", [id]);
    return !!rowCount;
  });
}
