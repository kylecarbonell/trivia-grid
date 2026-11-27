#!/usr/bin/env node
/**
 * Trivia Grid MCP server.
 *
 * Lets Claude Desktop (or any MCP client) list, read, create and edit content
 * for all three games through the app's REST API: Trivia Grid boards, Spin &
 * Solve puzzle sets and Top Answers survey sets. Claude writes the content itself in the conversation;
 * this server only saves it, so no Claude API key is involved.
 *
 * Runs over stdio. Never write to stdout except through the MCP transport —
 * log with console.error instead.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// ---------------------------------------------------------------- config

const BASE_URL = (process.env.TRIVIA_GRID_URL ?? "http://localhost:3000").replace(/\/+$/, "");

// ---------------------------------------------------------------- API client

class ApiError extends Error {}

async function api<T>(method: string, pathname: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/api${pathname}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(
      `Couldn't reach Trivia Grid at ${BASE_URL}. Is it running? (cd ~/trivia-grid && docker compose up -d)`,
    );
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as { error?: string; details?: unknown };
  if (!res.ok) {
    const details = data.details ? ` Details: ${JSON.stringify(data.details)}` : "";
    throw new ApiError(`Trivia Grid returned ${res.status}: ${data.error ?? "request failed"}.${details}`);
  }
  return data as T;
}

type BoardSummary = { id: number; title: string; categories: number; hasFinal: boolean };
type Board = {
  id: number;
  title: string;
  categories: { id: number; title: string; clues: { id: number; value: number; question: string; answer: string }[] }[];
  final: { category: string; question: string; answer: string } | null;
};

// ---------------------------------------------------------------- schemas

// Limits mirror the server's validation (server/src/boards.ts).
const clue = z.object({
  value: z.number().int().positive().max(100_000).describe("Point value, e.g. 200. Higher values should be harder."),
  question: z.string().min(1).max(500).describe("The clue shown to players: one or two sentences."),
  answer: z.string().min(1).max(200).describe("The answer the host checks against: usually one to five words."),
});
const category = z.object({
  title: z.string().min(1).max(60).describe("Short, fun category name (about 30 characters max)."),
  clues: z.array(clue).min(1).max(10).describe("Clues in order from lowest to highest point value."),
});
const finalClue = z.object({
  category: z.string().min(1).max(60).describe("Category shown before players wager."),
  question: z.string().min(1).max(500).describe("The final clue: harder than the board, still answerable in 30 seconds."),
  answer: z.string().min(1).max(200).describe("Short answer the host checks typed responses against."),
});
const boardShape = {
  title: z.string().min(1).max(100).describe("Board title naming the theme."),
  categories: z.array(category).min(1).max(8).describe("1-8 categories; 5 is typical."),
  final: finalClue.describe(
    "Final round clue that players wager on. Required: every board always gets a final round, including when editing one.",
  ),
};

const WRITING_GUIDE = `How to write a good Trivia Grid board (players buzz in and answer out loud; the host judges by comparing with your answer):
- Clues are one or two sentences a player can answer from memory in a few seconds.
- Answers are short (usually 1-5 words) with one clearly correct form. If a common alternative is also right, add it in parentheses, e.g. "The Moon (Luna)".
- Use well-established facts that won't change. Avoid "current" office holders, records, rankings and other time-sensitive facts.
- Never put the answer, or an obvious form of it, in the clue.
- Within each category, difficulty rises with point value: the lowest is gettable by most people; the highest challenges someone who knows the subject.
- Don't repeat an answer anywhere on the board, and vary the clues in a category rather than using one template.
- Default layout: 5 categories x 5 clues worth 200, 400, 600, 800, 1000, unless the user asks otherwise.
- ALWAYS add a final round clue (the "final" field), on every board you create or update, even if the user didn't mention it. When editing, keep the existing final (or write one if the board has none). It's one harder question in its own category, on the board's theme. Players see only the category, bet some of their points, then get 30 seconds to type an answer, so it should reward real knowledge but still be answerable in a few words. Don't reuse an answer from the board.
- Match the user's topic, audience and difficulty. Keep family-friendly boards family-friendly.
- Double-check each fact before saving. If you're not confident a fact is right, replace the clue.`;

const editorUrl = (id: number) => `${BASE_URL}/boards/${id}`;

function text(s: string) {
  return { content: [{ type: "text" as const, text: s }] };
}

function toolError(err: unknown) {
  const message = err instanceof ApiError ? err.message : `Unexpected error: ${String(err)}`;
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

function summarize(board: z.infer<z.ZodObject<typeof boardShape>>): string {
  const clues = board.categories.reduce((n, c) => n + c.clues.length, 0);
  const final = board.final ? `, final round: ${board.final.category}` : ", no final round";
  return `"${board.title}": ${board.categories.length} categories (${board.categories.map((c) => c.title).join(", ")}), ${clues} clues${final}`;
}

// ---------------------------------------------------------------- server

const server = new McpServer({ name: "trivia-grid", version: "0.1.0" });

server.registerTool(
  "list_boards",
  {
    title: "List boards",
    description: "List the trivia boards saved in Trivia Grid, with their ids and number of categories.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => {
    try {
      const boards = await api<BoardSummary[]>("GET", "/boards");
      if (boards.length === 0) return text("No boards yet.");
      return text(
        boards
          .map((b) => `#${b.id} ${b.title} (${b.categories} categories${b.hasFinal ? ", final round" : ""})`)
          .join("\n"),
      );
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerTool(
  "get_board",
  {
    title: "Get board",
    description:
      "Get a board's full content (categories, point values, clues and answers). Use this before editing an existing board.",
    inputSchema: { board_id: z.number().int().positive().describe("Board id from list_boards.") },
    annotations: { readOnlyHint: true },
  },
  async ({ board_id }) => {
    try {
      const board = await api<Board>("GET", `/boards/${board_id}`);
      const { id, ...content } = board;
      const clean = {
        title: content.title,
        categories: content.categories.map((c) => ({
          title: c.title,
          clues: c.clues.map(({ value, question, answer }) => ({ value, question, answer })),
        })),
        final: content.final,
      };
      return text(`Board #${id} (edit in browser: ${editorUrl(id)})\n${JSON.stringify(clean, null, 2)}`);
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerTool(
  "create_board",
  {
    title: "Create board",
    description: `Save a new trivia board to Trivia Grid. You write all the content (categories, clues, answers) yourself, then call this once with the whole board.\n\n${WRITING_GUIDE}`,
    inputSchema: boardShape,
  },
  async (board) => {
    try {
      const { id } = await api<{ id: number }>("POST", "/boards", board);
      return text(
        `Saved board #${id}: ${summarize(board)}.\nReview or tweak it in the editor: ${editorUrl(id)}\nTo play, open ${BASE_URL} and choose it under "Host a game".`,
      );
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerTool(
  "update_board",
  {
    title: "Update board",
    description: `Replace an existing board's title, ALL of its categories and clues, and its final round with the content you send. A final round is required, so keep the board's existing one or write a new one. To change only part of a board, call get_board first and send the full board back with your edits (e.g. filling in blank clues or replacing one category). Games already running keep the version they started with.\n\n${WRITING_GUIDE}`,
    inputSchema: { board_id: z.number().int().positive().describe("Board id from list_boards."), ...boardShape },
    annotations: { destructiveHint: true, idempotentHint: true },
  },
  async ({ board_id, ...board }) => {
    try {
      await api("PUT", `/boards/${board_id}`, board);
      return text(`Updated board #${board_id}: ${summarize(board)}.\nEditor: ${editorUrl(board_id)}`);
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerPrompt(
  "make_board",
  {
    title: "Make a trivia board",
    description: "Write a complete Trivia Grid board on a topic and save it.",
    argsSchema: {
      topic: z.string().describe("Theme, audience and difficulty, e.g. '80s movies for family night, medium'."),
      categories: z.string().optional().describe("Number of categories (default 5)."),
      clues: z.string().optional().describe("Clues per category (default 5)."),
    },
  },
  ({ topic, categories, clues }) => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: `Make a Trivia Grid board about: ${topic}\nLayout: ${categories || "5"} categories with ${clues || "5"} clues each, worth 200, 400, 600 and so on, plus a final round clue.\n\n${WRITING_GUIDE}\n\nShow me the categories and a few sample clues, then save the whole board with the create_board tool and give me the editor link.`,
        },
      },
    ],
  }),
);

// ---------------------------------------------------------------- Spin & Solve puzzle sets

/** Must match server/src/puzzles.ts (the server checks again and explains any problem). */
const MAX_WORD = 14;
const puzzle = z.object({
  category: z.string().min(1).max(30).describe('Short category shown under the board, e.g. "Phrase", "Food & Drink", "Place".'),
  phrase: z
    .string()
    .min(2)
    .max(60)
    .describe(
      `The answer. Capitals are applied automatically. Letters, digits, spaces and ' & - . , ! ? : only; no word longer than ${MAX_WORD} letters.`,
    ),
});
const puzzleSetShape = {
  title: z.string().min(1).max(100).describe("Puzzle set title naming the theme."),
  puzzles: z.array(puzzle).min(1).max(40).describe("Puzzles in play order, one per round. 6 to 10 is typical."),
};

type PuzzleSetSummary = { id: number; title: string; puzzles: number };
type PuzzleSet = { id: number; title: string; puzzles: { id: number; category: string; phrase: string }[] };

const PUZZLE_GUIDE = `How to write good Spin & Solve puzzles (a prize-wheel phrase puzzle: the phrase starts hidden, players call letters to reveal it, then say the whole answer out loud):
- Use well-known phrases, sayings, compound things, places, foods, events and activities that people can recognise as letters appear, e.g. "PIECE OF CAKE", "PEANUT BUTTER AND JELLY", "ROLLER COASTER".
- Mostly two to four words. Very short answers (one short word) are guessed too fast; very long ones drag.
- Each puzzle has a short category that helps without giving it away: Phrase, Thing, Place, Food & Drink, Event, Fun & Games, Around the House, Song Title, Before & After, and so on.
- Only letters, digits, spaces and ' & - . , ! ? : can appear. No word can be longer than ${MAX_WORD} letters (it has to fit on one row of the board).
- Avoid obscure names and anything time-sensitive. Don't repeat an answer within a set.
- Mix difficulty: start with an easier puzzle or two, then harder ones. A good puzzle has a healthy mix of common consonants (R, S, T, L, N) and some harder ones.
- Match the user's theme and audience. Keep family-friendly sets family-friendly.
- Default to 8 puzzles unless the user asks for a different number.`;

const puzzleEditorUrl = (id: number) => `${BASE_URL}/spin/sets/${id}`;

function summarizeSet(set: z.infer<z.ZodObject<typeof puzzleSetShape>>): string {
  const cats = [...new Set(set.puzzles.map((p) => p.category))].join(", ");
  return `"${set.title}": ${set.puzzles.length} puzzles (${cats})`;
}

server.registerTool(
  "list_puzzle_sets",
  {
    title: "List puzzle sets",
    description: "List the Spin & Solve puzzle sets saved in the app, with their ids and number of puzzles.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => {
    try {
      const sets = await api<PuzzleSetSummary[]>("GET", "/puzzle-sets");
      if (sets.length === 0) return text("No puzzle sets yet.");
      return text(sets.map((s) => `#${s.id} ${s.title} (${s.puzzles} puzzles)`).join("\n"));
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerTool(
  "get_puzzle_set",
  {
    title: "Get puzzle set",
    description: "Get a Spin & Solve puzzle set's puzzles (category and answer phrase). Use this before editing an existing set.",
    inputSchema: { set_id: z.number().int().positive().describe("Puzzle set id from list_puzzle_sets.") },
    annotations: { readOnlyHint: true },
  },
  async ({ set_id }) => {
    try {
      const set = await api<PuzzleSet>("GET", `/puzzle-sets/${set_id}`);
      const clean = { title: set.title, puzzles: set.puzzles.map(({ category, phrase }) => ({ category, phrase })) };
      return text(`Puzzle set #${set.id} (edit in browser: ${puzzleEditorUrl(set.id)})\n${JSON.stringify(clean, null, 2)}`);
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerTool(
  "create_puzzle_set",
  {
    title: "Create puzzle set",
    description: `Save a new Spin & Solve puzzle set. You write all the puzzles yourself, then call this once with the whole set. If the app rejects a puzzle, the error says which one and why; fix it and call again.\n\n${PUZZLE_GUIDE}`,
    inputSchema: puzzleSetShape,
  },
  async (set) => {
    try {
      const { id } = await api<{ id: number }>("POST", "/puzzle-sets", set);
      return text(
        `Saved puzzle set #${id}: ${summarizeSet(set)}.\nReview or tweak it in the editor: ${puzzleEditorUrl(id)}\nTo play, open ${BASE_URL}, choose Spin & Solve under "Host a game", and pick this set.`,
      );
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerTool(
  "update_puzzle_set",
  {
    title: "Update puzzle set",
    description: `Replace an existing Spin & Solve puzzle set's title and ALL of its puzzles with what you send. To change only some puzzles, call get_puzzle_set first and send the full set back with your edits. Games already running keep the puzzles they started with.\n\n${PUZZLE_GUIDE}`,
    inputSchema: { set_id: z.number().int().positive().describe("Puzzle set id from list_puzzle_sets."), ...puzzleSetShape },
    annotations: { destructiveHint: true, idempotentHint: true },
  },
  async ({ set_id, ...set }) => {
    try {
      await api("PUT", `/puzzle-sets/${set_id}`, set);
      return text(`Updated puzzle set #${set_id}: ${summarizeSet(set)}.\nEditor: ${puzzleEditorUrl(set_id)}`);
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerPrompt(
  "make_puzzles",
  {
    title: "Make Spin & Solve puzzles",
    description: "Write a Spin & Solve puzzle set on a theme and save it.",
    argsSchema: {
      theme: z.string().describe("Theme, audience and difficulty, e.g. 'Christmas party, family friendly'."),
      count: z.string().optional().describe("How many puzzles (default 8)."),
    },
  },
  ({ theme, count }) => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: `Make a Spin & Solve puzzle set about: ${theme}\nNumber of puzzles: ${count || "8"}.\n\n${PUZZLE_GUIDE}\n\nList the puzzles (category: ANSWER), then save the whole set with the create_puzzle_set tool and give me the editor link.`,
        },
      },
    ],
  }),
);

// ---------------------------------------------------------------- Top Answers survey sets

/** Must match server/src/surveys.ts (the server checks again and explains any problem). */
const surveyAnswer = z.object({
  text: z.string().min(1).max(40).describe('Short survey answer as people would say it, e.g. "Sunscreen".'),
  points: z.number().int().min(1).max(100).describe("How many of the 100 people surveyed gave this answer."),
});
const surveyQuestion = z.object({
  question: z.string().min(3).max(200).describe('The survey prompt, e.g. "Name something people bring to the beach".'),
  answers: z.array(surveyAnswer).min(2).max(8).describe("4 to 8 answers, highest points first; points add up to at most 100."),
});
const surveySetShape = {
  title: z.string().min(1).max(100).describe("Survey set title naming the theme."),
  questions: z.array(surveyQuestion).min(1).max(30).describe("Questions in play order, one per round. 5 to 8 is typical."),
  bonus: z
    .array(surveyQuestion)
    .length(5)
    .optional()
    .describe("Bonus round: exactly 5 extra quick questions, played after the last question. Include them unless the user says not to; leave out for no bonus round."),
};

type SurveySetSummary = { id: number; title: string; questions: number; bonus: number };
type SurveyQ = { id: number; question: string; answers: { text: string; points: number }[] };
type SurveySet = { id: number; title: string; questions: SurveyQ[]; bonus: SurveyQ[] };

const SURVEY_GUIDE = `How to write good Top Answers survey questions (a survey board game: players try to guess the most popular answers to "we asked 100 people" questions; the host taps the answer they say):
- Write questions as open prompts that ordinary people answer quickly and differently: "Name something…", "Tell me a…", "What's the first thing you…". Not trivia: there's no single right answer.
- Give 4 to 8 answers per question (5 or 6 is ideal), highest points first. Points are how many of 100 people gave that answer, so they add up to at most 100 (usually 85-100, with the rest "other").
- Make the numbers realistic: a clear favourite (25-40), a few middling answers, and a couple of small ones (2-8). Avoid ties.
- Keep answers short (1 to 3 words) and in the form people would say them, so the host can match what players call out. Don't list two answers that mean the same thing.
- Match the user's theme and audience. Keep family-friendly sets family-friendly; light, playful humour is good.
- Default to 6 questions unless the user asks for a different number. Don't repeat a question within a set.
- Also write a bonus round (the "bonus" field): exactly 5 extra questions, different from the main ones. Two players race through them against a 20-25 second clock and need 200 points combined, so make them quick and very common ("Name a breakfast food"), with a strong #1 answer and 4 to 6 answers each.`;

const surveyEditorUrl = (id: number) => `${BASE_URL}/survey/sets/${id}`;

function summarizeSurvey(set: z.infer<z.ZodObject<typeof surveySetShape>>): string {
  return `"${set.title}": ${set.questions.length} questions${set.bonus?.length ? " + a 5-question bonus round" : ", no bonus round"}`;
}

server.registerTool(
  "list_survey_sets",
  {
    title: "List survey sets",
    description: "List the Top Answers survey sets saved in the app, with their ids and number of questions.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => {
    try {
      const sets = await api<SurveySetSummary[]>("GET", "/survey-sets");
      if (sets.length === 0) return text("No survey sets yet.");
      return text(sets.map((s) => `#${s.id} ${s.title} (${s.questions} questions${s.bonus ? " + bonus round" : ""})`).join("\n"));
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerTool(
  "get_survey_set",
  {
    title: "Get survey set",
    description: "Get a Top Answers survey set's questions and their answers with points. Use this before editing an existing set.",
    inputSchema: { set_id: z.number().int().positive().describe("Survey set id from list_survey_sets.") },
    annotations: { readOnlyHint: true },
  },
  async ({ set_id }) => {
    try {
      const set = await api<SurveySet>("GET", `/survey-sets/${set_id}`);
      const strip = ({ question, answers }: SurveyQ) => ({ question, answers });
      const clean = { title: set.title, questions: set.questions.map(strip), bonus: set.bonus.map(strip) };
      return text(`Survey set #${set.id} (edit in browser: ${surveyEditorUrl(set.id)})\n${JSON.stringify(clean, null, 2)}`);
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerTool(
  "create_survey_set",
  {
    title: "Create survey set",
    description: `Save a new Top Answers survey set. You write all the questions and answers yourself, then call this once with the whole set. If the app rejects something, the error says which question and why; fix it and call again.\n\n${SURVEY_GUIDE}`,
    inputSchema: surveySetShape,
  },
  async (set) => {
    try {
      const { id } = await api<{ id: number }>("POST", "/survey-sets", set);
      return text(
        `Saved survey set #${id}: ${summarizeSurvey(set)}.\nReview or tweak it in the editor: ${surveyEditorUrl(id)}\nTo play, open ${BASE_URL}, choose Top Answers under "Host a game", and pick this set.`,
      );
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerTool(
  "update_survey_set",
  {
    title: "Update survey set",
    description: `Replace an existing Top Answers survey set's title, ALL of its questions and its bonus round with what you send (leaving out "bonus" removes the bonus round). To change only some questions, call get_survey_set first and send the full set back with your edits. Games already running keep the questions they started with.\n\n${SURVEY_GUIDE}`,
    inputSchema: { set_id: z.number().int().positive().describe("Survey set id from list_survey_sets."), ...surveySetShape },
    annotations: { destructiveHint: true, idempotentHint: true },
  },
  async ({ set_id, ...set }) => {
    try {
      await api("PUT", `/survey-sets/${set_id}`, set);
      return text(`Updated survey set #${set_id}: ${summarizeSurvey(set)}.\nEditor: ${surveyEditorUrl(set_id)}`);
    } catch (err) {
      return toolError(err);
    }
  },
);

server.registerPrompt(
  "make_survey",
  {
    title: "Make Top Answers surveys",
    description: "Write a Top Answers survey set on a theme and save it.",
    argsSchema: {
      theme: z.string().describe("Theme, audience and tone, e.g. 'Thanksgiving dinner, family friendly'."),
      count: z.string().optional().describe("How many questions (default 6)."),
    },
  },
  ({ theme, count }) => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: `Make a Top Answers survey set about: ${theme}\nNumber of questions: ${count || "6"}.\n\n${SURVEY_GUIDE}\n\nList each question with its answers and points, then save the whole set with the create_survey_set tool and give me the editor link.`,
        },
      },
    ],
  }),
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[trivia-grid-mcp] ready (API: ${BASE_URL})`);
