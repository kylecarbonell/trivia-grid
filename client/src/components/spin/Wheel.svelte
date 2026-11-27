<script lang="ts">
  import type { Wedge } from "../../lib/spin";

  /**
   * The prize wheel. The server picks where it lands; this just animates to
   * that wedge so it stops under the pointer at the top. It spins for however
   * long is left on the server's clock, so every screen stops together.
   *
   * Classic carnival look: solid wedges with the value stacked letter by
   * letter from the rim inward, pegs between wedges, a ring of lights around
   * the rim, a gold hub, and a pointer that ticks while the wheel turns.
   */
  type Props = {
    wedges: Wedge[];
    spin: { seq: number; wedge: number; remainingMs: number; durationMs: number } | null;
  };
  let { wedges, spin }: Props = $props();

  const n = $derived(wedges.length);
  const step = $derived(360 / n);
  // Cash wedges cycle through these; Bust is black and Skip is white so they stand out.
  const COLORS = ["#e8312f", "#f7c51e", "#1f7fe0", "#2bb24c", "#8e44d9", "#ff8a1f", "#ff5fa8", "#27c6d9"];
  const LIGHTS = 36;

  let rotation = $state(0);
  let duration = $state(0);
  let spinning = $state(false);
  let lastSeq = -1;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;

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
    spinning = spin.remainingMs > 500;
    clearTimeout(stopTimer);
    stopTimer = setTimeout(() => (spinning = false), Math.max(0, spin.remainingMs - 600));
  });
  $effect(() => () => clearTimeout(stopTimer));

  const R = 100;
  function arc(i: number) {
    const a0 = ((i * step - 90) * Math.PI) / 180;
    const a1 = (((i + 1) * step - 90) * Math.PI) / 180;
    return `M 0 0 L ${R * Math.cos(a0)} ${R * Math.sin(a0)} A ${R} ${R} 0 0 1 ${R * Math.cos(a1)} ${R * Math.sin(a1)} Z`;
  }
  const label = (w: Wedge) => (w.kind === "cash" ? String(w.value) : w.kind === "bust" ? "BUST" : "SKIP");
  const fill = (w: Wedge, i: number) => (w.kind === "bust" ? "#111216" : w.kind === "skip" ? "#f7f7f2" : COLORS[i % COLORS.length]);
  const ink = (w: Wedge, i: number) =>
    w.kind === "bust" ? "#ffffff" : w.kind === "skip" ? "#111216" : [1, 5].includes(i % COLORS.length) ? "#1a1306" : "#ffffff";

  /** Characters of a label stacked from the rim toward the hub, sized to fit the wedge. */
  function stack(text: string) {
    const chars = [...text];
    const size = chars.length >= 4 ? 12.5 : 14.5;
    const gap = size * 0.98;
    return chars.map((ch, k) => ({ ch, y: -86 + k * gap, size }));
  }
  const pegAngle = (i: number) => i * step;
</script>

<div class="wheel-wrap" class:spinning>
  <svg class="pointer" viewBox="0 0 40 52" aria-hidden="true">
    <path d="M20 50 L4 10 Q4 2 12 2 L28 2 Q36 2 36 10 Z" />
    <circle cx="20" cy="12" r="4" class="pin" />
  </svg>
  <svg
    class="wheel"
    viewBox="-112 -112 224 224"
    role="img"
    aria-label="Prize wheel"
    style:transform={`rotate(${rotation}deg)`}
    style:transition-duration={`${duration}ms`}
  >
    <defs>
      <radialGradient id="wheel-sheen" cx="0" cy="0" r="100" gradientUnits="userSpaceOnUse">
        <stop offset="0.25" stop-color="#000" stop-opacity="0.25" />
        <stop offset="0.55" stop-color="#fff" stop-opacity="0.08" />
        <stop offset="0.9" stop-color="#fff" stop-opacity="0" />
        <stop offset="1" stop-color="#000" stop-opacity="0.25" />
      </radialGradient>
      <radialGradient id="wheel-hub" cx="-6" cy="-8" r="26" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#fff6c8" />
        <stop offset="0.45" stop-color="#f3c440" />
        <stop offset="1" stop-color="#9a6a10" />
      </radialGradient>
    </defs>

    <!-- outer rim with lights -->
    <circle r="111" class="rim-outer" />
    <circle r="104" class="rim-inner" />
    {#each Array(LIGHTS) as _, k (k)}
      {@const a = ((k * 360) / LIGHTS - 90) * (Math.PI / 180)}
      <circle cx={107.5 * Math.cos(a)} cy={107.5 * Math.sin(a)} r="2.3" class="bulb" class:alt={k % 2 === 1} />
    {/each}

    {#each wedges as w, i (i)}
      <path d={arc(i)} fill={fill(w, i)} stroke="#0b0b10" stroke-width="0.9" />
      <g transform={`rotate(${i * step + step / 2})`}>
        {#each stack(label(w)) as s, k (k)}
          <text x="0" y={s.y} fill={ink(w, i)} font-size={s.size} text-anchor="middle" dominant-baseline="central">{s.ch}</text>
        {/each}
      </g>
    {/each}
    <circle r="100" fill="url(#wheel-sheen)" pointer-events="none" />

    <!-- pegs between wedges -->
    {#each wedges as _, i (i)}
      <g transform={`rotate(${pegAngle(i)})`}><circle cx="0" cy="-97" r="2.1" class="peg" /></g>
    {/each}

    <circle r="25" class="hub-ring" />
    <circle r="22" fill="url(#wheel-hub)" class="hub" />
    <path d="M0 -12 L3.5 -4 L12 -3.7 L5.5 2 L7.5 10.5 L0 6 L-7.5 10.5 L-5.5 2 L-12 -3.7 L-3.5 -4 Z" class="star" />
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
    filter: drop-shadow(0 14px 34px rgba(0, 0, 0, 0.5));
  }
  .rim-outer {
    fill: #2a1a05;
    stroke: #f3c440;
    stroke-width: 2.2;
  }
  .rim-inner {
    fill: #0b0b10;
    stroke: #f3c440;
    stroke-width: 1.4;
  }
  .bulb {
    fill: #fff3b0;
    animation: twinkle 1.2s steps(1) infinite;
  }
  .bulb.alt {
    animation-delay: 0.6s;
  }
  .spinning .bulb {
    animation-duration: 0.3s;
  }
  .spinning .bulb.alt {
    animation-delay: 0.15s;
  }
  @keyframes twinkle {
    0% {
      fill: #fff3b0;
      filter: drop-shadow(0 0 2px #ffe27a);
    }
    50% {
      fill: #8a6a1c;
      filter: none;
    }
  }
  .peg {
    fill: #f3c440;
    stroke: #6b4a08;
    stroke-width: 0.6;
  }
  .hub-ring {
    fill: #0b0b10;
    stroke: #f3c440;
    stroke-width: 1.5;
  }
  .hub {
    stroke: #6b4a08;
    stroke-width: 0.8;
  }
  .star {
    fill: #fffaf0;
    stroke: #9a6a10;
    stroke-width: 0.8;
  }
  text {
    font-family: var(--display);
    font-weight: 800;
    paint-order: stroke;
    stroke: rgba(0, 0, 0, 0.18);
    stroke-width: 0.6;
  }
  .pointer {
    position: absolute;
    top: -5%;
    left: 50%;
    width: 9%;
    transform: translateX(-50%);
    transform-origin: 50% 20%;
    z-index: 1;
    fill: #e8312f;
    stroke: #f3c440;
    stroke-width: 2.5;
    filter: drop-shadow(0 3px 4px rgba(0, 0, 0, 0.55));
  }
  .pin {
    fill: #f3c440;
    stroke: none;
  }
  /* The pointer flicks as pegs pass it. */
  .spinning .pointer {
    animation: tick 0.12s ease-in-out infinite alternate;
  }
  @keyframes tick {
    from {
      transform: translateX(-50%) rotate(-9deg);
    }
    to {
      transform: translateX(-50%) rotate(4deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .wheel {
      transition-duration: 1ms !important;
    }
    .bulb,
    .spinning .pointer {
      animation: none;
    }
  }
</style>
