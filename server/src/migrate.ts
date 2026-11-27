import { pool } from "./db.js";

/**
 * Schema changes made after the first release. db/init/*.sql only runs on an
 * empty database, so existing installs get new columns here, at startup.
 * Every statement must be safe to run repeatedly.
 */
const MIGRATIONS = [
  // Final round: one optional clue per board that players wager on.
  "ALTER TABLE boards ADD COLUMN IF NOT EXISTS final_category TEXT",
  "ALTER TABLE boards ADD COLUMN IF NOT EXISTS final_question TEXT",
  "ALTER TABLE boards ADD COLUMN IF NOT EXISTS final_answer TEXT",

  // Team mode: players share a team's buzzer and score.
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'single'",
  `CREATE TABLE IF NOT EXISTS game_teams (
     id        TEXT PRIMARY KEY,
     game_id   INT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
     name      TEXT NOT NULL,
     score     INT NOT NULL DEFAULT 0,
     position  INT NOT NULL
   )`,
  "CREATE INDEX IF NOT EXISTS game_teams_game_idx ON game_teams(game_id)",
  "ALTER TABLE game_players ADD COLUMN IF NOT EXISTS team_id TEXT REFERENCES game_teams(id) ON DELETE SET NULL",

  // Host options: buzzer-only mode and clue timer length.
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS hide_questions BOOLEAN NOT NULL DEFAULT false",
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS timer_seconds INT NOT NULL DEFAULT 10",

  // Visual theme chosen when the game is created.
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'classic'",

  // Games wait in a lobby until the host presses Start game.
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS started BOOLEAN NOT NULL DEFAULT false",

  // Seconds buzzers stay locked after a clue opens, so the host can read it.
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS buzz_delay_seconds INT NOT NULL DEFAULT 3",

  // Spin & Solve: puzzle sets, and games of a second kind sharing the code space.
  `CREATE TABLE IF NOT EXISTS puzzle_sets (
     id          SERIAL PRIMARY KEY,
     title       TEXT NOT NULL,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS puzzles (
     id        SERIAL PRIMARY KEY,
     set_id    INT NOT NULL REFERENCES puzzle_sets(id) ON DELETE CASCADE,
     category  TEXT NOT NULL,
     phrase    TEXT NOT NULL,
     position  INT NOT NULL
   )`,
  "CREATE INDEX IF NOT EXISTS puzzles_set_idx ON puzzles(set_id, position)",
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'trivia'",
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS puzzle_set_id INT REFERENCES puzzle_sets(id)",
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS spin_round INT NOT NULL DEFAULT 0",
  "ALTER TABLE games ALTER COLUMN board_id DROP NOT NULL",
];

// A starter puzzle set so Spin & Solve is playable on first boot.
const STARTER_PUZZLES: [string, string][] = [
  ["Phrase", "BETTER LATE THAN NEVER"],
  ["Food & Drink", "PEANUT BUTTER AND JELLY"],
  ["Fun & Games", "HIDE AND SEEK"],
  ["Thing", "ROLLER COASTER"],
  ["Event", "SURPRISE BIRTHDAY PARTY"],
  ["Around the House", "KITCHEN SINK"],
  ["Place", "NATIONAL PARK"],
  ["Phrase", "PIECE OF CAKE"],
];

export async function migrate() {
  for (const sql of MIGRATIONS) await pool.query(sql);

  const { rows } = await pool.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM puzzle_sets");
  if (rows[0].n === 0) {
    const set = await pool.query<{ id: number }>(
      "INSERT INTO puzzle_sets (title) VALUES ('Starter Puzzles') RETURNING id",
    );
    for (const [i, [category, phrase]] of STARTER_PUZZLES.entries()) {
      await pool.query("INSERT INTO puzzles (set_id, category, phrase, position) VALUES ($1, $2, $3, $4)", [
        set.rows[0].id,
        category,
        phrase,
        i,
      ]);
    }
  }
}
