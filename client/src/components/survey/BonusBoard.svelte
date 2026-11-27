<script lang="ts">
  import type { SurveyBonus } from "../../lib/survey";

  /**
   * The bonus round board: two columns (first and second turn) of five answers
   * each, with points. Cards flip over as the host reveals them.
   */
  type Props = { bonus: SurveyBonus; target: number; large?: boolean };
  let { bonus, target, large = false }: Props = $props();
</script>

<div class="bonus-board" class:large>
  {#each bonus.columns as col, t (t)}
    <div class="col" class:active={bonus.turn === t && bonus.stage === "turn"}>
      <span class="who">{bonus.playerNames[t]}</span>
      <ol>
        {#each col as cell, i (i)}
          <li class:current={bonus.stage === "turn" && bonus.turn === t && bonus.current === i}>
            <span class="card" class:flipped={cell.revealed}>
              <span class="face front">
                {#if cell.text !== undefined && !cell.revealed}
                  <!-- host preview -->
                  <span class="peek">{cell.matched ? cell.text : "No match"}<em>{cell.points}</em></span>
                {:else if cell.entered}
                  <span class="dot">●</span>
                {/if}
              </span>
              <span class="face back" class:miss={cell.matched === false}>
                <span class="text">{cell.matched ? cell.text : "No match"}</span>
                <span class="pts">{cell.points ?? 0}</span>
              </span>
            </span>
          </li>
        {/each}
      </ol>
    </div>
  {/each}
  <div class="total">
    <span>Total</span>
    <strong class:hit={bonus.total >= target}>{bonus.total}</strong>
    <small>of {target}</small>
  </div>
</div>

<style>
  .bonus-board {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.6rem 1rem;
    padding: 0.75rem;
    border-radius: var(--radius);
    background: var(--surface);
    border: 3px solid var(--border);
  }
  .large {
    gap: 1vh 2vw;
    padding: 1.5vh 1.5vw;
    border-width: 5px;
  }
  .col {
    display: grid;
    gap: 0.4rem;
    min-width: 0;
  }
  .who {
    text-align: center;
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.1rem;
    color: var(--muted);
  }
  .large .who {
    font-size: clamp(1.2rem, 3vh, 2.2rem);
  }
  .col.active .who {
    color: var(--accent);
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }
  li {
    perspective: 900px;
    border-radius: 10px;
  }
  li.current {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  .card {
    position: relative;
    display: block;
    height: 2.8rem;
    transition: transform 600ms cubic-bezier(0.4, 0.2, 0.2, 1);
    transform-style: preserve-3d;
  }
  .large .card {
    height: clamp(2.8rem, 8.5vh, 6.4rem);
  }
  .card.flipped {
    transform: rotateX(180deg);
  }
  .face {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 0.8rem;
    border-radius: 10px;
    backface-visibility: hidden;
    font-family: var(--display);
    font-weight: 700;
  }
  .front {
    justify-content: center;
    background: var(--tile);
    color: var(--tile-ink);
    border: 2px solid var(--border);
  }
  .peek {
    display: flex;
    gap: 0.6rem;
    opacity: 0.6;
    color: var(--text);
    font-size: 1rem;
  }
  .peek em {
    font-style: normal;
    color: var(--muted);
  }
  .dot {
    color: var(--muted);
    font-size: 0.9rem;
  }
  .back {
    transform: rotateX(180deg);
    background: var(--card-answer);
    color: var(--card-answer-ink);
    text-transform: uppercase;
  }
  .back.miss {
    background: var(--surface-2);
    color: var(--muted);
  }
  .text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 1.15rem;
  }
  .pts {
    padding: 0.1rem 0.5rem;
    border-radius: 8px;
    background: rgba(0, 0, 0, 0.25);
    font-size: 1.25rem;
  }
  .large .text,
  .large .pts {
    font-size: clamp(1.2rem, 3.8vh, 3rem);
  }
  .total {
    grid-column: 1 / -1;
    display: flex;
    justify-content: center;
    align-items: baseline;
    gap: 0.6rem;
    font-family: var(--display);
    font-size: 1.2rem;
  }
  .large .total {
    font-size: clamp(1.3rem, 3.4vh, 2.6rem);
  }
  .total strong {
    font-size: 1.8em;
    color: var(--accent);
  }
  .total strong.hit {
    color: var(--mint);
  }
  .total small {
    color: var(--muted);
  }
  @media (prefers-reduced-motion: reduce) {
    .card {
      transition: none;
    }
  }
</style>
