<script lang="ts">
  import { flip } from "svelte/animate";
  import { onMount } from "svelte";
  import MusicToggle from "../../components/MusicToggle.svelte";
  import FullscreenToggle from "../../components/FullscreenToggle.svelte";
  import ThemeScope from "../../components/ThemeScope.svelte";
  import PuzzleBoard from "../../components/spin/PuzzleBoard.svelte";
  import Wheel from "../../components/spin/Wheel.svelte";
  import { createJoinLink } from "../../lib/joinLink.svelte";
  import { connectSpin, money, type SpinView } from "../../lib/spin";
  import { teamColor } from "../../lib/teams";

  /** Spin & Solve big screen: the puzzle, the wheel, whose turn it is, scores. View-only. */
  let { code }: { code: string } = $props();

  let view = $state<SpinView | null>(null);
  let error = $state("");
  let connected = $state(false);
  const join = createJoinLink(() => code, "/spin/play");

  onMount(() => {
    const conn = connectSpin({
      onConnect: async (call) => {
        connected = true;
        const res = await call("spin:screen:join", { code });
        error = res.ok ? "" : res.error;
      },
      onState: (v) => (view = v),
      onDisconnect: () => (connected = false),
    });
    return () => conn.close();
  });

  const r = $derived(view?.round ?? null);
  /** What the current player is doing, under their name. */
  function doing(phase: string, value: number) {
    if (phase === "spinning") return "is spinning…";
    if (phase === "guess") return `· ${money(value)}: call a consonant`;
    if (phase === "vowel") return "is buying a vowel";
    if (phase === "solving") return "is solving!";
    return "";
  }
  const isTeams = $derived(view?.mode === "teams");
  /** A contestant's name: the player, or the team in team mode. */
  const nameOf = (id: string | null | undefined) => view?.contestants.find((c) => c.id === id)?.name ?? "?";
  const playerName = (id: string) => view?.players.find((p) => p.id === id)?.name ?? "?";
  const standings = $derived([...(view?.contestants ?? [])].sort((a, b) => b.total - a.total));

  // Wrong-letter / bust / skip: shake the board briefly (only for events that
  // happen while this screen is open).
  let seenEvent: number | null = null;
  let shake = $state(false);
  let banner = $state<{ text: string; tone: string; key: number } | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const e = view?.event;
    if (!view) return;
    if (seenEvent === null) {
      seenEvent = e?.seq ?? 0;
      return;
    }
    if (e && e.seq > seenEvent) {
      seenEvent = e.seq;
      banner = { text: e.text, tone: e.tone, key: e.seq };
      shake = e.tone === "bad";
      clearTimeout(timer);
      timer = setTimeout(() => (shake = false), 650);
    }
  });
  onMount(() => () => clearTimeout(timer));
</script>

<ThemeScope theme={view?.theme} />

{#if error}
  <main class="screen center-msg"><p class="error">{error}</p></main>
{:else if !view}
  <main class="screen center-msg"><p class="muted">Connecting to game {code}…</p></main>
{:else}
  <main class="screen" class:lobby={view.phase === "lobby"}>
    {#if !connected}<p class="reconnect error">Reconnecting…</p>{/if}

    {#if view.phase === "lobby"}
      <section class="welcome">
        <p class="kicker">Spin &amp; Solve</p>
        <h1>{view.setTitle}</h1>
        <div class="join-big">
          {#if join.qrSvg}<div class="qr-big">{@html join.qrSvg}</div>{/if}
          <div class="how">
            <p class="muted">Scan to join, or go to</p>
            <p class="url">{join.url}</p>
            <p class="muted">Game code</p>
            <p class="code big-code">{code}</p>
          </div>
        </div>
        {#if isTeams}
          <div class="lobby-teams">
            {#each view.contestants as t (t.id)}
              <div class="lobby-team" style:--team={teamColor(t.teamIndex)}>
                <strong>{t.name}</strong>
                <span>{t.memberIds.map(playerName).join(", ") || "—"}</span>
              </div>
            {/each}
          </div>
        {:else}
          <p class="names">{view.players.map((p) => p.name).join(" · ")}</p>
        {/if}
        <p class="muted">
          {view.players.length ? `${view.players.length} in. Waiting for the host to start…` : "Waiting for players…"}
        </p>
      </section>
    {:else if view.phase === "done"}
      <section class="final">
        <h1>Final standings</h1>
        <ol class="podium">
          {#each standings as p, i (p.id)}
            <li animate:flip={{ duration: 400 }} class:winner={i === 0 && p.total > 0} style:--team={teamColor(p.teamIndex)} class:team={isTeams}>
              <span class="rank">{i === 0 && p.total > 0 ? "👑" : i + 1}</span>
              <span class="pname">
                {p.name}
                {#if isTeams}<small class="members">{p.memberIds.map(playerName).join(", ")}</small>{/if}
              </span>
              <span class="ptotal">{money(p.total)}</span>
            </li>
          {/each}
        </ol>
      </section>
    {:else}
      <header>
        <h1>{view.setTitle}</h1>
        <span class="join-small">
          {#if join.qrSvg}<span class="qr-small">{@html join.qrSvg}</span>{/if}
          <span>Join: <span class="code">{code}</span></span>
        </span>
      </header>

      <!-- The wheel takes about three-quarters of the screen height; everything else sits beside it. -->
      <div class="stage">
        <div class="wheel-box">
          <Wheel wedges={view.wedges} spin={r?.spin ?? null} />
        </div>
        <div class="side">
          <div class="board-area" class:shake>
            {#if r}
              <PuzzleBoard board={r.board} category={r.category} large />
              {#if banner}
                {#key banner.key}<p class="banner {banner.tone}">{banner.text}</p>{/key}
              {/if}
              {#if r.phase === "solved"}
                <p class="solved">{r.winnerId ? `🎉 ${nameOf(r.winnerId)} solved it!` : "Here's the answer"}</p>
              {/if}
            {:else}
              <p class="between">Get ready for puzzle {view.nextIndex + 1} of {view.puzzleCount}…</p>
            {/if}
          </div>
          {#if r && r.phase !== "solved"}
            <p class="turn">
              <span class="muted">Turn:</span> <strong>{nameOf(r.turnId)}</strong>
              {#if isTeams && r.actorName && r.phase !== "turn"}<span class="muted actor">({r.actorName})</span>{/if}
              <span class="doing">{doing(r.phase, r.value)}</span>
            </p>
          {/if}
          <ul class="scores">
            {#each view.contestants as c (c.id)}
              {@const online = c.memberIds.some((id) => view!.players.find((p) => p.id === id)?.connected)}
              <li class:turn={r?.turnId === c.id && r.phase !== "solved"} class:offline={!online} class:team={isTeams} style:--team={teamColor(c.teamIndex)}>
                <span class="pname">
                  {c.name}
                  {#if isTeams}<small class="members">{c.memberIds.map(playerName).join(", ")}</small>{/if}
                </span>
                <span class="pround">{money(c.round)}</span>
                <span class="ptotal">{money(c.total)}</span>
              </li>
            {/each}
          </ul>
          <p class="legend muted">This puzzle · Total</p>
          {#if r}
            <p class="called">
              {#each "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("") as l (l)}
                <span class:used={r.called.includes(l)}>{l}</span>
              {/each}
            </p>
          {/if}
        </div>
      </div>
    {/if}
  </main>
  <MusicToggle theme={view.theme} />
  <FullscreenToggle />
{/if}

<style>
  .screen {
    min-height: 100vh;
    padding: clamp(0.75rem, 1.6vw, 1.6rem);
    display: grid;
    gap: 1rem;
    align-content: start;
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
    font-size: clamp(1.57rem, 2.91vw, 2.69rem);
  }
  .join-small {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-size: clamp(1.12rem, 1.68vw, 1.57rem);
  }
  .qr-small {
    width: clamp(52px, 4.5vw, 80px);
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
  /* Wheel on the left at ~75% of the screen height; puzzle, turn and scores on the right. */
  .stage {
    display: grid;
    grid-template-columns: min(75vh, 52vw) minmax(0, 1fr);
    gap: clamp(1rem, 2.5vw, 2.5rem);
    align-items: center;
  }
  .wheel-box {
    width: 100%;
  }
  .side {
    display: grid;
    gap: 0.6rem;
    align-content: center;
    min-width: 0;
    font-size: clamp(1.12rem, 1.57vw, 1.57rem);
    /* Tiles fill the column's width (see PuzzleBoard), capped so the board fits the height. */
    --puzzle-tile: min(5.2rem, 8vh);
  }
  .side p {
    margin: 0;
  }
  .board-area {
    display: grid;
    gap: 0.6rem;
    justify-items: center;
  }
  .banner {
    margin: 0;
    padding: 0.4rem 1.2rem;
    border-radius: 999px;
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.23rem, 2.13vw, 2.13rem);
    text-align: center;
    background: var(--surface-2);
    animation: pop 350ms cubic-bezier(0.3, 1.6, 0.5, 1);
  }
  .banner.good {
    background: var(--mint);
    color: var(--mint-ink);
  }
  .banner.bad {
    background: var(--danger);
    color: #fff;
  }
  @keyframes pop {
    from {
      transform: scale(0.6);
      opacity: 0;
    }
  }
  .solved {
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.57rem, 2.91vw, 2.91rem);
    color: var(--mint);
  }
  .between {
    margin: 3rem 0 !important;
    font-family: var(--display);
    font-size: clamp(1.57rem, 2.91vw, 2.91rem);
    text-align: center;
  }
  .shake {
    animation: shake 600ms cubic-bezier(0.36, 0.07, 0.19, 0.97);
  }
  @keyframes shake {
    10%, 90% { transform: translateX(-4px); }
    20%, 80% { transform: translateX(8px); }
    30%, 50%, 70% { transform: translateX(-16px); }
    40%, 60% { transform: translateX(16px); }
  }
  @media (prefers-reduced-motion: reduce) {
    .shake {
      animation: none;
    }
  }
  .turn {
    font-family: var(--display);
    font-size: 1.35em;
    text-align: center;
  }
  .turn strong {
    color: var(--accent);
  }
  .doing {
    color: var(--mint);
    font-size: 0.8em;
  }
  .scores {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.35rem;
  }
  .scores li {
    display: grid;
    grid-template-columns: 1fr auto auto;
    gap: 1rem;
    padding: 0.4rem 0.9rem;
    border-radius: 12px;
    background: var(--surface);
    border: 3px solid transparent;
  }
  .scores li.team,
  .podium li.team {
    border-left: 6px solid var(--team);
  }
  .scores li.team .pname,
  .podium li.team .pname {
    color: var(--team);
    font-weight: 700;
  }
  .members {
    display: block;
    font-size: 0.6em;
    font-weight: 400;
    color: var(--muted);
  }
  .actor {
    font-size: 0.75em;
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
  .scores li.turn {
    border-color: var(--accent);
  }
  .scores li.offline {
    opacity: 0.55;
  }
  .pround {
    color: var(--muted);
    font-family: var(--display);
  }
  .ptotal {
    color: var(--mint);
    font-family: var(--display);
    font-weight: 700;
  }
  .legend {
    font-size: 0.7em;
    text-align: right;
  }
  .called {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    font-family: var(--display);
    font-weight: 700;
    letter-spacing: 0.05em;
  }
  .called span {
    width: 1.5em;
    text-align: center;
  }
  .called span.used {
    opacity: 0.2;
    text-decoration: line-through;
  }

  /* Lobby & final */
  .welcome,
  .final {
    display: grid;
    gap: clamp(1rem, 3vh, 2rem);
    justify-items: center;
    text-align: center;
    padding-top: 3vh;
  }
  .kicker {
    margin: 0;
    letter-spacing: 0.3em;
    text-transform: uppercase;
    color: var(--accent);
    font-weight: 700;
  }
  .welcome h1,
  .final h1 {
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
  .how p,
  .welcome p {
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
  }
  .names {
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.46rem, 2.69vw, 2.46rem) !important;
  }
  .podium {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.6rem;
    width: min(720px, 100%);
  }
  .podium li {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.9rem 1.3rem;
    border-radius: 16px;
    background: var(--surface);
    border: 1px solid var(--border);
    font-size: clamp(1.34rem, 2.46vw, 2.24rem);
  }
  .podium li.winner {
    border-color: #ffd166;
    background: linear-gradient(135deg, rgba(255, 209, 102, 0.22), transparent 70%), var(--surface);
  }
  .podium .pname {
    flex: 1;
    text-align: left;
    font-weight: 600;
  }
  .rank {
    width: 2rem;
    font-family: var(--display);
    font-weight: 700;
  }
  @media (max-width: 860px), (max-aspect-ratio: 1/1) {
    .stage {
      grid-template-columns: minmax(0, 1fr);
      justify-items: center;
    }
    .wheel-box {
      width: min(75vw, 60vh);
    }
    .side {
      --puzzle-tile: 3.4rem;
      width: 100%;
    }
  }
</style>
