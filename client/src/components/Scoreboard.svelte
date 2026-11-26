<script lang="ts">
  import { flip } from "svelte/animate";
  import type { GameView } from "../lib/types";

  type Props = {
    view: GameView;
    me?: string;
    /** Host only: manual score correction. */
    onAdjust?: (playerId: string, delta: number) => void;
  };
  let { view, me, onAdjust }: Props = $props();

  const ranked = $derived([...view.players].sort((a, b) => b.score - a.score));
  const answering = $derived(view.buzzOrder[0]);
</script>

<ul class="scores">
  {#each ranked as p (p.id)}
    <li
      animate:flip={{ duration: 300 }}
      class:me={p.id === me}
      class:answering={p.id === answering}
      class:offline={!p.connected}
    >
      <span class="name">
        <span class="dot" title={p.connected ? "Online" : "Offline"}></span>
        {p.name}
      </span>
      <span class="score" class:neg={p.score < 0}>{p.score}</span>
      {#if onAdjust}
        <span class="adjust">
          <button class="ghost" onclick={() => onAdjust(p.id, -100)} aria-label={`Subtract 100 from ${p.name}`}>−</button>
          <button class="ghost" onclick={() => onAdjust(p.id, 100)} aria-label={`Add 100 to ${p.name}`}>+</button>
        </span>
      {/if}
    </li>
  {:else}
    <li class="empty muted">No players yet</li>
  {/each}
</ul>

<style>
  .scores {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }
  li {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.55rem 0.75rem;
    border-radius: 10px;
    background: var(--surface-2);
    border: 1px solid transparent;
    transition: border-color 150ms ease;
  }
  li.me {
    border-color: var(--mint);
  }
  li.answering {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent);
  }
  li.offline {
    opacity: 0.55;
  }
  li.empty {
    justify-content: center;
    background: transparent;
  }
  .name {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--mint);
    flex: none;
  }
  .offline .dot {
    background: var(--muted);
  }
  .score {
    font-family: var(--display);
    font-weight: 700;
    color: var(--mint);
  }
  .score.neg {
    color: var(--danger);
  }
  .adjust {
    display: flex;
    gap: 0.25rem;
  }
  .adjust button {
    padding: 0.15rem 0.55rem;
  }
</style>
