<script lang="ts">
  import { onMount } from "svelte";

  /**
   * "Get ready… 3, 2, 1" while buzzers are locked so the host can read the
   * clue. The server sends time remaining, so device clocks don't need to agree.
   */
  type Props = {
    lock: { remainingMs: number; durationMs: number };
    /** Text before the number, e.g. "Get ready…" or "Buzzers open in". */
    label?: string;
    large?: boolean;
  };
  let { lock, label = "Get ready…", large = false }: Props = $props();

  let endsAt = $state(0);
  let now = $state(Date.now());
  $effect(() => {
    endsAt = Date.now() + lock.remainingMs;
  });
  onMount(() => {
    const id = setInterval(() => (now = Date.now()), 100);
    return () => clearInterval(id);
  });
  const msLeft = $derived(Math.max(0, endsAt - now));
</script>

<div class="lock" class:large role="timer" aria-live="polite">
  <span class="text">{label} <strong>{Math.max(1, Math.ceil(msLeft / 1000))}</strong></span>
  <div class="track" aria-hidden="true">
    <div class="fill" style:width={`${(msLeft / lock.durationMs) * 100}%`}></div>
  </div>
</div>

<style>
  .lock {
    display: grid;
    gap: 0.4rem;
    justify-items: center;
    text-align: center;
  }
  .text {
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.2rem;
    color: var(--muted);
  }
  .text strong {
    color: var(--accent);
    font-size: 1.3em;
  }
  .large .text {
    font-size: clamp(1.4rem, 2.8vw, 2.6rem);
  }
  .track {
    width: min(320px, 100%);
    height: 6px;
    border-radius: 999px;
    background: var(--surface-2);
    overflow: hidden;
  }
  .large .track {
    width: min(600px, 80%);
    height: 10px;
  }
  .fill {
    height: 100%;
    background: var(--accent);
    transition: width 100ms linear;
  }
</style>
