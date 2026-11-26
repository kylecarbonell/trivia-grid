<script lang="ts">
  import { applyTheme, DEFAULT_THEME, themeById } from "../lib/themes";

  /**
   * Applies a theme while this component is on screen, and draws its
   * background decorations. Leaving the page puts the default theme back,
   * so the board editor and other pages stay classic.
   */
  type Props = { theme: string | undefined | null };
  let { theme }: Props = $props();

  const current = $derived(themeById(theme));

  $effect(() => {
    applyTheme(current.id);
  });
  $effect(() => () => applyTheme(DEFAULT_THEME));

  // Fixed, evenly spread positions so the layout doesn't jump on every update.
  const SLOTS = [
    { left: 4, delay: 0, dur: 22, size: 1.6 },
    { left: 14, delay: 9, dur: 27, size: 1.2 },
    { left: 25, delay: 4, dur: 24, size: 2 },
    { left: 37, delay: 14, dur: 30, size: 1.3 },
    { left: 48, delay: 2, dur: 26, size: 1.7 },
    { left: 59, delay: 11, dur: 23, size: 1.2 },
    { left: 70, delay: 6, dur: 29, size: 1.9 },
    { left: 81, delay: 16, dur: 25, size: 1.4 },
    { left: 91, delay: 3, dur: 28, size: 1.6 },
  ];
</script>

{#if current.decor.length}
  {#key current.id}
    <div class="decor" aria-hidden="true">
      {#each SLOTS as slot, i (i)}
        <span
          style:left={`${slot.left}%`}
          style:animation-delay={`-${slot.delay}s`}
          style:animation-duration={`${slot.dur}s`}
          style:font-size={`${slot.size}rem`}
        >
          {current.decor[i % current.decor.length]}
        </span>
      {/each}
    </div>
  {/key}
{/if}

<style>
  /* Sits behind the page (main is raised above it in app.css). */
  .decor {
    position: fixed;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    pointer-events: none;
  }
  span {
    position: absolute;
    top: -3rem;
    opacity: 0.22;
    animation-name: drift;
    animation-timing-function: linear;
    animation-iteration-count: infinite;
    will-change: transform;
  }
  @keyframes drift {
    from {
      transform: translate3d(0, 0, 0) rotate(0deg);
    }
    50% {
      transform: translate3d(2.5rem, 55vh, 0) rotate(160deg);
    }
    to {
      transform: translate3d(-1rem, 110vh, 0) rotate(340deg);
    }
  }
  /* No motion: show them scattered and still. */
  @media (prefers-reduced-motion: reduce) {
    span {
      animation: none;
      top: auto;
    }
    span:nth-child(odd) {
      bottom: 12%;
    }
    span:nth-child(even) {
      bottom: 62%;
    }
  }
</style>
