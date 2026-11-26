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

export type FinalClue = {
  category: string;
  question: string;
  answer: string;
};

export type Board = {
  id: number;
  title: string;
  categories: Category[];
  final: FinalClue | null;
};

export type Role = "host" | "player";

/** board: picking a tile · clue: question showing, buzzers live · answer: answer revealed · final: final round */
export type Phase = "board" | "clue" | "answer" | "final";

/**
 * Final round stages:
 * wager  — category shown, players with points place a bet
 * answer — question shown, players type an answer before the timer ends
 * reveal — host reveals each player's answer and wager, and judges it
 * done   — final standings
 */
export type FinalStage = "wager" | "answer" | "reveal" | "done";

export type FinalView = {
  stage: FinalStage;
  category: string;
  /** Present from the answer stage on. */
  question?: string;
  /** Host: always. Players: once the round is done. */
  answer?: string;
  /** Milliseconds left to answer, measured when this view was sent. */
  remainingMs: number | null;
  /** Total answer time, for drawing the timer bar. */
  durationMs: number;
  /** Players in the round, in reveal order (lowest score first). */
  participants: {
    playerId: string;
    name: string;
    wagered: boolean;
    answered: boolean;
    revealed: boolean;
    /** Host: once wagered. Players: once revealed. */
    wager?: number;
    /** Host: from the reveal stage. Players: once revealed. */
    response?: string;
    /** null until judged. */
    correct: boolean | null;
  }[];
};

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
  /** Whether this board has a final round clue. */
  hasFinal: boolean;
  /** Present while phase is "final". */
  final: FinalView | null;
};

export type Ack = (res: { ok: true; [k: string]: unknown } | { ok: false; error: string }) => void;
