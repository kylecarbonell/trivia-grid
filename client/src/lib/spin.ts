// Spin & Solve client types (mirror server/src/spin.ts spinView) and socket helper.
import { io, type Socket } from "socket.io-client";
import type { AckResult } from "./socket";

export type Wedge = { kind: "cash"; value: number } | { kind: "bust" } | { kind: "skip" };

export type SpinPlayer = { id: string; name: string; total: number; connected: boolean; round: number };

export type SpinRound = {
  index: number;
  category: string;
  /** The phrase with hidden letters as "_". */
  board: string;
  /** Host always; everyone once it's solved. */
  answer?: string;
  called: string[];
  /** guess / vowel / solving: the player says it out loud and the host enters it. */
  phase: "turn" | "spinning" | "guess" | "vowel" | "solving" | "solved";
  turnPlayerId: string;
  value: number;
  spin: { seq: number; wedge: number; remainingMs: number; durationMs: number } | null;
  winnerId: string | null;
  consonantsLeft: boolean;
  vowelsLeft: boolean;
};

export type SpinView = {
  code: string;
  role: "host" | "player" | "screen";
  phase: "lobby" | "playing" | "done";
  setTitle: string;
  theme: string;
  wedges: Wedge[];
  vowelCost: number;
  solveMinimum: number;
  puzzleCount: number;
  nextIndex: number;
  players: SpinPlayer[];
  round: SpinRound | null;
  event: { seq: number; text: string; tone: "good" | "bad" | "info" } | null;
  you?: string;
};

export const VOWELS = ["A", "E", "I", "O", "U"];
export const CONSONANTS = "BCDFGHJKLMNPQRSTVWXYZ".split("");

/** Connect to a Spin & Solve game; `onConnect` runs on connect and every reconnect (re-join there). */
export function connectSpin(opts: {
  onConnect: (call: (event: string, payload?: object) => Promise<AckResult>) => void;
  onState: (view: SpinView) => void;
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
  socket.on("spin:state", opts.onState);
  socket.on("disconnect", () => opts.onDisconnect?.());
  return { call, close: () => socket.disconnect() };
}

export const money = (n: number) => n.toLocaleString("en-US");
