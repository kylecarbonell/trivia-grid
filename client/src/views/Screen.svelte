<script lang="ts">
  import { onMount } from "svelte";
  import Board from "../components/Board.svelte";
  import ClueCard from "../components/ClueCard.svelte";
  import ClueTimerBar from "../components/ClueTimerBar.svelte";
  import BuzzLockCountdown from "../components/BuzzLockCountdown.svelte";
  import FinalRound from "../components/FinalRound.svelte";
  import MusicToggle from "../components/MusicToggle.svelte";
  import FullscreenToggle from "../components/FullscreenToggle.svelte";
  import Scoreboard from "../components/Scoreboard.svelte";
  import ThemeScope from "../components/ThemeScope.svelte";
  import { createJoinLink } from "../lib/joinLink.svelte";
  import { connectGame, type GameSocket } from "../lib/socket";
  import { teamColor } from "../lib/teams";
  import type { GameView } from "../lib/types";

  /**
   * The shared big screen (TV / projector). Read-only: it shows the board,
   * the open question, who's answering and the scores. It never receives an
   * answer before the host reveals it, so it only needs the game code.
   */
  let { code }: { code: string } = $props();

  let view = $state<GameView | null>(null);
  let error = $state("");
  let connected = $state(false);
  let conn: GameSocket | undefined;

  const join = createJoinLink(() => code);

  onMount(() => {
    conn = connectGame({
      onConnect: async (call) => {
        connected = true;
        const res = await call("screen:join", { code });
        error = res.ok ? "" : res.error;
      },
      onState: (v) => (view = v),
      onDisconnect: () => (connected = false),
    });
    return () => conn?.close();
  });

  const byId = $derived(new Map((view?.contestants ?? []).map((c) => [c.id, c])));
  const nameOf = (id: string) => byId.get(id)?.name ?? "?";
  const answering = $derived(view?.buzzOrder[0]);
  const answeringSide = $derived(answering ? byId.get(answering) : undefined);
  const waiting = $derived(view ? view.buzzOrder.slice(1).map(nameOf) : []);
  const lockedOut = $derived(view ? view.locked.map(nameOf) : []);
  const isTeams = $derived(view?.mode === "teams");
  // Before the first clue: a lobby that's all about joining.
  const lobby = $derived(!!view && !view.started && view.phase === "board");

  // Wrong-answer feedback: shake the card, flash red, show who lost points.
  // Only for wrong answers that happen while this screen is open (not ones
  // that were already there when it connected).
  let seenWrong: number | null = null;
  let wrong = $state<{ name: string; value: number; key: number } | null>(null);
  let wrongTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const lw = view?.lastWrong;
    if (!view) return;
    if (seenWrong === null) {
      seenWrong = lw?.seq ?? 0;
      return;
    }
    if (lw && lw.seq > seenWrong) {
      seenWrong = lw.seq;
      wrong = { name: lw.name, value: lw.value, key: lw.seq };
      clearTimeout(wrongTimer);
      wrongTimer = setTimeout(() => (wrong = null), 1800);
    }
  });
  onMount(() => () => clearTimeout(wrongTimer));

  async function screenAct(): Promise<string | null> {
    return "The big screen is view-only";
  }
</script>

<ThemeScope theme={view?.options.theme} />

{#if error}
  <main class="screen center-msg"><p class="error">{error}</p></main>
{:else if !view}
  <main class="screen center-msg"><p class="muted">Connecting to game {code}…</p></main>
{:else}
  <main class="screen" class:lobby>
    {#if !connected}<p class="reconnect error">Reconnecting…</p>{/if}

    {#if lobby}
      <section class="welcome">
        <h1>{view.boardTitle}</h1>
        <div class="join-big">
          {#if join.qrSvg}
            <!-- SVG generated locally by the qrcode library from our own URL -->
            <div class="qr-big">{@html join.qrSvg}</div>
          {/if}
          <div class="how">
            <p class="muted">Scan to join, or go to</p>
            <p class="url">{join.url}</p>
            <p class="muted">Game code</p>
            <p class="code big-code">{code}</p>
          </div>
        </div>
        <div class="joined">
          {#if isTeams}
            <div class="lobby-teams">
              {#each view.contestants as t (t.id)}
                <div class="lobby-team" style:--team={teamColor(t.teamIndex)}>
                  <strong>{t.name}</strong>
                  <span>{t.memberIds.map((id) => view!.players.find((p) => p.id === id)?.name ?? "?").join(", ") || "—"}</span>
                </div>
              {/each}
            </div>
          {:else if view.players.length}
            <p class="names">{view.players.map((p) => p.name).join(" · ")}</p>
          {/if}
          <p class="muted">
            {view.players.length
              ? `${view.players.length} ${view.players.length === 1 ? "player" : "players"} in. Waiting for the host to start…`
              : "Waiting for players…"}
          </p>
        </div>
      </section>
    {:else}
      <header>
        <h1>{view.boardTitle}</h1>
        <span class="join-small">
          {#if join.qrSvg}<span class="qr-small">{@html join.qrSvg}</span>{/if}
          <span>Join: <span class="code">{code}</span></span>
        </span>
      </header>

      <div class="layout">
        <div class="main-area">
          {#if view.phase === "final" && view.final}
            <FinalRound {view} role="screen" act={screenAct} />
          {:else}
            <Board {view} fit />
          {/if}
        </div>
        <aside class="panel">
          <h2>{isTeams ? "Teams" : "Scores"}</h2>
          <Scoreboard {view} />
        </aside>
      </div>
    {/if}
  </main>

  {#if view.active}
    {#key view.active.clueId}
      <ClueCard active={view.active} phase={view.phase} large shake={!!wrong}>
        {#if wrong}
          {#key wrong.key}
            <div class="wrong-banner" role="status">✗ Wrong! <span>{wrong.name} −{wrong.value}</span></div>
          {/key}
        {/if}
        {#if view.phase === "clue"}
          {#if view.timer}<ClueTimerBar timer={view.timer} />{/if}
          {#if answeringSide}
            <div class="answering" style:--team={teamColor(answeringSide.teamIndex)}>
              <span class="bell" aria-hidden="true">🔔</span>
              <span>
                <strong>{answeringSide.name}</strong> is answering
                {#if isTeams && view.buzzedBy[answeringSide.id]}<span class="muted">· {view.buzzedBy[answeringSide.id]} buzzed</span>{/if}
              </span>
            </div>
          {:else if view.buzzLock}
            <BuzzLockCountdown lock={view.buzzLock} label="Buzzers open in" large />
          {:else if view.buzzersOpen}
            <p class="status">Buzzers are open!</p>
          {:else if view.timer?.expired}
            <p class="status out">Time's up!</p>
          {/if}
          {#if waiting.length}<p class="queue muted">Next: {waiting.join(", ")}</p>{/if}
          {#if lockedOut.length}<p class="queue muted">Locked out: {lockedOut.join(", ")}</p>{/if}
        {/if}
      </ClueCard>
    {/key}
  {/if}

  {#if wrong}
    {#key wrong.key}<div class="wrong-flash" aria-hidden="true"></div>{/key}
  {/if}

  <MusicToggle theme={view.options.theme} ducked={view.phase === "clue"} />
  <FullscreenToggle />
{/if}

<style>
  /* Exactly one screen tall: header, then the board fills the rest. */
  .screen {
    height: 100vh;
    padding: clamp(1rem, 2.5vw, 2.5rem);
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 1.25rem;
    overflow: hidden;
  }
  .screen.lobby {
    height: auto;
    min-height: 100vh;
    grid-template-rows: auto;
    overflow: visible;
  }
  .center-msg {
    place-content: center;
    text-align: center;
    font-size: 1.68rem;
  }
  .reconnect {
    position: fixed;
    top: 0.75rem;
    left: 50%;
    transform: translateX(-50%);
    margin: 0;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
  }
  header h1 {
    font-size: clamp(1.79rem, 3.36vw, 3.14rem);
  }
  .join-small {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-size: clamp(1.12rem, 1.79vw, 1.68rem);
  }
  .qr-small {
    width: clamp(56px, 5vw, 88px);
    padding: 4px;
    background: #fff;
    border-radius: 8px;
  }
  .qr-small :global(svg),
  .qr-big :global(svg) {
    display: block;
    width: 100%;
    height: auto;
  }
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) clamp(240px, 22vw, 380px);
    gap: 1.25rem;
    align-items: start;
    min-height: 0;
  }
  .main-area {
    min-width: 0;
    height: 100%;
    min-height: 0;
    overflow: auto;
  }
  aside {
    display: grid;
    gap: 0.75rem;
    max-height: 100%;
    overflow: auto;
    font-size: clamp(1.12rem, 1.46vw, 1.4rem);
  }
  @media (max-width: 860px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  /* Lobby */
  .welcome {
    display: grid;
    gap: clamp(1rem, 3vh, 2.5rem);
    justify-items: center;
    text-align: center;
    padding-top: 3vh;
  }
  .welcome h1 {
    font-size: clamp(2.46rem, 5.6vw, 5.04rem);
  }
  .join-big {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: center;
    gap: clamp(1.5rem, 4vw, 4rem);
  }
  .qr-big {
    width: clamp(200px, 28vw, 420px);
    padding: 12px;
    background: #fff;
    border-radius: 20px;
  }
  .how {
    display: grid;
    gap: 0.4rem;
    text-align: left;
  }
  .how p {
    margin: 0;
    font-size: clamp(1.12rem, 2.02vw, 1.79rem);
  }
  .url {
    color: var(--mint);
    font-weight: 600;
    word-break: break-all;
    max-width: 32ch;
  }
  .big-code {
    font-size: clamp(3.36rem, 7.84vw, 6.72rem) !important;
    color: var(--text);
  }
  .joined {
    display: grid;
    gap: 0.75rem;
    justify-items: center;
  }
  .joined p {
    margin: 0;
    font-size: clamp(1.12rem, 1.79vw, 1.68rem);
  }
  .names {
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.46rem, 2.69vw, 2.46rem) !important;
  }
  .lobby-teams {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.75rem;
  }
  .lobby-team {
    display: grid;
    gap: 0.2rem;
    min-width: 180px;
    padding: 0.75rem 1.1rem;
    border-radius: 14px;
    background: var(--surface);
    border-left: 6px solid var(--team);
    text-align: left;
    font-size: clamp(1.12rem, 1.68vw, 1.57rem);
  }
  .lobby-team strong {
    color: var(--team);
    font-family: var(--display);
  }

  /* Wrong answer */
  .wrong-banner {
    justify-self: center;
    padding: 0.5rem 1.4rem;
    border-radius: 999px;
    background: var(--danger);
    color: #fff;
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.57rem, 3.14vw, 2.91rem);
    animation: pop 350ms cubic-bezier(0.3, 1.6, 0.5, 1);
  }
  .wrong-banner span {
    font-size: 0.7em;
    opacity: 0.9;
    margin-left: 0.4em;
  }
  @keyframes pop {
    from {
      transform: scale(0.6);
      opacity: 0;
    }
  }
  .wrong-flash {
    position: fixed;
    inset: 0;
    z-index: 15; /* over the clue overlay, under the music button */
    pointer-events: none;
    box-shadow: inset 0 0 0 0 var(--danger);
    background: radial-gradient(ellipse at center, transparent 40%, color-mix(in srgb, var(--danger) 55%, transparent) 100%);
    animation: flash 900ms ease-out forwards;
  }
  @keyframes flash {
    from {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }

  /* Under the clue card */
  .answering {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    padding: 0.8rem 1.4rem;
    border-radius: 999px;
    background: var(--surface);
    border: 3px solid var(--team);
    font-size: clamp(1.57rem, 2.91vw, 2.69rem);
    justify-self: center;
  }
  .answering strong {
    color: var(--team);
    font-family: var(--display);
  }
  .bell {
    animation: ring 0.9s ease-in-out infinite;
  }
  @keyframes ring {
    0%,
    100% {
      transform: rotate(0);
    }
    25% {
      transform: rotate(14deg);
    }
    75% {
      transform: rotate(-14deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .bell {
      animation: none;
    }
  }
  .status {
    margin: 0;
    text-align: center;
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.57rem, 2.91vw, 2.69rem);
    color: var(--mint);
  }
  .status.out {
    color: var(--danger);
  }
  .queue {
    margin: 0;
    text-align: center;
    font-size: clamp(1.12rem, 1.79vw, 1.57rem);
  }
</style>
