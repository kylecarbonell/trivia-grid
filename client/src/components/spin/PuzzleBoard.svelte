<script lang="ts">
  /**
   * The puzzle: letter tiles laid out word by word. Hidden letters are blank
   * tiles; when a letter is called the tile flips over to show it. Spaces and
   * punctuation always show.
   */
  type Props = {
    /** Phrase with hidden letters as "_". */
    board: string;
    category: string;
    /** Host only: show hidden letters faintly so the host can follow along. */
    answer?: string;
    /** Bigger tiles for the big screen. */
    large?: boolean;
    /** Most tiles in one row. */
    maxCols?: number;
  };
  let { board, category, answer, large = false, maxCols = 14 }: Props = $props();

  type Cell = { ch: string; index: number };

  // Greedily fill rows with whole words.
  const rows = $derived.by(() => {
    const out: Cell[][] = [];
    let row: Cell[] = [];
    let i = 0;
    for (const word of board.split(" ")) {
      const cells = [...word].map((ch, k) => ({ ch, index: i + k }));
      i += word.length + 1;
      const needed = row.length ? row.length + 1 + cells.length : cells.length;
      if (row.length && needed > maxCols) {
        out.push(row);
        row = [];
      }
      if (row.length) row.push({ ch: " ", index: -1 });
      row.push(...cells);
    }
    if (row.length) out.push(row);
    return out;
  });

  const isLetterSlot = (ch: string) => ch === "_" || (ch >= "A" && ch <= "Z");
</script>

<div class="puzzle" class:large>
  <div class="rows">
    {#each rows as row, r (r)}
      <div class="row">
        {#each row as cell, c (`${r}-${c}`)}
          {#if cell.ch === " "}
            <span class="gap"></span>
          {:else if isLetterSlot(cell.ch)}
            <span class="tile" class:shown={cell.ch !== "_"}>
              <span class="inner">
                <span class="face front">
                  {#if answer && cell.ch === "_"}<span class="hint">{answer[cell.index]}</span>{/if}
                </span>
                <span class="face back">{cell.ch !== "_" ? cell.ch : answer?.[cell.index] ?? ""}</span>
              </span>
            </span>
          {:else}
            <!-- punctuation is always visible -->
            <span class="tile punct"><span class="face plain">{cell.ch}</span></span>
          {/if}
        {/each}
      </div>
    {/each}
  </div>
  <p class="category">{category}</p>
</div>

<style>
  .puzzle {
    --tile-w: clamp(1.4rem, 6vw, 2.6rem);
    display: grid;
    gap: 0.75rem;
    justify-items: center;
  }
  /* Big screen: limited by height too, so board + wheel fit on one TV screen. */
  .large {
    --tile-w: var(--puzzle-tile, clamp(2rem, min(5.4vw, 7.4vh), 5.2rem));
  }
  .rows {
    display: grid;
    gap: calc(var(--tile-w) * 0.12);
    justify-items: center;
    padding: calc(var(--tile-w) * 0.3);
    border-radius: 18px;
    background: var(--surface);
    border: 2px solid var(--border);
    perspective: 800px;
  }
  .row {
    display: flex;
    gap: calc(var(--tile-w) * 0.1);
  }
  .gap {
    width: calc(var(--tile-w) * 0.6);
  }
  .tile {
    width: var(--tile-w);
    height: calc(var(--tile-w) * 1.25);
  }
  .inner {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    transform-style: preserve-3d;
    transition: transform 600ms cubic-bezier(0.3, 1.4, 0.5, 1);
  }
  .shown .inner {
    transform: rotateY(180deg);
  }
  .face {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    border-radius: 6px;
    backface-visibility: hidden;
    font-family: var(--display);
    font-weight: 700;
    font-size: calc(var(--tile-w) * 0.7);
  }
  /* Hidden letter: a lit, empty tile. */
  .front {
    background: var(--tile);
    box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.25);
  }
  .back {
    background: #fffdf5;
    color: #14112a;
    transform: rotateY(180deg);
  }
  .hint {
    color: var(--tile-ink);
    opacity: 0.45;
    font-size: 0.8em;
  }
  .plain {
    position: static;
    width: 100%;
    height: 100%;
    background: #fffdf5;
    color: #14112a;
  }
  .category {
    margin: 0;
    padding: 0.35rem 1.1rem;
    border-radius: 999px;
    background: var(--surface-2);
    font-family: var(--display);
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    font-size: calc(var(--tile-w) * 0.42);
  }
  @media (prefers-reduced-motion: reduce) {
    .inner {
      transition-duration: 1ms;
    }
  }
</style>
