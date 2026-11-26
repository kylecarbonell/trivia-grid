// Mirrors server/src/types.ts — the shape of what the server broadcasts.

export type Role = "host" | "player";
export type Phase = "board" | "clue" | "answer" | "final";
export type FinalStage = "wager" | "answer" | "reveal" | "done";

export type FinalParticipant = {
  playerId: string;
  name: string;
  wagered: boolean;
  answered: boolean;
  revealed: boolean;
  wager?: number;
  response?: string;
  correct: boolean | null;
};

export type FinalView = {
  stage: FinalStage;
  category: string;
  question?: string;
  answer?: string;
  remainingMs: number | null;
  durationMs: number;
  participants: FinalParticipant[];
};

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
  hasFinal: boolean;
  final: FinalView | null;
};

export type BoardSummary = { id: number; title: string; categories: number };

/** A full board as authored, including answers (admin API only). */
export type BoardFull = {
  id: number;
  title: string;
  categories: {
    id: number;
    title: string;
    clues: { id: number; value: number; question: string; answer: string }[];
  }[];
  final: { category: string; question: string; answer: string } | null;
};
