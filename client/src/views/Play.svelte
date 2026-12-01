<script lang="ts">
  import { onMount } from "svelte";
  import { keepAwake } from "../lib/wakeLock";
  import FinalRound from "../components/FinalRound.svelte";
  import ClueCard from "../components/ClueCard.svelte";
  import ClueTimerBar from "../components/ClueTimerBar.svelte";
  import BuzzLockCountdown from "../components/BuzzLockCountdown.svelte";
  import TeamPicker from "../components/TeamPicker.svelte";
  import ThemeScope from "../components/ThemeScope.svelte";
  import { navigate } from "../lib/router.svelte";
  import { connectGame, type GameSocket } from "../lib/socket";
  import { teamColor } from "../lib/teams";
  import type { GameView } from "../lib/types";

  let { code }: { code: string } = $props();

  // Remembered per game so a refresh (or dropped connection) keeps your seat and score.
  const idKey = $derived(`player:${code}`);
  const nameKey = $derived(`name:${code}`);

  let view = $state<GameView | null>(null);
  let me = $state<string | undefined>();
  let name = $state("");
  let joined = $state(false);
  let error = $state("");
  let connected = $state(false);
  let conn: GameSocket | undefined;

  // The side this player buzzes and scores for: themselves, or their team.
  const mySide = $derived(view?.you?.contestantId ?? null);
  const isTeams = $derived(view?.mode === "teams");
  const myTeam = $derived(isTeams ? view?.contestants.find((c) => c.id === mySide) : undefined);
  const myName = $derived(view?.players.find((p) => p.id === me)?.name);
  const myScore = $derived(view?.contestants.find((c) => c.id === mySide)?.score ?? 0);

  const status = $derived.by(() => {
    if (!view || !mySide || view.phase !== "clue") return null;
    const pos = view.buzzOrder.indexOf(mySide);
    const by = view.buzzedBy[mySide];
    const who = by && by !== myName ? ` (${by} buzzed)` : "";
    if (pos === 0) {
      return { tone: "go", text: isTeams ? `Your team is up!${who} Agree on an answer and say it.` : "You're up! Say your answer." };
    }
    if (pos > 0) return { tone: "wait", text: `${isTeams ? "Your team buzzed" : "Buzzed"}${who}: #${pos + 1} in line` };
    if (view.locked.includes(mySide)) return { tone: "out", text: `${isTeams ? "Your team is" : "You're"} locked out for this clue` };
    if (view.buzzLock) return null; // the "Get ready…" countdown says it
    if (!view.buzzersOpen) return { tone: "out", text: view.timer?.expired ? "Time's up! Buzzers are closed" : "Buzzers closed" };
    return null;
  });
  const canBuzz = $derived(
    !!view && !!mySide && view.buzzersOpen && !view.locked.includes(mySide) && !view.buzzOrder.includes(mySide),
  );

  let teamError = $state("");
  async function switchTeam(teamId: string) {
    if (!conn) return;
    const res = await conn.call("player:set-team", { teamId });
    teamError = res.ok ? "" : res.error;
  }

  async function join(call: GameSocket["call"]) {
    if (!name.trim()) return;
    const res = await call("player:join", { code, name: name.trim(), playerId: me });
    if (!res.ok) {
      error = res.error;
      joined = false;
      return;
    }
    error = "";
    joined = true;
    me = res.playerId as string;
    localStorage.setItem(idKey, me);
    localStorage.setItem(nameKey, name.trim());
  }

  onMount(() => {
    me = localStorage.getItem(idKey) ?? undefined;
    name = sessionStorage.getItem(nameKey) ?? localStorage.getItem(nameKey) ?? "";
    conn = connectGame({
      onConnect: (call) => {
        connected = true;
        // Re-join on reconnect; the saved player id keeps the same score.
        if (name.trim()) join(call);
      },
      onState: (v) => (view = v),
      onDisconnect: () => (connected = false),
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" && canBuzz && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        buzz();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      conn?.close();
    };
  });

  function submitName(e: SubmitEvent) {
    e.preventDefault();
    if (conn) join(conn.call);
  }

  async function actFinal(event: string, payload: object = {}): Promise<string | null> {
    if (!conn) return "Not connected";
    const res = await conn.call(event, payload);
    return res.ok ? null : res.error;
  }

  async function buzz() {
    if (!conn || !canBuzz) return;
    navigator.vibrate?.(40);
    await conn.call("player:buzz");
  }

  // Keep the screen from dimming or locking mid-game (phones especially).
  onMount(keepAwake);
</script>

<ThemeScope theme={view?.options.theme} />

{#if !joined}
  <main class="page narrow">
    <form class="panel" onsubmit={submitName}>
      <h2>Join game <span class="code">{code}</span></h2>
      <label>
        Your name
        <input bind:value={name} maxlength="24" placeholder="Name" required />
      </label>
      <button class="good" type="submit" disabled={!connected}>
        {connected ? "Join" : "Connecting…"}
      </button>
      {#if error}<p class="error">{error}</p>{/if}
      <button type="button" class="ghost" onclick={() => navigate("/")}>Back</button>
    </form>
  </main>
{:else if view && isTeams && !mySide}
  <!-- Team mode: after entering a name, join a team or start one. -->
  <main class="page pick">
    <TeamPicker {view} name={myName ?? name} act={actFinal} />
  </main>
{:else if view}
  <main class="page play">
    <header>
      <div>
        <span class="badge">Player · {myName}</span>
        <h1>{view.boardTitle}</h1>
      </div>
      <span class="muted">Game <span class="code">{code}</span></span>
    </header>
    {#if !connected}<p class="error">Reconnecting…</p>{/if}

    {#if isTeams}
      <div class="team-bar panel" style:--team={teamColor(myTeam?.teamIndex ?? -1)}>
        <span class="swatch"></span>
        <span>
          {#if myTeam}You're on <strong>{myTeam.name}</strong>{:else}Pick a team{/if}
          <span class="muted small">· shared buzzer and score</span>
        </span>
        <label class="switch">
          <span class="muted small">Switch</span>
          <select
            value={mySide ?? ""}
            disabled={view.phase !== "board"}
            title={view.phase !== "board" ? "You can switch teams between clues" : ""}
            onchange={(e) => switchTeam(e.currentTarget.value)}
            aria-label="Switch team"
          >
            {#if !mySide}<option value="" disabled>Choose…</option>{/if}
            {#each view.contestants as t (t.id)}
              <option value={t.id}>{t.name}</option>
            {/each}
          </select>
        </label>
      </div>
      {#if teamError}<p class="error">{teamError}</p>{/if}
    {/if}

    {#if view.phase === "final" && view.final}
      <FinalRound {view} role="player" mine={mySide} act={actFinal} />
    {:else}
      <!-- Between clues: the board and scores are on the big screen. -->
      <section class="waiting panel">
        {#if !view.started}
          <span class="eyes" aria-hidden="true">🎉</span>
          <h2>You're in!</h2>
          <p class="muted">Waiting for the host to start the game. Your buzzer pops up here when a clue opens.</p>
        {:else}
          <span class="eyes" aria-hidden="true">👀</span>
          <h2>Eyes on the big screen</h2>
          <p class="muted">Waiting for the host to pick a clue. Your buzzer pops up here.</p>
        {/if}
        <div class="my-score">
          <span class="muted">{isTeams ? myTeam?.name ?? "Your team" : "Your score"}</span>
          <strong class:neg={myScore < 0}>{myScore}</strong>
        </div>
      </section>
    {/if}
  </main>

  {#if view.active}
    {#key view.active.clueId}
      <ClueCard active={view.active} phase={view.phase}>
        {#if view.phase === "clue" && view.buzzLock}<BuzzLockCountdown lock={view.buzzLock} />{/if}
        {#if view.phase === "clue" && view.timer}<ClueTimerBar timer={view.timer} />{/if}
        {#if view.phase === "clue"}
          <button class="buzzer" onclick={buzz} disabled={!canBuzz}>
            {view.buzzLock ? "WAIT" : "BUZZ"}
            <small>{#if view.buzzLock}Listen to the clue first{:else if myTeam}for {myTeam.name}<span class="kbd-hint"> · or press space</span>{:else}<span class="kbd-hint">or press space</span>{/if}</small>
          </button>
        {/if}
        {#if status}
          <p class={`status ${status.tone}`}>{status.text}</p>
        {/if}
      </ClueCard>
    {/key}
  {/if}
{/if}

<style>
  .narrow {
    max-width: 420px;
    padding-top: 4rem;
  }
  .narrow form {
    display: grid;
    gap: 0.9rem;
  }
  .play {
    display: grid;
    gap: 1rem;
  }
  .pick {
    padding-top: 3rem;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .badge {
    font-size: 0.84rem;
    font-weight: 700;
    letter-spacing: 0.15em;
    text-transform: uppercase;
    color: var(--mint);
  }
  .play {
    max-width: 640px;
  }
  .waiting {
    display: grid;
    gap: 0.6rem;
    justify-items: center;
    text-align: center;
    padding: clamp(1.5rem, 6vw, 3rem) 1.25rem;
  }
  .waiting h2,
  .waiting p {
    margin: 0;
  }
  .eyes {
    font-size: 2.91rem;
  }
  .my-score {
    display: grid;
    gap: 0.2rem;
    margin-top: 0.75rem;
    padding: 0.75rem 1.5rem;
    border-radius: 14px;
    background: var(--surface-2);
  }
  .my-score strong {
    font-family: var(--display);
    font-size: 2.69rem;
    color: var(--mint);
  }
  .my-score strong.neg {
    color: var(--danger);
  }
  .team-bar {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
    padding: 0.65rem 0.9rem;
    border-left: 4px solid var(--team);
  }
  .team-bar strong {
    color: var(--team);
  }
  .swatch {
    width: 14px;
    height: 14px;
    border-radius: 4px;
    background: var(--team);
    flex: none;
  }
  .small {
    font-size: 0.9rem;
  }
  .switch {
    margin-left: auto;
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
  }
  .switch select {
    width: auto;
    padding: 0.3rem 0.5rem;
  }

  .buzzer {
    display: grid;
    gap: 0.2rem;
    justify-self: center;
    width: min(320px, 100%);
    padding: 1.4rem;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-ink);
    font-family: var(--display);
    font-size: 2.24rem;
    font-weight: 700;
    letter-spacing: 0.15em;
    box-shadow:
      0 8px 0 var(--accent-shadow),
      0 20px 40px color-mix(in srgb, var(--accent) 35%, transparent);
  }
  .buzzer small {
    font-size: 0.84rem;
    letter-spacing: 0.05em;
    font-family: "Inter", sans-serif;
    opacity: 0.7;
  }
  .buzzer:active:not(:disabled) {
    transform: translateY(6px);
    box-shadow: 0 2px 0 var(--accent-shadow);
  }
  .buzzer:disabled {
    background: var(--surface-2);
    color: var(--muted);
    box-shadow: none;
  }

  .status {
    margin: 0;
    text-align: center;
    font-weight: 700;
    font-size: 1.29rem;
  }
  .status.go {
    color: var(--mint);
  }
  .status.wait {
    color: var(--muted);
  }
  .status.out {
    color: var(--danger);
  }
</style>
