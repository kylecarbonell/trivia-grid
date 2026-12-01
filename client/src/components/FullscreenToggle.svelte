<script lang="ts">
  import { onMount } from "svelte";
  import { keepAwake } from "../lib/wakeLock";

  // Fullscreen button for the big-screen pages (TV / projector over HDMI).
  // Press F or click the button. While fullscreen, the button and mouse cursor
  // hide after a few idle seconds and come back when the mouse moves.

  const IDLE_MS = 2500;
  let isFull = $state(false);
  let idle = $state(false);
  let supported = $state(true);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function wake() {
    idle = false;
    clearTimeout(timer);
    if (isFull) timer = setTimeout(() => (idle = true), IDLE_MS);
  }

  async function toggle() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    } catch {
      /* the browser refused (e.g. not triggered by a click or key press) */
    }
  }

  function onKey(e: KeyboardEvent) {
    if (e.key !== "f" && e.key !== "F") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
    e.preventDefault();
    toggle();
  }

  onMount(() => {
    supported = !!document.documentElement.requestFullscreen;
    const onChange = () => {
      isFull = !!document.fullscreenElement;
      wake();
    };
    document.addEventListener("fullscreenchange", onChange);
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousemove", wake);
    window.addEventListener("pointerdown", wake);
    const release = keepAwake();
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousemove", wake);
      window.removeEventListener("pointerdown", wake);
      clearTimeout(timer);
      release();
    };
  });

  $effect(() => {
    document.documentElement.classList.toggle("cursor-hidden", isFull && idle);
    return () => document.documentElement.classList.remove("cursor-hidden");
  });
</script>

{#if supported}
  <button
    class="fs"
    class:hidden={isFull && idle}
    onclick={toggle}
    title={isFull ? "Exit fullscreen (F or Esc)" : "Fullscreen (F)"}
    aria-label={isFull ? "Exit fullscreen" : "Enter fullscreen"}
  >
    {#if isFull}
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg>
    {:else}
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
      <span>Fullscreen</span>
    {/if}
  </button>
{/if}

<style>
  .fs {
    position: fixed;
    left: max(1rem, env(safe-area-inset-left));
    bottom: max(1rem, env(safe-area-inset-bottom));
    z-index: 25; /* above the clue overlay, like the music toggle */
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.45rem 0.75rem;
    border-radius: 10px;
    background: color-mix(in srgb, var(--surface) 85%, transparent);
    border: 1px solid var(--border);
    color: var(--text);
    font-size: 0.9rem;
    backdrop-filter: blur(6px);
    transition: opacity 300ms ease;
  }
  .fs.hidden {
    opacity: 0;
    pointer-events: none;
  }
  svg {
    width: 1.1rem;
    height: 1.1rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  :global(html.cursor-hidden),
  :global(html.cursor-hidden *) {
    cursor: none !important;
  }
</style>
