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

/** host: runs the game · player: a phone with a buzzer · screen: the shared big-screen display */
export type Role = "host" | "player" | "screen";

/** single: everyone plays for themselves · teams: players share a team buzzer and score */
export type Mode = "single" | "teams";

/** Host settings that can change at any time during a game. */
export type GameOptionsView = {
  /** Players see only the category, value and buzzer; the host reads clues aloud. */
  hideQuestions: boolean;
  /** Length of the host's clue timer in seconds; 0 = no timer. */
  timerSeconds: number;
  /** Buzzers stay locked this many seconds after a clue opens, so the host can read it; 0 = off. */
  buzzDelaySeconds: number;
  /** Visual theme id (see client/src/lib/themes.ts). */
  theme: string;
};

/** board: picking a tile · clue: question showing, buzzers live · answer: answer revealed · final: final round */
export type Phase = "board" | "clue" | "answer" | "final";

/**
 * Final round stages:
 * wager  — category shown, contestants with points place a bet
 * answer — question shown, contestants type an answer before the timer ends
 * reveal — host reveals each contestant's answer and wager, and judges it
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
  /** Contestants in the round, in reveal order (lowest score first). */
  participants: {
    contestantId: string;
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
  /**
   * Players only: what the viewer's own side has entered so far, so every
   * teammate sees the team's current wager and answer.
   */
  mine?: { wager?: number; wagerBy?: string; response?: string; responseBy?: string };
};

export type Player = {
  id: string;
  name: string;
  /** Used in single mode; in team mode the team holds the score. */
  score: number;
  connected: boolean;
  /** Team mode only. */
  teamId: string | null;
};

export type Team = {
  id: string;
  name: string;
  score: number;
  position: number;
};

/**
 * Whoever holds a score and a buzzer: a player in single mode, a team in
 * team mode. Buzzing, judging, lockouts and the final round all work on these.
 */
export type Contestant = {
  id: string;
  name: string;
  score: number;
  memberIds: string[];
  /** Position among teams (for team colours); -1 in single mode. */
  teamIndex: number;
};

/**
 * What a client receives. Host and player get different views of the same
 * game: players never receive an answer until the host reveals it.
 */
export type GameView = {
  code: string;
  role: Role;
  mode: Mode;
  /** Mode and teams can only be changed before the first clue is played. */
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
  active: {
    clueId: number;
    categoryTitle: string;
    value: number;
    /** Left out for players while the clue is open if the host hides questions. */
    question?: string;
    answer?: string;
  } | null;
  /** Buzzers are locked while the host reads the clue; time left, measured when sent. */
  buzzLock: { remainingMs: number; durationMs: number } | null;
  /** Host-controlled countdown for the open clue. */
  timer: { remainingMs: number; durationMs: number; expired: boolean } | null;
  options: GameOptionsView;
  /** Contestant ids in the order they buzzed; the first is the one answering. */
  buzzOrder: string[];
  /** Contestant id -> name of the player who pressed the buzzer for them. */
  buzzedBy: Record<string, string>;
  /** Contestants who already answered this clue wrong and can't buzz again. */
  locked: string[];
  buzzersOpen: boolean;
  /** Whether this board has a final round clue. */
  hasFinal: boolean;
  /** Present while phase is "final". */
  final: FinalView | null;
  /** Most recent wrong answer; `seq` goes up each time, so screens can react once. */
  lastWrong: { seq: number; contestantId: string; name: string; value: number } | null;
  /** Players only: who this view was made for. */
  you?: { playerId: string; contestantId: string | null };
};

export type Ack = (res: { ok: true; [k: string]: unknown } | { ok: false; error: string }) => void;
