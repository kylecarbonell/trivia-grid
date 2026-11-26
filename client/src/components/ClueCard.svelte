<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { fade, scale } from "svelte/transition";
  import type { ActiveClue, Phase } from "../lib/types";

  type Props = {
    active: ActiveClue;
    phase: Phase;
    /** Controls rendered under the card (host buttons, player buzzer). */
    children?: Snippet;
  };
  let { active, phase, children }: Props = $props();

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

<div class="overlay" transition:fade={{ duration: 200 }}>
  <div class="stage" in:scale={{ start: 0.35, duration: 450 }} out:scale={{ start: 0.6, duration: 250 }}>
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
    background: rgba(6, 8, 22, 0.82);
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
    font-size: clamp(1.25rem, 4vw, 2.6rem);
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
    color: var(--mint);
  }
  .front .big {
    font-size: clamp(3rem, 12vw, 7rem);
  }
  .front.answer {
    background: linear-gradient(160deg, #19a57b 0%, #0d6b52 100%);
    color: #effff9;
  }
  .back {
    background: linear-gradient(160deg, #3a2fa6 0%, #20186b 100%);
    transform: rotateY(180deg);
  }
  .listen {
    font-size: clamp(2rem, 8vw, 3.5rem);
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
