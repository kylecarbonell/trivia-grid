-- Board content: a board has categories, each category has clues.
CREATE TABLE boards (
  id              SERIAL PRIMARY KEY,
  title           TEXT NOT NULL,
  -- Optional final round clue (all three set, or all NULL).
  final_category  TEXT,
  final_question  TEXT,
  final_answer    TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE categories (
  id        SERIAL PRIMARY KEY,
  board_id  INT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  title     TEXT NOT NULL,
  position  INT NOT NULL
);
CREATE INDEX categories_board_idx ON categories(board_id, position);

CREATE TABLE clues (
  id           SERIAL PRIMARY KEY,
  category_id  INT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  value        INT NOT NULL CHECK (value > 0),
  question     TEXT NOT NULL,
  answer       TEXT NOT NULL,
  position     INT NOT NULL
);
CREATE INDEX clues_category_idx ON clues(category_id, position);

-- Live games: one row per hosted session. Players join with `code`;
-- the host proves ownership with a key whose SHA-256 is stored here.
CREATE TABLE games (
  id             SERIAL PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE,
  -- 'trivia' games use board_id; 'spin' (Spin & Solve) games use puzzle_set_id.
  -- Both kinds share the code space. (puzzle_sets and the Spin & Solve columns
  -- are added by the server's startup migrations, see server/src/migrate.ts.)
  board_id       INT REFERENCES boards(id),
  host_key_hash  TEXT NOT NULL,
  -- 'single' (everyone for themselves) or 'teams' (shared buzzer and score)
  mode           TEXT NOT NULL DEFAULT 'single',
  -- buzzer-only mode: players don't see clue text, the host reads it aloud
  hide_questions BOOLEAN NOT NULL DEFAULT false,
  timer_seconds  INT NOT NULL DEFAULT 10,
  -- buzzers stay locked this long after a clue opens so the host can read it (0 = off)
  buzz_delay_seconds INT NOT NULL DEFAULT 3,
  theme          TEXT NOT NULL DEFAULT 'classic',
  -- false while players are joining (lobby); true once the host presses Start game
  started        BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE game_teams (
  id        TEXT PRIMARY KEY,
  game_id   INT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  score     INT NOT NULL DEFAULT 0,
  position  INT NOT NULL
);
CREATE INDEX game_teams_game_idx ON game_teams(game_id);

CREATE TABLE game_players (
  id         TEXT PRIMARY KEY,
  game_id    INT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  -- single mode only; in team mode the team holds the score
  score      INT NOT NULL DEFAULT 0,
  team_id    TEXT REFERENCES game_teams(id) ON DELETE SET NULL,
  joined_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX game_players_game_idx ON game_players(game_id);

CREATE TABLE game_used_clues (
  game_id  INT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  clue_id  INT NOT NULL REFERENCES clues(id) ON DELETE CASCADE,
  PRIMARY KEY (game_id, clue_id)
);
