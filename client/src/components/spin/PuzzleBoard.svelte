<script lang="ts">
  /**
   * The puzzle board: a fixed grid of 4 rows (12, 14, 14, 12 tiles, so the
   * corners are cut). The phrase is wrapped word by word, centred, and placed
   * in the middle rows when it's short. Unused tiles are blank coloured
   * tiles; letter slots are white, and flip over (with a flash) when the
   * letter is called. Phrases too long for that shape get full 14-tile rows.
   */
  type Props = {
    /** Phrase with hidden letters as "_". */
    board: string;
    category: string;
    /** Host only: show hidden letters faintly so the host can follow along. */
    answer?: string;
    /** Bigger tiles for the big screen. */
    large?: boolean;
  };
  let { board, category, answer, large = false }: Props = $props();

  const COLS = 14;
  /** Usable tiles per row on the standard board (rows 0 and 3 lose a tile at each end). */
  const CAPS = [12, 14, 14, 12];
  /** Rows to try, fewest first; short phrases sit in the middle. */
  const LAYOUTS = [[1], [1, 2], [0, 1, 2], [1, 2, 3], [0, 1, 2, 3]];

  type Word = { text: string; start: number };
  type Cell = { kind: "off" | "empty" | "letter" | "punct"; ch: string; index: number };

  /** Greedily wrap words into lines with these capacities; null if they don't all fit. */
  function wrap(words: Word[], caps: number[]): Word[][] | null {
    const lines: Word[][] = [];
    let line: Word[] = [];
    let len = 0;
    for (const w of words) {
      const cap = caps[lines.length];
      if (cap === undefined) return null;
      const needed = line.length ? len + 1 + w.text.length : w.text.length;
      if (needed <= cap) {
        line.push(w);
        len = needed;
        continue;
      }
      if (!line.length) return null; // a single word wider than this row
      lines.push(line);
      const next = caps[lines.length];
      if (next === undefined || w.text.length > next) return null;
      line = [w];
      len = w.text.length;
    }
    if (line.length) lines.push(line);
    return lines;
  }

  const grid = $derived.by(() => {
    const words: Word[] = [];
    let i = 0;
    for (const text of board.split(" ")) {
      if (text) words.push({ text, start: i });
      i += text.length + 1;
    }

    let rows: number[] = [];
    let lines: Word[][] | null = null;
    for (const layout of LAYOUTS) {
      const attempt = wrap(words, layout.map((r) => CAPS[r]));
      if (attempt && attempt.length === layout.length) {
        lines = attempt;
        rows = layout;
        break;
      }
    }
    // Too long for the standard board: as many full-width rows as it takes.
    const standard = !!lines;
    if (!lines) {
      lines = wrap(words, Array(8).fill(COLS)) ?? [words];
      rows = lines.map((_, k) => k);
    }
    const rowCount = standard ? 4 : lines.length;

    const out: Cell[][] = [];
    for (let r = 0; r < rowCount; r++) {
      const cut = standard && (r === 0 || r === 3);
      out.push(
        Array.from({ length: COLS }, (_, c): Cell => ({
          kind: cut && (c === 0 || c === COLS - 1) ? "off" : "empty",
          ch: "",
          index: -1,
        })),
      );
    }
    lines.forEach((line, k) => {
      const r = rows[k];
      const width = line.reduce((n, w) => n + w.text.length, 0) + line.length - 1;
      let c = Math.max(0, Math.floor((COLS - width) / 2));
      for (const w of line) {
        for (let j = 0; j < w.text.length && c < COLS; j++) {
          const ch = w.text[j];
          const slot = ch === "_" || (ch >= "A" && ch <= "Z");
          out[r][c++] = { kind: slot ? "letter" : "punct", ch, index: w.start + j };
        }
        c++;
      }
    });
    return out;
  });
</script>

<div class="puzzle" class:large>
  <div class="frame">
    <div class="rows">
      {#each grid as row, r (r)}
        {#each row as cell, c (`${r}-${c}`)}
          {#if cell.kind === "off"}
            <span class="tile off"></span>
          {:else if cell.kind === "empty"}
            <span class="tile empty"></span>
          {:else if cell.kind === "punct"}
            <!-- punctuation is always visible -->
            <span class="tile"><span class="face plain">{cell.ch}</span></span>
          {:else}
            <span class="tile" class:shown={cell.ch !== "_"}>
              <span class="inner">
                <span class="face front">
                  {#if answer && cell.ch === "_"}<span class="hint">{answer[cell.index]}</span>{/if}
                </span>
                <span class="face back">{cell.ch !== "_" ? cell.ch : (answer?.[cell.index] ?? "")}</span>
              </span>
            </span>
          {/if}
        {/each}
      {/each}
    </div>
    <p class="category">{category}</p>
  </div>
</div>

<style>
  /* Tiles size to the width available (container query), up to a maximum. */
  .puzzle {
    container-type: inline-size;
    width: 100%;
    --max-tile: 2.9rem;
  }
  /* Big screen: limited by height too, so board + wheel fit on one TV screen. */
  .large {
    --max-tile: var(--puzzle-tile, min(5rem, 8.2vh));
  }
  .frame {
    /* 14 tiles + 13 gaps + padding + border ≈ 16.6 tiles wide. */
    --t: min(var(--max-tile), calc(100cqw / 16.6));
    width: fit-content;
    margin: 0 auto;
    display: grid;
    gap: calc(var(--t) * 0.3);
    justify-items: center;
  }
  .rows {
    display: grid;
    grid-template-columns: repeat(14, var(--t));
    gap: calc(var(--t) * 0.12);
    padding: calc(var(--t) * 0.35);
    border-radius: calc(var(--t) * 0.35);
    background: linear-gradient(180deg, #1b1f3f, #0e1128);
    border: calc(var(--t) * 0.12) solid var(--mint);
    box-shadow:
      0 0 0 calc(var(--t) * 0.06) rgba(0, 0, 0, 0.5),
      0 calc(var(--t) * 0.3) calc(var(--t) * 0.8) rgba(0, 0, 0, 0.45);
    perspective: 900px;
  }
  .tile {
    width: var(--t);
    height: calc(var(--t) * 1.3);
  }
  .off {
    visibility: hidden;
  }
  /* Unused tile: solid theme colour. */
  .empty {
    border-radius: calc(var(--t) * 0.1);
    background: var(--tile);
    box-shadow: inset 0 calc(var(--t) * -0.06) 0 rgba(0, 0, 0, 0.3);
  }
  .inner {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    transform-style: preserve-3d;
    transition: transform 650ms cubic-bezier(0.3, 1.4, 0.5, 1);
  }
  .shown .inner {
    transform: rotateY(180deg);
  }
  .face {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    border-radius: calc(var(--t) * 0.1);
    backface-visibility: hidden;
    font-family: var(--display);
    font-weight: 800;
    font-size: calc(var(--t) * 0.86);
    line-height: 1;
    background: #fffdf5;
    color: #14112a;
    box-shadow: inset 0 calc(var(--t) * -0.06) 0 rgba(0, 0, 0, 0.18);
  }
  /* Hidden letter: a blank white tile; the letter is on the back. */
  .back {
    transform: rotateY(180deg);
  }
  /* A called letter flashes as it turns. */
  .shown .back {
    animation: lit 1.1s ease-out;
  }
  @keyframes lit {
    0%,
    35% {
      background: var(--mint);
      box-shadow: 0 0 calc(var(--t) * 0.5) var(--mint);
    }
    100% {
      background: #fffdf5;
    }
  }
  .hint {
    color: #14112a;
    opacity: 0.28;
    font-size: 0.85em;
  }
  .plain {
    position: static;
    width: 100%;
    height: 100%;
  }
  .category {
    margin: 0;
    padding: calc(var(--t) * 0.12) calc(var(--t) * 0.7);
    border-radius: calc(var(--t) * 0.2);
    background: var(--surface-2);
    border: 2px solid var(--border);
    font-family: var(--display);
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    font-size: max(1rem, calc(var(--t) * 0.55));
  }
  @media (prefers-reduced-motion: reduce) {
    .inner {
      transition-duration: 1ms;
    }
    .shown .back {
      animation: none;
    }
  }
</style>
