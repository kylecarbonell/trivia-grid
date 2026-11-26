<script lang="ts">
  import { onMount } from "svelte";
  import { BackgroundMusic } from "../lib/music";

  type Props = {
    /** Theme id: each theme has its own tune. */
    theme: string;
    /** Turn the music down (e.g. while a clue is open). */
    ducked?: boolean;
  };
  let { theme, ducked = false }: Props = $props();

  // Per device: on the TV/host screen you probably want it, on every phone maybe not.
  const PREF_KEY = "trivia-grid:music";
  const music = new BackgroundMusic();
  let on = $state(false);
  // Browsers only allow sound after the person interacts with the page.
  let waitingForTap = $state(false);

  function savePref(value: boolean) {
    try {
      localStorage.setItem(PREF_KEY, value ? "on" : "off");
    } catch {
      /* not remembered */
    }
  }

  async function turnOn() {
    try {
      await music.start(theme);
      on = true;
      waitingForTap = false;
    } catch {
      on = false;
    }
  }

  function toggle() {
    if (on) {
      music.stop();
      on = false;
      waitingForTap = false;
      savePref(false);
    } else {
      savePref(true);
      turnOn();
    }
  }

  onMount(() => {
    let wanted = false;
    try {
      wanted = localStorage.getItem(PREF_KEY) === "on";
    } catch {
      /* default off */
    }
    // Music was on last time: start it on the first tap anywhere.
    const startOnTap = () => {
      if (waitingForTap) turnOn();
    };
    if (wanted) {
      waitingForTap = true;
      window.addEventListener("pointerdown", startOnTap, { once: true });
    }
    return () => {
      window.removeEventListener("pointerdown", startOnTap);
      music.dispose();
    };
  });

  $effect(() => {
    music.setTheme(theme);
  });
  $effect(() => {
    music.setDucked(ducked);
  });
</script>

<button
  class="music"
  class:on
  onclick={(e) => {
    e.stopPropagation();
    toggle();
  }}
  aria-pressed={on}
  aria-label={on ? "Turn background music off" : "Turn background music on"}
  title={waitingForTap ? "Music starts when you tap the page" : ""}
>
  <span aria-hidden="true">{on ? "🔊" : "🔇"}</span>
  <span class="label">{on ? "Music on" : waitingForTap ? "Tap to play" : "Music off"}</span>
</button>

<style>
  .music {
    position: fixed;
    right: max(1rem, env(safe-area-inset-right));
    bottom: max(1rem, env(safe-area-inset-bottom));
    z-index: 25; /* above the clue overlay */
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.5rem 0.85rem;
    border-radius: 999px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--muted);
    font-size: 0.85rem;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
  }
  .music.on {
    color: var(--text);
    border-color: var(--mint);
  }
  .music.on span:first-child {
    animation: pulse 1.6s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      transform: scale(1.15);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .music.on span:first-child {
      animation: none;
    }
  }
  @media (max-width: 420px) {
    .label {
      display: none;
    }
  }
</style>
