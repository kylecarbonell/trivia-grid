<script lang="ts">
  import QRCode from "qrcode";
  import { onMount } from "svelte";
  import { keepAwake } from "../lib/wakeLock";
  import { fade, scale } from "svelte/transition";
  import Board from "../components/Board.svelte";
  import FinalRound from "../components/FinalRound.svelte";
  import GameSettings from "../components/GameSettings.svelte";
  import ClueTimerBar from "../components/ClueTimerBar.svelte";
  import BuzzLockCountdown from "../components/BuzzLockCountdown.svelte";
  import ThemeScope from "../components/ThemeScope.svelte";
  import MusicToggle from "../components/MusicToggle.svelte";
  import ClueCard from "../components/ClueCard.svelte";
  import Scoreboard from "../components/Scoreboard.svelte";
  import GameLinks from "../components/GameLinks.svelte";
  import { navigate } from "../lib/router.svelte";
  import { connectGame, type GameSocket } from "../lib/socket";
  import type { GameView } from "../lib/types";

  let { code }: { code: string } = $props();

  let view = $state<GameView | null>(null);
  let error = $state("");
  let fatal = $state("");
  let connected = $state(false);
  let conn: GameSocket | undefined;

  // Prefer the server's public address (tunnel or PUBLIC_URL) so the QR works
  // from any network, even when the host opened this page via localhost.
  // Re-checked periodically because a tunnel's URL changes when it restarts.
  let publicOrigin = $state<string | null>(null);
  async function refreshPublicOrigin() {
    try {
      const res = await fetch("/api/public-url");
      if (res.ok) publicOrigin = ((await res.json()) as { url: string | null }).url;
    } catch {
      /* keep the last known value */
    }
  }
  onMount(() => {
    refreshPublicOrigin();
    const id = setInterval(refreshPublicOrigin, 20_000);
    return () => clearInterval(id);
  });

  const joinUrl = $derived(`${publicOrigin ?? location.origin}/play/${code}`);
  // "localhost" on a phone means the phone itself, so a QR made from it is useless.
  const isLocalOnly = $derived(
    !publicOrigin && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname),
  );

  let qrSvg = $state("");
  let qrOpen = $state(false);
  // Hide the QR code and link (e.g. once everyone's in, or when screen-sharing).
  // Remembered in this browser only.
  const QR_HIDDEN_KEY = "trivia-grid:qrHidden";
  let qrHidden = $state(false);
  onMount(() => {
    try {
      qrHidden = localStorage.getItem(QR_HIDDEN_KEY) === "1";
    } catch {
      /* storage blocked: default to shown */
    }
  });
  function setQrHidden(hidden: boolean) {
    qrHidden = hidden;
    try {
      localStorage.setItem(QR_HIDDEN_KEY, hidden ? "1" : "0");
    } catch {
      /* not remembered, still works for this page */
    }
  }
  $effect(() => {
    let cancelled = false;
    QRCode.toString(joinUrl, {
      type: "svg",
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#0d1024", light: "#ffffff" },
    })
      .then((svg) => !cancelled && (qrSvg = svg))
      .catch(() => (qrSvg = ""));
    return () => {
      cancelled = true;
    };
  });
  // Who's answering: a player in single mode, a team in team mode.
  const nameOf = (id: string) => view?.contestants.find((c) => c.id === id)?.name ?? "?";
  const answering = $derived(view?.buzzOrder[0]);
  const waiting = $derived(view ? view.buzzOrder.slice(1).map(nameOf) : []);
  const unteamed = $derived(
    view && view.mode === "teams"
      ? view.players.filter((p) => !p.teamId || !view!.contestants.some((c) => c.id === p.teamId)).length
      : 0,
  );
  const hasPoints = $derived(!!view && view.contestants.some((c) => c.score > 0));

  onMount(() => {
    const hostKey = localStorage.getItem(`host:${code}`);
    if (!hostKey) {
      fatal = "This browser isn't the host for that game. Start a new game from the home page.";
      return;
    }
    conn = connectGame({
      onConnect: async (call) => {
        connected = true;
        const res = await call("host:join", { code, hostKey });
        if (!res.ok) fatal = res.error;
      },
      onState: (v) => (view = v),
      onDisconnect: () => (connected = false),
    });
    return () => conn?.close();
  });

  async function act(event: string, payload: object = {}) {
    if (!conn) return;
    const res = await conn.call(event, payload);
    error = res.ok ? "" : res.error;
  }

  /** For the final round screen, which shows its own errors. */
  async function actFinal(event: string, payload: object = {}): Promise<string | null> {
    if (!conn) return "Not connected";
    const res = await conn.call(event, payload);
    return res.ok ? null : res.error;
  }

  const finalReady = $derived(!!view && view.hasFinal && view.phase === "board" && hasPoints);
  const finalHint = $derived(
    !view?.hasFinal
      ? "This board has no final round. Add one in the board editor."
      : !hasPoints
        ? `${view.mode === "teams" ? "A team" : "Someone"} needs points before the final round.`
        : "",
  );

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(joinUrl);
    } catch {
      /* clipboard may be blocked; the link is visible anyway */
    }
  }

  // Keep the screen from dimming or locking mid-game (phones especially).
  onMount(keepAwake);
</script>

<ThemeScope theme={view?.options.theme} />

{#if fatal}
  <main class="page">
    <div class="panel">
      <p class="error">{fatal}</p>
      <button onclick={() => navigate("/")}>Home</button>
    </div>
  </main>
{:else if !view}
  <main class="page"><p class="muted">Connecting…</p></main>
{:else}
  <main class="page host">
    <header>
      <div>
        <span class="badge">Host</span>
        <h1>{view.boardTitle}</h1>
      </div>
      <div class="join panel" class:compact={qrHidden}>
        {#if qrHidden}
          <span>Code <span class="code">{code}</span></span>
          <button class="ghost small-btn" onclick={() => setQrHidden(false)} aria-expanded="false">Show QR</button>
          <a class="screen-btn" href={`/screen/${code}`} target="_blank" rel="noreferrer">📺 Big screen</a>
        {:else}
          {#if qrSvg}
            <button class="qr" onclick={() => (qrOpen = true)} aria-label="Show large QR code for players">
              <!-- SVG generated locally by the qrcode library from our own URL -->
              {@html qrSvg}
            </button>
          {/if}
          <span class="muted">Players join at</span>
          <a href={joinUrl} target="_blank" rel="noreferrer">{joinUrl}</a>
          <span>Code <span class="code">{code}</span></span>
          <button class="ghost" onclick={copyLink}>Copy link</button>
          <button class="ghost small-btn" onclick={() => setQrHidden(true)} aria-expanded="true">Hide QR</button>
          <a class="screen-btn" href={`/screen/${code}`} target="_blank" rel="noreferrer" title="Open the board, questions and scores for a TV or projector">📺 Open big screen</a>
        {/if}
      </div>
    </header>

    {#if isLocalOnly}
      <p class="warn panel">
        Phones can't open <strong>localhost</strong> links. To let players join from their own devices,
        open this app at your computer's network address (e.g. <code>http://192.168.x.x:3000</code>)
        and start the game from there.
      </p>
    {/if}
    {#if !connected}<p class="error">Reconnecting…</p>{/if}
    {#if !view.started}
      <!-- Lobby: players join and pick teams; nothing can be played yet. -->
      <section class="lobby panel">
        <div class="lobby-text">
          <h2>Lobby</h2>
          <p>
            <strong>{view.players.length}</strong> {view.players.length === 1 ? "player has" : "players have"} joined{#if view.mode === "teams" && unteamed > 0}, <span class="warn-text">{unteamed} still picking a team</span>{/if}.
          </p>
          <p class="muted">
            Put the big screen up on the TV so people can scan the QR code. Mode and teams can change until you start.
          </p>
        </div>
        <div class="lobby-actions">
          <button
            class="start-btn"
            disabled={view.players.length === 0}
            title={view.players.length === 0 ? "Wait for at least one player to join" : ""}
            onclick={() =>
              (view!.mode !== "teams" || unteamed === 0 || confirm(`${unteamed} ${unteamed === 1 ? "player hasn't" : "players haven't"} picked a team yet and can't buzz until they do. Start anyway?`)) &&
              act("host:start-game")}
          >
            ▶ Start game
          </button>
          <a class="screen-link" href={`/screen/${code}`} target="_blank" rel="noreferrer">📺 Open big screen</a>
        </div>
      </section>
    {/if}
    {#if error && view.phase === "board"}<p class="error">{error}</p>{/if}

    <div class="layout">
      {#if view.phase === "final" && view.final}
        <FinalRound {view} role="host" act={actFinal} />
      {:else}
        <!-- Tiles stay locked in the lobby. -->
        <Board {view} onPick={view.started ? (clueId) => act("host:open", { clueId }) : undefined} />
      {/if}
      <aside>
        <div class="panel side">
          <GameSettings {view} act={actFinal} />
        </div>
        <div class="panel side">
        <h3>{view.mode === "teams" ? "Teams" : "Players"}</h3>
        <Scoreboard {view} onAdjust={(contestantId, delta) => act("host:adjust", { contestantId, delta })} />
        {#if view.phase !== "final"}
          <button
            class="final-btn"
            onclick={() => confirm("Start the final round? The board is put away until it's over.") && act("host:final-start")}
            disabled={!finalReady}
            title={finalHint}
          >
            Start final round
          </button>
          {#if finalHint}<p class="muted small">{finalHint}</p>{/if}
          <button class="ghost" onclick={() => confirm("Reset all tiles? Scores are kept.") && act("host:reset")}>
            Reset board
          </button>
        {/if}
        </div>
        <div class="panel side">
          <GameLinks {code} />
        </div>
      </aside>
    </div>
  </main>

  <MusicToggle theme={view.options.theme} ducked={view.phase === "clue"} />

  {#if qrOpen}
    <div
      class="qr-overlay"
      role="presentation"
      onclick={() => (qrOpen = false)}
      onkeydown={(e) => e.key === "Escape" && (qrOpen = false)}
      transition:fade={{ duration: 150 }}
    >
      <div class="qr-big" transition:scale={{ start: 0.8, duration: 200 }}>
        {@html qrSvg}
        <p>Scan to join · <span class="code">{code}</span></p>
        <button class="ghost" onclick={() => (qrOpen = false)}>Close</button>
      </div>
    </div>
  {/if}

  {#if view.active}
    {#key view.active.clueId}
      <ClueCard active={view.active} phase={view.phase}>
        <div class="host-controls panel">
          {#if view.phase === "clue"}
            {#if view.options.hideQuestions}
              <p class="read-aloud"><span class="muted">Read this aloud. Players only see a buzzer.</span></p>
            {/if}
            <p class="secret"><span class="muted">Answer (only you see this):</span> {view.active.answer}</p>
            {#if view.buzzLock}
              <div class="read-lock">
                <BuzzLockCountdown lock={view.buzzLock} label="Read the clue · buzzers open in" />
                <button class="ghost" onclick={() => act("host:open-buzzers")}>Open buzzers now</button>
              </div>
            {/if}
            {#if view.timer}<ClueTimerBar timer={view.timer} />{/if}
            {#if view.options.timerSeconds > 0}
              <div class="row">
                {#if view.timer}
                  <button onclick={() => act("host:timer-start")}>↻ Restart timer</button>
                  <button class="ghost" onclick={() => act("host:timer-stop")}>Stop timer</button>
                {:else}
                  <button class="timer-btn" onclick={() => act("host:timer-start")}>⏱ Start timer ({view.options.timerSeconds}s)</button>
                {/if}
              </div>
            {/if}
            {#if answering}
              <p class="buzzed">
                <strong>{nameOf(answering)}</strong> buzzed in
                {#if view.mode === "teams" && view.buzzedBy[answering]}
                  <span class="muted by">({view.buzzedBy[answering]} pressed it)</span>
                {/if}
              </p>
              {#if waiting.length}<p class="muted">Next: {waiting.join(", ")}</p>{/if}
              <div class="row">
                <button class="good" onclick={() => act("host:judge", { correct: true })}>Correct +{view.active.value}</button>
                <button class="bad" onclick={() => act("host:judge", { correct: false })}>Wrong −{view.active.value}</button>
              </div>
            {:else}
              <p class="muted">Buzzers are open — waiting for {view.mode === "teams" ? "a team" : "a player"}…</p>
            {/if}
            <div class="row">
              <button onclick={() => act("host:reveal")}>Reveal answer</button>
              <button class="ghost" onclick={() => act("host:close")}>Skip to board</button>
            </div>
          {:else}
            <div class="row">
              <button class="primary" onclick={() => act("host:close")}>Back to board</button>
            </div>
          {/if}
          {#if error}<p class="error">{error}</p>{/if}
        </div>
      </ClueCard>
    {/key}
  {/if}
{/if}

<style>
  .host {
    display: grid;
    gap: 1rem;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
  }
  .badge {
    display: inline-block;
    font-size: 0.84rem;
    font-weight: 700;
    letter-spacing: 0.15em;
    text-transform: uppercase;
    color: var(--accent);
  }
  .join {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
    padding: 0.75rem 1rem;
  }
  .join.compact {
    padding: 0.5rem 0.75rem;
  }
  .lobby {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    border-color: var(--mint);
    background: linear-gradient(135deg, color-mix(in srgb, var(--mint) 10%, transparent), transparent 60%), var(--surface);
  }
  .lobby-text {
    display: grid;
    gap: 0.3rem;
  }
  .lobby-text p {
    margin: 0;
  }
  .warn-text {
    color: var(--accent);
  }
  .lobby-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }
  .start-btn {
    padding: 0.85rem 1.6rem;
    font-size: 1.29rem;
    font-family: var(--display);
    background: var(--special);
    color: var(--special-ink);
  }
  .start-btn:disabled {
    background: var(--surface-2);
    color: var(--muted);
  }
  .screen-link {
    color: var(--mint);
    font-weight: 600;
  }
  /* Opens /screen/CODE in a new tab: drag it to the TV or projector. */
  .screen-btn {
    padding: 0.45rem 0.85rem;
    border-radius: 10px;
    background: var(--special);
    color: var(--special-ink);
    font-weight: 600;
    font-size: 1.01rem;
    text-decoration: none;
  }
  .small-btn {
    padding: 0.35rem 0.7rem;
    font-size: 0.95rem;
  }
  .join a {
    color: var(--mint);
    word-break: break-all;
  }
  .final-btn {
    background: var(--special);
    color: var(--special-ink);
  }
  .final-btn:disabled {
    background: var(--surface-2);
    color: var(--muted);
  }
  .small {
    margin: -0.4rem 0 0;
    font-size: 0.9rem;
  }
  .qr {
    width: 72px;
    height: 72px;
    padding: 4px;
    background: #fff;
    border-radius: 8px;
  }
  .qr :global(svg),
  .qr-big :global(svg) {
    display: block;
    width: 100%;
    height: auto;
  }
  .qr-overlay {
    position: fixed;
    inset: 0;
    z-index: 20;
    display: grid;
    place-items: center;
    padding: 1rem;
    background: var(--overlay);
    backdrop-filter: blur(6px);
  }
  .qr-big {
    width: min(420px, 100%);
    display: grid;
    gap: 0.75rem;
    justify-items: center;
    padding: 1.25rem;
    background: #fff;
    color: #0d1024;
    border-radius: 20px;
  }
  .qr-big p {
    margin: 0;
    font-weight: 600;
  }
  .qr-big button {
    color: #0d1024;
    border-color: #ccd;
  }
  .warn {
    margin: 0;
    padding: 0.75rem 1rem;
    border-color: #8a6a1f;
    color: #ffd98a;
  }
  .warn code {
    color: var(--text);
  }
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 300px;
    gap: 1rem;
    align-items: start;
  }
  aside {
    display: grid;
    gap: 0.75rem;
  }
  .side {
    display: grid;
    gap: 0.75rem;
  }
  .by {
    font-size: 1.01rem;
  }
  @media (max-width: 860px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .host-controls {
    display: grid;
    gap: 0.6rem;
  }
  .host-controls p {
    margin: 0;
  }
  .secret {
    font-weight: 600;
  }
  .buzzed {
    font-size: 1.34rem;
    color: var(--accent);
  }
  .read-lock {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.6rem 0.8rem;
    border-radius: 10px;
    background: var(--surface-2);
  }
  .read-aloud {
    font-size: 1.01rem;
  }
  .timer-btn {
    background: var(--special);
    color: var(--special-ink);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
</style>
