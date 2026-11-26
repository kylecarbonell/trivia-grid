-- A starter board so the game is playable on first boot.
DO $$
DECLARE
  b INT;
  c INT;
BEGIN
  INSERT INTO boards (title, final_category, final_question, final_answer) VALUES (
    'Starter Board',
    'Famous Firsts',
    'In 1953, Edmund Hillary and this Sherpa mountaineer became the first people confirmed to reach the summit of Mount Everest.',
    'Tenzing Norgay'
  ) RETURNING id INTO b;

  INSERT INTO categories (board_id, title, position) VALUES (b, 'Space', 0) RETURNING id INTO c;
  INSERT INTO clues (category_id, value, question, answer, position) VALUES
    (c, 200,  'This planet is nicknamed the Red Planet.', 'Mars', 0),
    (c, 400,  'This is the largest planet in our solar system.', 'Jupiter', 1),
    (c, 600,  'This star is the closest one to Earth.', 'The Sun', 2),
    (c, 800,  'In 1969 this Apollo mission first landed humans on the Moon.', 'Apollo 11', 3),
    (c, 1000, 'In 2006 this body was reclassified as a dwarf planet.', 'Pluto', 4);

  INSERT INTO categories (board_id, title, position) VALUES (b, 'World Capitals', 1) RETURNING id INTO c;
  INSERT INTO clues (category_id, value, question, answer, position) VALUES
    (c, 200,  'The capital of France.', 'Paris', 0),
    (c, 400,  'The capital of Japan.', 'Tokyo', 1),
    (c, 600,  'The capital of Canada.', 'Ottawa', 2),
    (c, 800,  'The capital of Australia.', 'Canberra', 3),
    (c, 1000, 'The capital of Kazakhstan.', 'Astana', 4);

  INSERT INTO categories (board_id, title, position) VALUES (b, 'Animal Kingdom', 2) RETURNING id INTO c;
  INSERT INTO clues (category_id, value, question, answer, position) VALUES
    (c, 200,  'The fastest land animal.', 'The cheetah', 0),
    (c, 400,  'A group of lions is called this.', 'A pride', 1),
    (c, 600,  'The only mammal capable of true, sustained flight.', 'The bat', 2),
    (c, 800,  'The number of hearts an octopus has.', 'Three', 3),
    (c, 1000, 'This seabird has the largest wingspan of any living bird.', 'The wandering albatross', 4);

  INSERT INTO categories (board_id, title, position) VALUES (b, 'Inventions', 3) RETURNING id INTO c;
  INSERT INTO clues (category_id, value, question, answer, position) VALUES
    (c, 200,  'He received the 1876 patent for the telephone.', 'Alexander Graham Bell', 0),
    (c, 400,  'These brothers made the first powered airplane flight in 1903.', 'The Wright brothers', 1),
    (c, 600,  'He introduced movable-type printing to Europe around 1440.', 'Johannes Gutenberg', 2),
    (c, 800,  'He proposed the World Wide Web in 1989.', 'Tim Berners-Lee', 3),
    (c, 1000, 'He discovered penicillin in 1928.', 'Alexander Fleming', 4);

  INSERT INTO categories (board_id, title, position) VALUES (b, 'Words', 4) RETURNING id INTO c;
  INSERT INTO clues (category_id, value, question, answer, position) VALUES
    (c, 200,  'A word that reads the same forwards and backwards, like "level".', 'A palindrome', 0),
    (c, 400,  'A word meaning the opposite of another word.', 'An antonym', 1),
    (c, 600,  'This punctuation mark looks like a period above a comma.', 'A semicolon', 2),
    (c, 800,  'The language with the most native speakers in the world.', 'Mandarin Chinese', 3),
    (c, 1000, 'The study of the origin and history of words.', 'Etymology', 4);
END $$;
