import { z } from "zod";
import { pool, tx } from "./db.js";

/**
 * Top Answers survey sets: a title, an ordered list of questions, each with
 * 2 to 8 survey answers worth points (stored highest first), and optionally
 * exactly 5 bonus round questions.
 */

export type SurveyAnswer = { text: string; points: number };
export type SurveyQuestion = { id: number; question: string; answers: SurveyAnswer[] };
export type SurveySet = { id: number; title: string; questions: SurveyQuestion[]; bonus: SurveyQuestion[] };

export const MAX_ANSWERS = 8;
/** The bonus round always has this many questions. */
export const BONUS_QUESTIONS = 5;

const answer = z.object({
  text: z.string().trim().min(1, "Answers can't be empty").max(40, "Answers are at most 40 characters"),
  points: z.number().int().min(1, "Points are 1 to 100").max(100, "Points are 1 to 100"),
});

const question = z
  .object({
    question: z.string().trim().min(3, "Write the survey question").max(200),
    answers: z
      .array(answer)
      .min(2, "Each question needs at least 2 answers")
      .max(MAX_ANSWERS, `At most ${MAX_ANSWERS} answers per question`),
  })
  .refine((q) => q.answers.reduce((s, a) => s + a.points, 0) <= 100, "Points add up to more than 100")
  .refine(
    (q) => new Set(q.answers.map((a) => a.text.toLowerCase())).size === q.answers.length,
    "The same answer appears twice",
  )
  // Highest first, so the board reads #1 at the top.
  .transform((q) => ({ ...q, answers: [...q.answers].sort((a, b) => b.points - a.points) }));

export const surveySetInput = z.object({
  title: z.string().trim().min(1).max(100),
  questions: z.array(question).min(1).max(30),
  /** Bonus round questions: exactly 5, or none (no bonus round for this set). */
  bonus: z
    .array(question)
    .default([])
    .refine((b) => b.length === 0 || b.length === BONUS_QUESTIONS, `The bonus round needs exactly ${BONUS_QUESTIONS} questions (or none)`),
});
export type SurveySetInput = z.infer<typeof surveySetInput>;

export async function listSurveySets() {
  const { rows } = await pool.query<{ id: number; title: string; questions: number; bonus: number }>(
    `SELECT s.id, s.title,
            (COUNT(q.id) FILTER (WHERE NOT q.bonus))::int AS questions,
            (COUNT(q.id) FILTER (WHERE q.bonus))::int AS bonus
       FROM survey_sets s LEFT JOIN survey_questions q ON q.set_id = s.id
      GROUP BY s.id ORDER BY s.created_at DESC`,
  );
  return rows;
}

export async function loadSurveySet(id: number): Promise<SurveySet | null> {
  const set = await pool.query<{ id: number; title: string }>("SELECT id, title FROM survey_sets WHERE id = $1", [id]);
  if (!set.rows[0]) return null;
  const { rows } = await pool.query<SurveyQuestion & { bonus: boolean }>(
    "SELECT id, question, answers, bonus FROM survey_questions WHERE set_id = $1 ORDER BY bonus, position",
    [id],
  );
  const strip = ({ bonus: _, ...q }: SurveyQuestion & { bonus: boolean }) => q;
  return {
    ...set.rows[0],
    questions: rows.filter((q) => !q.bonus).map(strip),
    bonus: rows.filter((q) => q.bonus).map(strip),
  };
}

async function insertQuestions(client: import("pg").PoolClient, setId: number, input: SurveySetInput) {
  const all = [...input.questions.map((q) => ({ q, bonus: false })), ...input.bonus.map((q) => ({ q, bonus: true }))];
  for (const [i, { q, bonus }] of all.entries()) {
    await client.query(
      "INSERT INTO survey_questions (set_id, question, answers, position, bonus) VALUES ($1, $2, $3, $4, $5)",
      [setId, q.question, JSON.stringify(q.answers), i, bonus],
    );
  }
}

export async function createSurveySet(input: SurveySetInput): Promise<number> {
  return tx(async (client) => {
    const { rows } = await client.query<{ id: number }>("INSERT INTO survey_sets (title) VALUES ($1) RETURNING id", [
      input.title,
    ]);
    await insertQuestions(client, rows[0].id, input);
    return rows[0].id;
  });
}

/** Replace a set's title and questions. Games already running keep the questions they loaded. */
export async function updateSurveySet(id: number, input: SurveySetInput): Promise<boolean> {
  return tx(async (client) => {
    const { rowCount } = await client.query("UPDATE survey_sets SET title = $1 WHERE id = $2", [input.title, id]);
    if (!rowCount) return false;
    await client.query("DELETE FROM survey_questions WHERE set_id = $1", [id]);
    await insertQuestions(client, id, input);
    return true;
  });
}

/** Delete a set and any games played with it. */
export async function deleteSurveySet(id: number): Promise<boolean> {
  return tx(async (client) => {
    await client.query("DELETE FROM games WHERE survey_set_id = $1", [id]);
    const { rowCount } = await client.query("DELETE FROM survey_sets WHERE id = $1", [id]);
    return !!rowCount;
  });
}
