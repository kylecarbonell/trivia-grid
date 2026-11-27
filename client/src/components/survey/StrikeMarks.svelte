<script lang="ts">
  /** Strike marks: filled red ✕ for each strike so far, outlined for the rest. */
  type Props = { strikes: number; max: number; large?: boolean };
  let { strikes, max, large = false }: Props = $props();
</script>

<div class="marks" class:large aria-label={`${strikes} of ${max} strikes`}>
  {#each Array.from({ length: max }, (_, i) => i) as i (i)}
    <span class:on={i < strikes}>✕</span>
  {/each}
</div>

<style>
  .marks {
    display: flex;
    gap: 0.35rem;
    justify-content: center;
  }
  span {
    display: grid;
    place-items: center;
    width: 2.2rem;
    height: 2.2rem;
    border-radius: 8px;
    border: 2px solid var(--border);
    color: var(--border);
    font-weight: 800;
    font-size: 1.3rem;
  }
  span.on {
    border-color: var(--danger);
    background: var(--danger);
    color: #fff;
  }
  .large span {
    width: clamp(2.4rem, 6vh, 4.4rem);
    height: clamp(2.4rem, 6vh, 4.4rem);
    font-size: clamp(1.4rem, 4vh, 3rem);
  }
</style>
