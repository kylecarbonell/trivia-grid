<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { fade, scale } from "svelte/transition";
  import type { ActiveClue, Phase } from "../lib/types";

  type Props = {
    active: ActiveClue;
    phase: Phase;
    /** Controls rendered under the card (host buttons, player buzzer). */
    children?: Snippet;
    /** Bigger card and text for the shared big screen. */
    large?: boolean;
    /** Shake the card (a wrong answer). */
    shake?: boolean;
  };
  let { active, phase, children, large = false, shake = false }: Props = $props();

  // The card spins on its Y axis:
  //   0deg   front face shows the dollar value (the tile you clicked)
  //   180deg back face shows the question
  //   360deg front face again — by now its content has swapped to the answer
  // The swap happens while the front is facing away, so it's never seen.
  let entered = $state(false);
  onMount(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => (entered = true)));
    return () => cancelAnimationFrame(id);
  });
  const rotation = $derived(!entered ? 0 : phase === "answer" ? 360 : 180);
  const answerShown = $derived(phase === "answer" && active.answer);
</script>

<div class="overlay" class:large transition:fade={{ duration: 200 }}>
  <div class="stage" class:shake in:scale={{ start: 0.35, duration: 450 }} out:scale={{ start: 0.6, duration: 250 }}>
    <div class="meta">
      <span>{active.categoryTitle}</span>
      <span class="value">{active.value}</span>
    </div>

    <div class="card" style:transform={`rotateY(${rotation}deg)`}>
      <div class="face front" class:answer={answerShown}>
        {#if answerShown}
          <small>Answer</small>
          <p>{active.answer}</p>
        {:else}
          <p class="big">{active.value}</p>
        {/if}
      </div>
      <div class="face back">
        {#if active.question !== undefined}
          <p>{active.question}</p>
        {:else}
          <!-- Buzzer-only mode: the host reads the clue aloud. -->
          <span class="listen" aria-hidden="true">🎤</span>
          <p>Listen to the host</p>
          <small>Buzz when you know it</small>
        {/if}
      </div>
    </div>

    {#if children}
      <div class="controls">{@render children()}</div>
    {/if}
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 10;
    display: grid;
    place-items: center;
    padding: 1rem;
    background: var(--overlay);
    backdrop-filter: blur(6px);
    overflow-y: auto;
  }

  .stage {
    width: min(900px, 100%);
    display: grid;
    gap: 1rem;
    perspective: 1600px;
  }

  .meta {
    display: flex;
    justify-content: space-between;
    font-family: var(--display);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
  }
  .meta .value {
    color: var(--mint);
  }

  .card {
    position: relative;
    aspect-ratio: 16 / 9;
    transform-style: preserve-3d;
    transition: transform 800ms cubic-bezier(0.45, 0.05, 0.2, 1);
  }

  .face {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    gap: 0.5rem;
    padding: clamp(1rem, 5vw, 3.5rem);
    border-radius: 20px;
    text-align: center;
    backface-visibility: hidden;
    box-shadow: 0 30px 80px rgba(0, 0, 0, 0.5);
  }
  .face p {
    margin: 0;
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.4rem, 4.48vw, 2.91rem);
    line-height: 1.2;
    text-wrap: balance;
  }
  .face small {
    text-transform: uppercase;
    letter-spacing: 0.2em;
    font-weight: 600;
    opacity: 0.75;
  }

  .front {
    background: var(--tile);
    color: var(--tile-ink);
  }
  .front .big {
    font-size: clamp(3.36rem, 13.44vw, 7.84rem);
  }
  .front.answer {
    background: var(--card-answer);
    color: var(--card-answer-ink);
  }
  .back {
    background: var(--card-back);
    transform: rotateY(180deg);
  }
  .listen {
    font-size: clamp(2.24rem, 8.96vw, 3.92rem);
  }

  /* Big screen: use most of the TV. */
  /* Wide as the TV allows, but short enough (16:9 card) to leave room for the
     header line and the answering banner below it. */
  .large .stage {
    width: min(1400px, 94vw, calc((100vh - 15rem) * 16 / 9));
    gap: 0.75rem;
  }
  .large .meta {
    font-size: 1.79rem;
  }
  .large .face p {
    font-size: clamp(2.24rem, 4.7vw, 4.7rem);
  }
  .large .front .big {
    font-size: clamp(5.6rem, 13.44vw, 11.2rem);
  }

  /* Wrong answer: a quick side-to-side shake. */
  .shake {
    animation: shake 600ms cubic-bezier(0.36, 0.07, 0.19, 0.97);
  }
  @keyframes shake {
    10%,
    90% {
      transform: translateX(-4px);
    }
    20%,
    80% {
      transform: translateX(8px);
    }
    30%,
    50%,
    70% {
      transform: translateX(-16px);
    }
    40%,
    60% {
      transform: translateX(16px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .shake {
      animation: none;
    }
  }

  .controls {
    display: grid;
    gap: 0.75rem;
  }

  @media (prefers-reduced-motion: reduce) {
    .card {
      transition-duration: 1ms;
    }
  }
</style>
