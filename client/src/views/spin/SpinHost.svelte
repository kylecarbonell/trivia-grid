<script lang="ts">
  import { onMount } from "svelte";
  import { keepAwake } from "../../lib/wakeLock";
  import MusicToggle from "../../components/MusicToggle.svelte";
  import ThemeScope from "../../components/ThemeScope.svelte";
  import LetterPad from "../../components/spin/LetterPad.svelte";
  import PuzzleBoard from "../../components/spin/PuzzleBoard.svelte";
  import { createJoinLink } from "../../lib/joinLink.svelte";
  import { navigate } from "../../lib/router.svelte";
  import { CONSONANTS, VOWELS, connectSpin, money, type SpinView } from "../../lib/spin";
  import { teamColor } from "../../lib/teams";
  import { THEMES } from "../../lib/themes";
  import SpinTeamEditor from "../../components/spin/SpinTeamEditor.svelte";
  import GameLinks from "../../components/GameLinks.svelte";

  /** Spin & Solve host: sees the answer, runs the game. */
  let { code }: { code: string } = $props();

  let view = $state<SpinView | null>(null);
  let fatal = $state("");
  let error = $state("");
  let connected = $state(false);
  let conn: ReturnType<typeof connectSpin> | undefined;
  const join = createJoinLink(() => code, "/spin/play");

  onMount(() => {
    const hostKey = localStorage.getItem(`spin-host:${code}`);
    if (!hostKey) {
      fatal = "This browser isn't the host for that game. Start a new game from the home page.";
      return;
    }
    conn = connectSpin({
      onConnect: async (call) => {
        connected = true;
        const res = await call("spin:host:join", { code, hostKey });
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

  /** For panels that show their own errors (the team editor). */
  async function actResult(event: string, payload: object = {}): Promise<string | null> {
    if (!conn) return "Not connected";
    const res = await conn.call(event, payload);
    return res.ok ? null : res.error;
  }

  const r = $derived(view?.round ?? null);
  const isTeams = $derived(view?.mode === "teams");
  /** A contestant's name: the player, or the team in team mode. */
  const nameOf = (id: string | null | undefined) => view?.contestants.find((c) => c.id === id)?.name ?? "?";
  const playerName = (id: string) => view?.players.find((p) => p.id === id)?.name ?? "?";
  const unteamed = $derived(isTeams && view ? view.players.filter((p) => !p.teamId).length : 0);
  function startGame() {
    if (unteamed && !confirm(`${unteamed} ${unteamed === 1 ? "player hasn't" : "players haven't"} picked a team yet and can't take turns until they do. Start anyway?`)) return;
    act("spin:start");
  }
  const lastPuzzle = $derived(!!view && view.nextIndex >= view.puzzleCount);
  const phaseText = $derived.by(() => {
    if (!r) return "";
    // In team mode, name the teammate who pressed the button.
    const who = nameOf(r.turnId) + (isTeams && r.actorName && r.phase !== "turn" ? ` (${r.actorName})` : "");
    if (r.phase === "turn") return `${who}'s turn: spin, buy a vowel, or solve`;
    if (r.phase === "spinning") return `${who} is spinning…`;
    if (r.phase === "guess") return `${who} landed on ${money(r.value)}: they say a consonant`;
    if (r.phase === "vowel") return `${who} is buying a vowel`;
    if (r.phase === "solving") return `${who} is solving: listen to their answer`;
    return r.winnerId ? `${nameOf(r.winnerId)} solved it` : "Puzzle revealed";
  });

  // Keep the screen from dimming or locking mid-game (phones especially).
  onMount(keepAwake);
</script>

<ThemeScope theme={view?.theme} />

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
        <span class="badge">Spin &amp; Solve · Host</span>
        <h1>{view.setTitle}</h1>
      </div>
      <div class="join panel">
        {#if join.qrSvg}<span class="qr">{@html join.qrSvg}</span>{/if}
        <span class="muted">Join at</span>
        <a href={join.url} target="_blank" rel="noreferrer">{join.url}</a>
        <span>Code <span class="code">{code}</span></span>
        <a class="screen-btn" href={`/spin/screen/${code}`} target="_blank" rel="noreferrer">📺 Open big screen</a>
      </div>
    </header>
    {#if !connected}<p class="error">Reconnecting…</p>{/if}
    {#if error}<p class="error">{error}</p>{/if}

    <div class="layout">
      <section class="main">
        {#if view.phase === "lobby"}
          <div class="lobby panel">
            <div>
              <h2>Lobby</h2>
              <p>
                <strong>{view.players.length}</strong> {view.players.length === 1 ? "player has" : "players have"} joined{#if unteamed}, <span class="warn-text">{unteamed} still picking a team</span>{/if}.
              </p>
              <p class="muted">{view.puzzleCount} puzzles in this set. Put the big screen on the TV so people can scan the QR code.</p>
            </div>
            <button class="start-btn" disabled={view.players.length === 0} onclick={startGame}>▶ Start game</button>
          </div>
        {:else if view.phase === "done"}
          <div class="panel center">
            <h2>That's the game!</h2>
            <p class="muted">Final standings are on the big screen.</p>
          </div>
        {:else if r}
          <p class="muted round-no">Puzzle {r.index + 1} of {view.puzzleCount}</p>
          <PuzzleBoard board={r.board} category={r.category} answer={r.answer} />
          <p class="answer"><span class="muted">Answer (only you see this):</span> {r.answer}</p>
          {#if view.event}<p class="event {view.event.tone}">{view.event.text}</p>{/if}
          <p class="phase">{phaseText}</p>
          <p class="called muted">Called: {r.called.length ? r.called.join(" ") : "none yet"}</p>
          <!-- The player says it out loud; the host enters it here. -->
          {#if r.phase === "guess"}
            <section class="panel enter">
              <h3>Click the consonant {nameOf(r.turnId)} says <span class="muted">({money(r.value)} each)</span></h3>
              <LetterPad letters={CONSONANTS} called={r.called} onPick={(l) => act("spin:letter", { letter: l })} />
            </section>
          {:else if r.phase === "vowel"}
            <section class="panel enter">
              <h3>Click the vowel {nameOf(r.turnId)} says <span class="muted">(costs {money(view.vowelCost)})</span></h3>
              <LetterPad letters={VOWELS} called={r.called} onPick={(l) => act("spin:letter", { letter: l })} />
              <button class="ghost" onclick={() => act("spin:cancel")}>Cancel: back to their choice</button>
            </section>
          {:else if r.phase === "solving"}
            <section class="panel enter">
              <h3>Is {nameOf(r.turnId)}'s answer right?</h3>
              <p class="answer-big">{r.answer}</p>
              <div class="judge">
                <button class="good" onclick={() => act("spin:solve-result", { correct: true })}>✓ Correct</button>
                <button class="bad" onclick={() => act("spin:solve-result", { correct: false })}>✗ Wrong</button>
              </div>
              <button class="ghost" onclick={() => act("spin:cancel")}>Cancel: back to their choice</button>
            </section>
          {/if}
          <div class="controls">
            {#if r.phase === "solved"}
              <button class="primary" onclick={() => act("spin:next")}>{lastPuzzle ? "Show final standings" : "Next puzzle ▶"}</button>
            {:else}
              {#if r.phase !== "solving"}
                <button class="good" disabled={r.phase === "spinning"} onclick={() => act("spin:accept-solve")} title="They said the right answer without pressing Solve">
                  ✓ {nameOf(r.turnId)} solved it
                </button>
              {/if}
              <button disabled={r.phase === "spinning"} onclick={() => act("spin:skip-turn")}>Skip turn</button>
              <button class="ghost" onclick={() => confirm("Reveal the answer? Nobody wins this puzzle.") && act("spin:reveal")}>Reveal puzzle</button>
            {/if}
          </div>
        {:else}
          <div class="panel center">
            <p>Ready for puzzle {view.nextIndex + 1} of {view.puzzleCount}.</p>
            <button class="primary" onclick={() => act("spin:next")}>{lastPuzzle ? "Show final standings" : "Next puzzle ▶"}</button>
          </div>
        {/if}
      </section>

      <aside>
        <div class="panel side">
          <SpinTeamEditor {view} act={actResult} />
        </div>
        <div class="panel side">
          <h3>{isTeams ? "Teams" : "Players"}</h3>
          <ul class="players">
            {#each view.contestants as c (c.id)}
              {@const online = c.memberIds.some((id) => view!.players.find((p) => p.id === id)?.connected)}
              <li class:turn={r?.turnId === c.id && r.phase !== "solved"} class:offline={!online} class:team={isTeams} style:--team={teamColor(c.teamIndex)}>
                <div class="row">
                  <span class="name">{c.name}</span>
                  <span class="nums">
                    <span class="round" title="This puzzle">{money(c.round)}</span>
                    <span class="total" title="Banked total">{money(c.total)}</span>
                  </span>
                  <span class="adjust">
                    <button class="ghost" onclick={() => act("spin:adjust", { contestantId: c.id, delta: -100 })} aria-label={`Subtract 100 from ${c.name}`}>−</button>
                    <button class="ghost" onclick={() => act("spin:adjust", { contestantId: c.id, delta: 100 })} aria-label={`Add 100 to ${c.name}`}>+</button>
                  </span>
                </div>
                {#if isTeams}
                  <span class="muted small">{c.memberIds.map(playerName).join(", ") || "No players yet"}</span>
                {/if}
              </li>
            {:else}
              <li class="muted">No players yet</li>
            {/each}
          </ul>
          <p class="muted small">Left: this puzzle · Right: banked total</p>
        </div>
        <div class="panel side">
          <label class="row-label">
            <span>Theme</span>
            <select value={view.theme} onchange={(e) => act("spin:theme", { theme: e.currentTarget.value })}>
              {#each THEMES as t (t.id)}<option value={t.id}>{t.icon} {t.name}</option>{/each}
            </select>
          </label>
        </div>
        <div class="panel side">
          <GameLinks {code} prefix="/spin" />
        </div>
      </aside>
    </div>
  </main>
  <MusicToggle theme={view.theme} />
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
    gap: 0.6rem;
    padding: 0.6rem 0.9rem;
  }
  .join a {
    color: var(--mint);
    word-break: break-all;
  }
  .qr {
    width: 56px;
    padding: 3px;
    background: #fff;
    border-radius: 6px;
  }
  .qr :global(svg) {
    display: block;
    width: 100%;
    height: auto;
  }
  .screen-btn {
    padding: 0.4rem 0.8rem;
    border-radius: 10px;
    background: var(--special);
    color: var(--special-ink) !important;
    font-weight: 600;
    text-decoration: none;
  }
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 300px;
    gap: 1rem;
    align-items: start;
  }
  @media (max-width: 860px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .main {
    display: grid;
    gap: 0.8rem;
    min-width: 0;
  }
  .main p {
    margin: 0;
  }
  .lobby {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    border-color: var(--mint);
  }
  .lobby p {
    margin: 0.2rem 0 0;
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
  .center {
    display: grid;
    gap: 0.75rem;
    justify-items: center;
    text-align: center;
  }
  .round-no {
    text-align: center;
  }
  .answer {
    text-align: center;
    font-weight: 600;
  }
  .event {
    text-align: center;
    font-weight: 700;
    font-size: 1.23rem;
  }
  .event.good {
    color: var(--mint);
  }
  .event.bad {
    color: var(--danger);
  }
  .phase {
    text-align: center;
    font-family: var(--display);
    font-size: 1.34rem;
  }
  .called {
    text-align: center;
    letter-spacing: 0.15em;
  }
  .enter {
    display: grid;
    gap: 0.75rem;
    border-color: var(--accent);
  }
  .enter h3 {
    margin: 0;
    text-align: center;
  }
  .answer-big {
    text-align: center;
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.79rem;
    color: var(--mint);
  }
  .judge {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
  }
  .judge button {
    padding: 0.9rem;
    font-size: 1.29rem;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
  }
  aside {
    display: grid;
    gap: 0.75rem;
  }
  .side {
    display: grid;
    gap: 0.6rem;
  }
  .players {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.35rem;
  }
  .players li {
    display: grid;
    gap: 0.2rem;
    padding: 0.45rem 0.6rem;
    border-radius: 10px;
    background: var(--surface-2);
    border: 2px solid transparent;
  }
  .players li.team {
    border-left: 4px solid var(--team);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .warn-text {
    color: var(--accent);
  }
  .players li.turn {
    border-color: var(--accent);
  }
  .players li.offline {
    opacity: 0.55;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .nums {
    display: flex;
    gap: 0.5rem;
    font-family: var(--display);
    font-weight: 700;
  }
  .round {
    color: var(--muted);
  }
  .total {
    color: var(--mint);
  }
  .adjust {
    display: flex;
    gap: 0.15rem;
  }
  .adjust button {
    padding: 0.1rem 0.45rem;
  }
  .small {
    margin: 0;
    font-size: 0.9rem;
  }
  .row-label {
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    color: var(--text);
  }
  .row-label select {
    width: auto;
  }
</style>
