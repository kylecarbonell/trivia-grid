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
];

export async function migrate() {
  for (const sql of MIGRATIONS) await pool.query(sql);
}
