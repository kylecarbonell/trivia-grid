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
];

export async function migrate() {
  for (const sql of MIGRATIONS) await pool.query(sql);
}
