<script lang="ts">
  import type { GameView } from "../lib/types";

  type Props = {
    view: GameView;
    /** Only the host passes this; players see a read-only board. */
    onPick?: (clueId: number) => void;
    /** Stretch to fill the parent's height (big screen) instead of fixed tile shapes. */
    fit?: boolean;
  };
  let { view, onPick, fit = false }: Props = $props();

  const rows = $derived(Math.max(0, ...view.categories.map((c) => c.clues.length)));
</script>

<div
  class="board"
  class:fit
  style:--cols={view.categories.length}
  style:--rows={rows}
>
  {#each view.categories as cat (cat.id)}
    <div class="category">{cat.title}</div>
  {/each}

  {#each Array.from({ length: rows }, (_, r) => r) as r (r)}
    {#each view.categories as cat (cat.id)}
      {@const clue = cat.clues[r]}
      {#if clue}
        {@const isActive = view.active?.clueId === clue.id}
        <button
          class="tile"
          class:flipped={clue.used || isActive}
          disabled={!onPick || clue.used || view.phase !== "board"}
          onclick={() => onPick?.(clue.id)}
          aria-label={`${cat.title} for ${clue.value}${clue.used ? " (played)" : ""}`}
        >
          <span class="inner">
            <span class="face front">{clue.value}</span>
            <span class="face back"></span>
          </span>
        </button>
      {:else}
        <div></div>
      {/if}
    {/each}
  {/each}
</div>

<style>
  .board {
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    gap: 0.6rem;
    perspective: 1200px;
  }

  .category {
    display: grid;
    place-items: center;
    text-align: center;
    min-height: 4.5rem;
    padding: 0.5rem;
    border-radius: var(--radius);
    background: var(--surface-2);
    font-family: var(--display);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    font-size: clamp(0.78rem, 1.79vw, 1.12rem);
  }

  /* The tile is a 3D card: front shows the value, back is the "played" face. */
  .tile {
    padding: 0;
    background: none;
    aspect-ratio: 16 / 10;
    border-radius: var(--radius);
  }
  /* Big screen: rows share the available height, so the whole board fits on the TV. */
  .board.fit {
    height: 100%;
    grid-template-rows: auto repeat(var(--rows), minmax(0, 1fr));
  }
  .fit .tile {
    aspect-ratio: auto;
    min-height: 0;
  }
  .fit .front {
    font-size: clamp(1.34rem, 5.04vh, 3.81rem);
  }
  .fit .category {
    min-height: 0;
    font-size: clamp(0.9rem, 2.13vh, 1.46rem);
    padding: 0.7rem 0.5rem;
  }
  .tile:disabled {
    opacity: 1;
    cursor: default;
  }
  .tile:hover:not(:disabled) .inner {
    transform: translateZ(18px);
    box-shadow: 0 0 0 2px var(--mint);
  }

  .inner {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    border-radius: inherit;
    transform-style: preserve-3d;
    transition:
      transform 650ms cubic-bezier(0.3, 1.4, 0.5, 1),
      box-shadow 150ms ease;
  }
  .tile.flipped .inner {
    transform: rotateX(180deg);
  }

  .face {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    border-radius: inherit;
    backface-visibility: hidden;
  }
  .front {
    background: var(--tile);
    color: var(--tile-ink);
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.12rem, 3.81vw, 2.69rem);
    text-shadow: 0 2px 0 rgba(0, 0, 0, 0.4);
  }
  .back {
    background: var(--tile-used);
    transform: rotateX(180deg);
    border: 1px dashed var(--border);
  }
</style>
