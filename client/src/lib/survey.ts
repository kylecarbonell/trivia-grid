// Top Answers client types (mirror server/src/survey.ts surveyView) and socket helper.
import { io, type Socket } from "socket.io-client";
import type { AckResult } from "./socket";

export type SurveyPlayer = { id: string; name: string; connected: boolean; teamId: string | null };

/** Who buzzes and scores: a player (single mode) or a team (team mode). */
export type SurveyContestant = { id: string; name: string; score: number; memberIds: string[]; teamIndex: number };

export type SurveyAnswerSlot = {
  rank: number;
  revealed: boolean;
  /** Found during play (counts toward the pot), not just shown afterwards. */
  counted: boolean;
  /** Text and points: host always, everyone once revealed. */
  text?: string;
  points?: number;
};

export type SurveyStage = "faceoff" | "decide" | "play" | "steal" | "over";

export type SurveyRound = {
  index: number;
  /** null on phones when the host hides questions (until the question is over). */
  question: string | null;
  multiplier: number;
  stage: SurveyStage;
  answers: SurveyAnswerSlot[];
  pot: number;
  strikes: number;
  controlId: string | null;
  stealId: string | null;
  answeringId: string | null;
  answeringBy: string | null;
  buzzOrder: string[];
  attempts: { contestantId: string; answer: number | null }[];
  buzzersOpen: boolean;
  buzzLock: { remainingMs: number; durationMs: number } | null;
  timer: { remainingMs: number; durationMs: number; expired: boolean } | null;
  winnerId: string | null;
  banked: number;
};

export type SurveyOptions = {
  theme: string;
  hideQuestions: boolean;
  timerSeconds: number;
  buzzDelaySeconds: number;
  rampUp: boolean;
};

export type BonusCell = {
  entered: boolean;
  revealed: boolean;
  /** Present when this viewer may see it: the host always, others once it's revealed. */
  matched?: boolean;
  text?: string | null;
  points?: number;
};

export type SurveyBonus = {
  stage: "setup" | "turn" | "reveal" | "between" | "done";
  contestantId: string;
  playerIds: [string, string];
  playerNames: string[];
  /** Players the host can pick for the turns. */
  candidates: string[];
  turn: 0 | 1;
  current: number;
  seconds: readonly [number, number];
  questions: { question: string | null; answers?: { text: string; points: number }[] }[];
  /** [first turn, second turn], one cell per question. */
  columns: BonusCell[][];
  total: number;
  timer: { remainingMs: number; durationMs: number; expired: boolean } | null;
  won: boolean;
  banked: number;
};

export type SurveyView = {
  code: string;
  role: "host" | "player" | "screen";
  mode: "single" | "teams";
  phase: "lobby" | "playing" | "bonus" | "done";
  setTitle: string;
  options: SurveyOptions;
  bonusTarget: number;
  /** Host only: why the bonus round can't start now, or null. */
  bonusBlocker: string | null;
  /** The set has a bonus round that hasn't been played yet. */
  hasBonus: boolean;
  bonus: SurveyBonus | null;
  maxStrikes: number;
  questionCount: number;
  nextIndex: number;
  players: SurveyPlayer[];
  contestants: SurveyContestant[];
  round: SurveyRound | null;
  event: { seq: number; text: string; tone: "good" | "bad" | "info" } | null;
  strike: { seq: number; count: number } | null;
  you?: { playerId: string; contestantId: string | null };
};

/** Connect to a Top Answers game; `onConnect` runs on connect and every reconnect (re-join there). */
export function connectSurvey(opts: {
  onConnect: (call: (event: string, payload?: object) => Promise<AckResult>) => void;
  onState: (view: SurveyView) => void;
  onDisconnect?: () => void;
}) {
  const socket: Socket = io();
  const call = async (event: string, payload: object = {}): Promise<AckResult> => {
    try {
      return (await socket.timeout(6000).emitWithAck(event, payload)) as AckResult;
    } catch {
      return { ok: false, error: "The server didn't respond. Check your connection." };
    }
  };
  socket.on("connect", () => opts.onConnect(call));
  socket.on("survey:state", opts.onState);
  socket.on("disconnect", () => opts.onDisconnect?.());
  return { call, close: () => socket.disconnect() };
}

export const points = (n: number) => n.toLocaleString("en-US");

/** "Double points!" style label for a multiplier, or "". */
export const multiplierLabel = (m: number) => (m === 2 ? "Double points" : m === 3 ? "Triple points" : m > 1 ? `x${m} points` : "");
