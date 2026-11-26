// Mirrors server/src/types.ts — the shape of what the server broadcasts.

export type Role = "host" | "player";
export type Phase = "board" | "clue" | "answer";

export type Player = {
  id: string;
  name: string;
  score: number;
  connected: boolean;
};

export type ActiveClue = {
  clueId: number;
  categoryTitle: string;
  value: number;
  question: string;
  answer?: string;
};

export type GameView = {
  code: string;
  role: Role;
  boardTitle: string;
  categories: {
    id: number;
    title: string;
    clues: { id: number; value: number; used: boolean }[];
  }[];
  players: Player[];
  phase: Phase;
  active: ActiveClue | null;
  buzzOrder: string[];
  locked: string[];
  buzzersOpen: boolean;
};

export type BoardSummary = { id: number; title: string; categories: number };
