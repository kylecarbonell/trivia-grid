<script lang="ts">
  /** A grid of letter buttons; letters already called are crossed out. */
  type Props = {
    letters: string[];
    called: string[];
    onPick: (letter: string) => void;
    disabled?: boolean;
  };
  let { letters, called, onPick, disabled = false }: Props = $props();
  const used = $derived(new Set(called));
</script>

<div class="pad">
  {#each letters as l (l)}
    <button class:used={used.has(l)} disabled={disabled || used.has(l)} onclick={() => onPick(l)} aria-label={`Letter ${l}`}>
      {l}
    </button>
  {/each}
</div>

<style>
  .pad {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(2.6rem, 1fr));
    gap: 0.35rem;
  }
  button {
    padding: 0.6rem 0;
    font-family: var(--display);
    font-size: 1.34rem;
    background: var(--surface-2);
  }
  button:not(:disabled) {
    background: var(--tile);
    color: var(--tile-ink);
  }
  .used {
    text-decoration: line-through;
    opacity: 0.35;
  }
</style>
