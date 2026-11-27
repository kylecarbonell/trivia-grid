<script lang="ts">
  import type { SurveyAnswerSlot } from "../../lib/survey";

  /**
   * The survey board: numbered slots that flip over to show the answer and its
   * points. Host mode shows hidden answers faintly and makes slots clickable.
   */
  type Props = {
    answers: SurveyAnswerSlot[];
    large?: boolean;
    /** Host: click a hidden answer to reveal it. */
    onPick?: (index: number) => void;
    /** Host: whether picking is allowed right now. */
    pickable?: boolean;
  };
  let { answers, large = false, onPick, pickable = false }: Props = $props();

  // Two columns once there are more than four answers (top answers down the left).
  const cols = $derived(answers.length > 4 ? 2 : 1);
  const rows = $derived(Math.ceil(answers.length / cols));
</script>

<ol class="board" class:large style:--rows={rows} style:--cols={cols}>
  {#each answers as a, i (i)}
    <li>
      <button
        class="slot"
        class:flipped={a.revealed}
        class:uncounted={a.revealed && !a.counted}
        class:host={!!onPick}
        disabled={!onPick || !pickable || a.revealed}
        onclick={() => onPick?.(i)}
        aria-label={a.revealed ? `${a.rank}. ${a.text}, ${a.points} points` : onPick ? `Reveal ${a.rank}. ${a.text}` : `Answer ${a.rank}, hidden`}
      >
        <span class="card">
          <span class="face front">
            <span class="rank">{a.rank}</span>
            {#if onPick && a.text}<span class="peek">{a.text}<em>{a.points}</em></span>{/if}
          </span>
          <span class="face back">
            <span class="text">{a.text ?? ""}</span>
            <span class="pts">{a.points ?? ""}</span>
          </span>
        </span>
      </button>
    </li>
  {/each}
</ol>

<style>
  .board {
    list-style: none;
    margin: 0;
    padding: 0.6rem;
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    grid-template-rows: repeat(var(--rows), auto);
    grid-auto-flow: column;
    gap: 0.5rem;
    border-radius: var(--radius);
    background: var(--surface);
    border: 3px solid var(--border);
    box-shadow: inset 0 0 40px rgba(0, 0, 0, 0.35);
  }
  /* Phones: one column, so answers aren't cut off. */
  @media (max-width: 520px) {
    .board:not(.large) {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: none;
      grid-auto-flow: row;
      gap: 0.4rem;
    }
    .board:not(.large) .card {
      height: 2.9rem;
    }
  }
  .large {
    gap: clamp(0.4rem, 1vh, 0.9rem);
    padding: clamp(0.6rem, 1.4vh, 1.2rem);
    border-width: 5px;
  }
  .slot {
    display: block;
    width: 100%;
    padding: 0;
    background: none;
    border: 0;
    perspective: 900px;
    cursor: default;
  }
  .slot.host:not(:disabled) {
    cursor: pointer;
  }
  .card {
    position: relative;
    display: block;
    height: 3.4rem;
    transition: transform 600ms cubic-bezier(0.4, 0.2, 0.2, 1);
    transform-style: preserve-3d;
  }
  .large .card {
    height: clamp(3.4rem, 9vh, 7rem);
  }
  .flipped .card {
    transform: rotateX(180deg);
  }
  .face {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    border-radius: 10px;
    backface-visibility: hidden;
    font-family: var(--display);
    font-weight: 700;
  }
  .front {
    justify-content: center;
    gap: 0.75rem;
    background: var(--tile);
    color: var(--tile-ink);
    border: 2px solid var(--border);
  }
  .rank {
    display: grid;
    place-items: center;
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 999px;
    background: var(--bg);
    font-size: 1.5rem;
  }
  .large .rank {
    width: clamp(2.4rem, 6vh, 4.6rem);
    height: clamp(2.4rem, 6vh, 4.6rem);
    font-size: clamp(1.5rem, 4vh, 3rem);
  }
  .peek {
    font-size: 1rem;
    opacity: 0.55;
    font-weight: 600;
    color: var(--text);
  }
  .peek em {
    margin-left: 0.5rem;
    font-style: normal;
    color: var(--muted);
  }
  .slot.host:not(:disabled):hover .front {
    border-color: var(--accent);
  }
  .slot.host:not(:disabled):hover .peek {
    opacity: 1;
  }
  .back {
    transform: rotateX(180deg);
    justify-content: space-between;
    padding: 0 1rem;
    background: var(--card-answer);
    color: var(--card-answer-ink);
    text-transform: uppercase;
    letter-spacing: 0.02em;
  }
  .uncounted .back {
    filter: saturate(0.35) brightness(0.8);
  }
  .text {
    font-size: 1.25rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pts {
    min-width: 2.6rem;
    padding: 0.15rem 0.5rem;
    border-radius: 8px;
    background: rgba(0, 0, 0, 0.25);
    text-align: center;
    font-size: 1.35rem;
  }
  .large .text {
    font-size: clamp(1.3rem, 4.2vh, 3.2rem);
  }
  .large .pts {
    font-size: clamp(1.3rem, 4.2vh, 3.2rem);
    min-width: 2.2em;
  }
  @media (prefers-reduced-motion: reduce) {
    .card {
      transition: none;
    }
  }
</style>
