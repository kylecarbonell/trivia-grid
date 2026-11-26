import { z } from "zod";
import { pool, tx } from "./db.js";
import type { Board } from "./types.js";

export async function listBoards() {
  const { rows } = await pool.query<{ id: number; title: string; categories: number }>(
    `SELECT b.id, b.title, COUNT(c.id)::int AS categories
       FROM boards b LEFT JOIN categories c ON c.board_id = b.id
      GROUP BY b.id ORDER BY b.created_at DESC`,
  );
  return rows;
}

export async function loadBoard(id: number): Promise<Board | null> {
  const board = await pool.query<{ id: number; title: string }>(
    "SELECT id, title FROM boards WHERE id = $1",
    [id],
  );
  if (!board.rows[0]) return null;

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

  const result: Board = { ...board.rows[0], categories: [] };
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
});

export async function createBoard(input: z.infer<typeof boardInput>): Promise<number> {
  return tx(async (client) => {
    const { rows } = await client.query<{ id: number }>(
      "INSERT INTO boards (title) VALUES ($1) RETURNING id",
      [input.title],
    );
    const boardId = rows[0].id;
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
    return boardId;
  });
}
