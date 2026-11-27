<script lang="ts">
  import type { Wedge } from "../../lib/spin";

  /**
   * The prize wheel. The server picks where it lands; this just animates to
   * that wedge so it stops under the pointer at the top. It spins for however
   * long is left on the server's clock, so every screen stops together.
   */
  type Props = {
    wedges: Wedge[];
    spin: { seq: number; wedge: number; remainingMs: number; durationMs: number } | null;
  };
  let { wedges, spin }: Props = $props();

  const n = $derived(wedges.length);
  const step = $derived(360 / n);
  // Wedge colours cycle; Bust is black and Skip is white so they stand out.
  const COLORS = ["#ff5c6c", "#ffb547", "#3fe4b0", "#4d8dff", "#a77bff", "#ff7ac6", "#2ec4c4", "#ff9f43"];

  let rotation = $state(0);
  let duration = $state(0);
  let lastSeq = -1;

  $effect(() => {
    if (!spin || spin.seq === lastSeq) return;
    lastSeq = spin.seq;
    // Land with the wedge's centre (plus a little wobble) under the pointer.
    const wobble = (((spin.seq * 37) % 11) - 5) * (step / 14);
    const centre = spin.wedge * step + step / 2 + wobble;
    const want = (360 - centre) % 360;
    const turns = spin.remainingMs > 500 ? 5 : 0;
    let target = Math.ceil((rotation + turns * 360 - want) / 360) * 360 + want;
    if (target <= rotation && turns > 0) target += 360;
    duration = spin.remainingMs;
    rotation = target;
  });

  function arc(i: number) {
    const a0 = ((i * step - 90) * Math.PI) / 180;
    const a1 = (((i + 1) * step - 90) * Math.PI) / 180;
    const r = 100;
    return `M 0 0 L ${r * Math.cos(a0)} ${r * Math.sin(a0)} A ${r} ${r} 0 0 1 ${r * Math.cos(a1)} ${r * Math.sin(a1)} Z`;
  }
  const label = (w: Wedge) => (w.kind === "cash" ? String(w.value) : w.kind === "bust" ? "BUST" : "SKIP");
  const fill = (w: Wedge, i: number) => (w.kind === "bust" ? "#111" : w.kind === "skip" ? "#f4f4f4" : COLORS[i % COLORS.length]);
  const ink = (w: Wedge) => (w.kind === "bust" ? "#ff5c6c" : w.kind === "skip" ? "#222" : "#14112a");
</script>

<div class="wheel-wrap">
  <svg class="pointer" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 38 L6 6 L34 6 Z" /></svg>
  <svg
    class="wheel"
    viewBox="-104 -104 208 208"
    role="img"
    aria-label="Prize wheel"
    style:transform={`rotate(${rotation}deg)`}
    style:transition-duration={`${duration}ms`}
  >
    <circle r="103" class="rim" />
    {#each wedges as w, i (i)}
      <path d={arc(i)} fill={fill(w, i)} stroke="#14112a" stroke-width="0.8" />
      <g transform={`rotate(${i * step + step / 2})`}>
        <text
          x="0"
          y="-62"
          fill={ink(w)}
          font-size={w.kind === "cash" && w.value >= 1000 ? 9 : 10}
          transform="rotate(90 0 -62)"
          text-anchor="middle"
          dominant-baseline="central">{label(w)}</text
        >
      </g>
    {/each}
    <circle r="16" class="hub" />
  </svg>
</div>

<style>
  .wheel-wrap {
    position: relative;
    width: 100%;
    aspect-ratio: 1;
  }
  .wheel {
    width: 100%;
    height: 100%;
    /* Fast start, long slow stop. */
    transition-property: transform;
    transition-timing-function: cubic-bezier(0.12, 0.6, 0.12, 1);
    filter: drop-shadow(0 12px 30px rgba(0, 0, 0, 0.45));
  }
  .rim {
    fill: #14112a;
    stroke: var(--mint);
    stroke-width: 2;
  }
  .hub {
    fill: var(--surface);
    stroke: var(--mint);
    stroke-width: 2;
  }
  text {
    font-family: var(--display);
    font-weight: 700;
    letter-spacing: 0.02em;
  }
  .pointer {
    position: absolute;
    top: -4%;
    left: 50%;
    width: 11%;
    transform: translateX(-50%);
    z-index: 1;
    fill: var(--accent);
    filter: drop-shadow(0 3px 4px rgba(0, 0, 0, 0.5));
  }
  @media (prefers-reduced-motion: reduce) {
    .wheel {
      transition-duration: 1ms !important;
    }
  }
</style>
