// Mirrors server/src/types.ts — the shape of what the server broadcasts.

export type Role = "host" | "player" | "screen";
export type Mode = "single" | "teams";
export type Phase = "board" | "clue" | "answer" | "final";
export type FinalStage = "wager" | "answer" | "reveal" | "done";

export type FinalParticipant = {
  contestantId: string;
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
  /** The viewer's own side's entries (players only). */
  mine?: { wager?: number; wagerBy?: string; response?: string; responseBy?: string };
};

export type Player = {
  id: string;
  name: string;
  score: number;
  connected: boolean;
  teamId: string | null;
};

/** A player in single mode, a team in team mode. */
export type Contestant = {
  id: string;
  name: string;
  score: number;
  memberIds: string[];
  /** Position among teams (for colours); -1 in single mode. */
  teamIndex: number;
};

export type ActiveClue = {
  clueId: number;
  categoryTitle: string;
  value: number;
  /** Missing for players while the clue is open in buzzer-only mode. */
  question?: string;
  answer?: string;
};

export type ClueTimer = { remainingMs: number; durationMs: number; expired: boolean };
export type GameOptions = { hideQuestions: boolean; timerSeconds: number; buzzDelaySeconds: number; theme: string };

export type GameView = {
  code: string;
  role: Role;
  mode: Mode;
  started: boolean;
  boardTitle: string;
  categories: {
    id: number;
    title: string;
    clues: { id: number; value: number; used: boolean }[];
  }[];
  players: Player[];
  contestants: Contestant[];
  phase: Phase;
  active: ActiveClue | null;
  timer: ClueTimer | null;
  /** Buzzers locked while the host reads the clue. */
  buzzLock: { remainingMs: number; durationMs: number } | null;
  options: GameOptions;
  /** Contestant ids in buzz order. */
  buzzOrder: string[];
  /** Contestant id -> name of the player who buzzed for them. */
  buzzedBy: Record<string, string>;
  locked: string[];
  buzzersOpen: boolean;
  hasFinal: boolean;
  final: FinalView | null;
  you?: { playerId: string; contestantId: string | null };
  /** Most recent wrong answer; `seq` goes up each time. */
  lastWrong: { seq: number; contestantId: string; name: string; value: number } | null;
};

export type BoardSummary = { id: number; title: string; categories: number; hasFinal?: boolean };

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
