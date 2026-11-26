<script lang="ts">
  import { onMount } from "svelte";
  import type { ClueTimer } from "../lib/types";

  type Props = { timer: ClueTimer };
  let { timer }: Props = $props();

  // The server sends time *remaining*, so device clocks don't need to agree.
  let endsAt = $state(0);
  let now = $state(Date.now());
  $effect(() => {
    endsAt = Date.now() + timer.remainingMs;
  });
  onMount(() => {
    const id = setInterval(() => (now = Date.now()), 100);
    return () => clearInterval(id);
  });

  const msLeft = $derived(timer.expired ? 0 : Math.max(0, endsAt - now));
  const done = $derived(timer.expired || msLeft === 0);
</script>

<div class="timer" class:done class:low={!done && msLeft < 3_000} role="timer" aria-live="polite">
  <span class="count">{done ? "Time's up!" : `${Math.ceil(msLeft / 1000)}s`}</span>
  <div class="track" aria-hidden="true">
    <div class="fill" style:width={`${(msLeft / timer.durationMs) * 100}%`}></div>
  </div>
</div>

<style>
  .timer {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 0.75rem;
  }
  .count {
    min-width: 4.5ch;
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.4rem;
    color: var(--mint);
  }
  .low .count {
    color: var(--accent);
  }
  .done .count {
    color: var(--danger);
  }
  .track {
    height: 10px;
    border-radius: 999px;
    background: var(--surface-2);
    overflow: hidden;
  }
  .fill {
    height: 100%;
    background: linear-gradient(90deg, var(--accent), var(--mint));
    transition: width 100ms linear;
  }
</style>
