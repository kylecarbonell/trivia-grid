export type Clue = {
  id: number;
  value: number;
  question: string;
  answer: string;
};

export type Category = {
  id: number;
  title: string;
  clues: Clue[];
};

export type Board = {
  id: number;
  title: string;
  categories: Category[];
};

export type Role = "host" | "player";

/** board: picking a tile · clue: question showing, buzzers live · answer: answer revealed */
export type Phase = "board" | "clue" | "answer";

export type Player = {
  id: string;
  name: string;
  score: number;
  connected: boolean;
};

/**
 * What a client receives. Host and player get different views of the same
 * game: players never receive an answer until the host reveals it.
 */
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
  active: {
    clueId: number;
    categoryTitle: string;
    value: number;
    question: string;
    answer?: string;
  } | null;
  /** Player ids in the order they buzzed; the first is the one answering. */
  buzzOrder: string[];
  /** Players who already answered this clue wrong and can't buzz again. */
  locked: string[];
  buzzersOpen: boolean;
};

export type Ack = (res: { ok: true; [k: string]: unknown } | { ok: false; error: string }) => void;
