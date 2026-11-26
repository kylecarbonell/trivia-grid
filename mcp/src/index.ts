#!/usr/bin/env node
/**
 * Trivia Grid MCP server.
 *
 * Lets Claude Desktop (or any MCP client) list, read, create and edit Trivia
 * Grid boards through the app's REST API. Claude writes the categories and
 * clues itself in the conversation; this server only saves them, so no
 * Claude API key is involved.
 *
 * Runs over stdio. Never write to stdout except through the MCP transport —
 * log with console.error instead.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// ---------------------------------------------------------------- config

const here = path.dirname(fileURLToPath(import.meta.url));
const repoEnvFile = path.resolve(here, "../../.env");

/** Read one KEY=value line from the repo's .env, so the admin key never has to be copied anywhere. */
function readRepoEnv(key: string): string | undefined {
  if (!existsSync(repoEnvFile)) return undefined;
  for (const line of readFileSync(repoEnvFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && m[1] === key) return m[2].replace(/^["']|["']$/g, "") || undefined;
  }
  return undefined;
}

const BASE_URL = (process.env.TRIVIA_GRID_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const ADMIN_KEY = process.env.TRIVIA_GRID_ADMIN_KEY ?? readRepoEnv("ADMIN_KEY") ?? "";

// ---------------------------------------------------------------- API client

class ApiError extends Error {}

async function api<T>(method: string, pathname: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/api${pathname}`, {
      method,
      headers: { "content-type": "application/json", "x-admin-key": ADMIN_KEY },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(
      `Couldn't reach Trivia Grid at ${BASE_URL}. Is it running? (cd ~/trivia-grid && docker compose up -d)`,
    );
  }
  if (res.status === 401) {
    throw new ApiError(
      "Trivia Grid rejected the admin key. Set TRIVIA_GRID_ADMIN_KEY in the Claude Desktop config, or make sure ADMIN_KEY in trivia-grid/.env matches the running server.",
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
  final: finalClue
    .nullable()
    .optional()
    .describe("Final round clue that players wager on. Include one unless the user says not to; null removes it."),
};

const WRITING_GUIDE = `How to write a good Trivia Grid board (players buzz in and answer out loud; the host judges by comparing with your answer):
- Clues are one or two sentences a player can answer from memory in a few seconds.
- Answers are short (usually 1-5 words) with one clearly correct form. If a common alternative is also right, add it in parentheses, e.g. "The Moon (Luna)".
- Use well-established facts that won't change. Avoid "current" office holders, records, rankings and other time-sensitive facts.
- Never put the answer, or an obvious form of it, in the clue.
- Within each category, difficulty rises with point value: the lowest is gettable by most people; the highest challenges someone who knows the subject.
- Don't repeat an answer anywhere on the board, and vary the clues in a category rather than using one template.
- Default layout: 5 categories x 5 clues worth 200, 400, 600, 800, 1000, unless the user asks otherwise.
- Add a final round clue (the "final" field): one harder question in its own category, on the board's theme. Players see only the category, bet some of their points, then get 30 seconds to type an answer, so it should reward real knowledge but still be answerable in a few words. Don't reuse an answer from the board.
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
    description: `Replace an existing board's title, ALL of its categories and clues, and its final round with the content you send (leaving out "final" removes it). To change only part of a board, call get_board first and send the full board back with your edits (e.g. filling in blank clues or replacing one category). Games already running keep the version they started with.\n\n${WRITING_GUIDE}`,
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
          text: `Make a Trivia Grid board about: ${topic}\nLayout: ${categories || "5"} categories with ${clues || "5"} clues each, worth 200, 400, 600 and so on.\n\n${WRITING_GUIDE}\n\nShow me the categories and a few sample clues, then save the whole board with the create_board tool and give me the editor link.`,
        },
      },
    ],
  }),
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[trivia-grid-mcp] ready (API: ${BASE_URL}, admin key ${ADMIN_KEY ? "loaded" : "not set"})`);
