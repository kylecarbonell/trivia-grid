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

  // Top Answers: survey sets (answers stored highest first as JSON) and games of a third kind.
  `CREATE TABLE IF NOT EXISTS survey_sets (
     id          SERIAL PRIMARY KEY,
     title       TEXT NOT NULL,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS survey_questions (
     id        SERIAL PRIMARY KEY,
     set_id    INT NOT NULL REFERENCES survey_sets(id) ON DELETE CASCADE,
     question  TEXT NOT NULL,
     answers   JSONB NOT NULL,
     position  INT NOT NULL
   )`,
  "CREATE INDEX IF NOT EXISTS survey_questions_set_idx ON survey_questions(set_id, position)",
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS survey_set_id INT REFERENCES survey_sets(id)",
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS survey_round INT NOT NULL DEFAULT 0",
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS survey_ramp BOOLEAN NOT NULL DEFAULT false",
  // Top Answers bonus round: 5 extra questions per set, played once per game.
  "ALTER TABLE survey_questions ADD COLUMN IF NOT EXISTS bonus BOOLEAN NOT NULL DEFAULT false",
  "ALTER TABLE games ADD COLUMN IF NOT EXISTS survey_bonus_done BOOLEAN NOT NULL DEFAULT false",
];

// Bonus round questions for the starter set.
const STARTER_BONUS: { question: string; answers: [string, number][] }[] = [
  { question: "Name a breakfast food", answers: [["Eggs", 34], ["Pancakes", 22], ["Cereal", 17], ["Bacon", 12], ["Toast", 9]] },
  { question: "Name something with wheels", answers: [["Car", 41], ["Bicycle", 23], ["Skateboard", 12], ["Bus", 10], ["Wagon", 6]] },
  { question: "Name a month with cold weather", answers: [["January", 38], ["December", 29], ["February", 21], ["November", 8]] },
  { question: "Name something people do at the beach", answers: [["Swim", 36], ["Sunbathe", 25], ["Build sandcastles", 16], ["Surf", 10], ["Read", 6]] },
  { question: "Name a fruit that's yellow", answers: [["Banana", 52], ["Lemon", 28], ["Pineapple", 9], ["Mango", 6]] },
];

// A starter survey set so Top Answers is playable on first boot.
const STARTER_SURVEYS: { question: string; answers: [string, number][] }[] = [
  {
    question: "Name something people bring to a picnic",
    answers: [["Sandwiches", 31], ["Blanket", 22], ["Basket", 14], ["Drinks", 11], ["Fruit", 8], ["Chips", 6]],
  },
  {
    question: "Name an animal you might see on a farm",
    answers: [["Cow", 36], ["Pig", 24], ["Horse", 15], ["Chicken", 12], ["Sheep", 7], ["Goat", 4]],
  },
  {
    question: "Name something you do right after waking up",
    answers: [["Brush teeth", 29], ["Check phone", 24], ["Shower", 16], ["Make coffee", 13], ["Use bathroom", 10], ["Stretch", 5]],
  },
  {
    question: "Name a topping people put on pizza",
    answers: [["Pepperoni", 38], ["Mushrooms", 17], ["Sausage", 13], ["Cheese", 11], ["Onions", 8], ["Pineapple", 7], ["Olives", 4]],
  },
  {
    question: "Name something you'd find in a kitchen drawer",
    answers: [["Forks", 30], ["Knives", 21], ["Spoons", 17], ["Can opener", 12], ["Scissors", 9], ["Rubber bands", 6]],
  },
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

  const surveys = await pool.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM survey_sets");
  if (surveys.rows[0].n === 0) {
    const set = await pool.query<{ id: number }>(
      "INSERT INTO survey_sets (title) VALUES ('Starter Surveys') RETURNING id",
    );
    const all = [...STARTER_SURVEYS.map((q) => ({ q, bonus: false })), ...STARTER_BONUS.map((q) => ({ q, bonus: true }))];
    for (const [i, { q, bonus }] of all.entries()) {
      const answers = q.answers.map(([text, points]) => ({ text, points }));
      await pool.query(
        "INSERT INTO survey_questions (set_id, question, answers, position, bonus) VALUES ($1, $2, $3, $4, $5)",
        [set.rows[0].id, q.question, JSON.stringify(answers), i, bonus],
      );
    }
  }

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
