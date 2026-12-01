<script lang="ts">
  import { onMount } from "svelte";
  import { keepAwake } from "../../lib/wakeLock";
  import TeamPicker from "../../components/TeamPicker.svelte";
  import ThemeScope from "../../components/ThemeScope.svelte";
  import { teamColor } from "../../lib/teams";
  import PuzzleBoard from "../../components/spin/PuzzleBoard.svelte";
  import { navigate } from "../../lib/router.svelte";
  import { connectSpin, money, type SpinView } from "../../lib/spin";

  /** Spin & Solve player phone: your turn's actions, otherwise who's up and your score. */
  let { code }: { code: string } = $props();

  const idKey = $derived(`spin-player:${code}`);
  const nameKey = $derived(`spin-name:${code}`);

  let view = $state<SpinView | null>(null);
  let me = $state<string | undefined>();
  let name = $state("");
  let joined = $state(false);
  let error = $state("");
  let connected = $state(false);
  let conn: ReturnType<typeof connectSpin> | undefined;


  async function join(call: (e: string, p?: object) => Promise<import("../../lib/socket").AckResult>) {
    if (!name.trim()) return;
    const res = await call("spin:player:join", { code, name: name.trim(), playerId: me });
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
    name = localStorage.getItem(nameKey) ?? "";
    conn = connectSpin({
      onConnect: (call) => {
        connected = true;
        if (name.trim()) join(call);
      },
      onState: (v) => (view = v),
      onDisconnect: () => (connected = false),
    });
    return () => conn?.close();
  });

  async function act(event: string, payload: object = {}) {
    if (!conn) return false;
    const res = await conn.call(event, payload);
    error = res.ok ? "" : res.error;
    return res.ok;
  }

  const r = $derived(view?.round ?? null);
  const isTeams = $derived(view?.mode === "teams");
  const myName = $derived(view?.players.find((p) => p.id === me)?.name ?? name);
  // The side this player plays for: themselves, or their team (shared turns and money).
  const mySide = $derived(view?.you?.contestantId ?? null);
  const mine = $derived(view?.contestants.find((c) => c.id === mySide));
  const myTurn = $derived(!!r && !!mySide && r.turnId === mySide && r.phase !== "solved");
  const nameOf = (id: string | null | undefined) => view?.contestants.find((c) => c.id === id)?.name ?? "?";
  const canBuyVowel = $derived(!!r && !!mine && r.vowelsLeft && mine.round >= (view?.vowelCost ?? 250));
  /** "Ana" pressed it, shown to teammates when it wasn't you. */
  const byTeammate = $derived(isTeams && r?.actorName && r.actorName !== myName ? ` (${r.actorName})` : "");

  async function actPicker(event: string, payload: object = {}): Promise<string | null> {
    if (!conn) return "Not connected";
    const res = await conn.call(event, payload);
    return res.ok ? null : res.error;
  }

  /** What everyone else sees while someone takes their turn. */
  function othersText(phase: string, value: number) {
    if (phase === "spinning") return "Spinning…";
    if (phase === "guess") return `Calling a consonant for ${money(value)}`;
    if (phase === "vowel") return "Buying a vowel";
    if (phase === "solving") return "Trying to solve it!";
    return "Deciding what to do…";
  }

  // Keep the screen from dimming or locking mid-game (phones especially).
  onMount(keepAwake);
</script>

<ThemeScope theme={view?.theme} />

{#if !joined}
  <main class="page narrow">
    <form class="panel" onsubmit={(e) => { e.preventDefault(); if (conn) join(conn.call); }}>
      <p class="kicker">Spin &amp; Solve</p>
      <h2>Join game <span class="code">{code}</span></h2>
      <label>
        Your name
        <input bind:value={name} maxlength="24" placeholder="Name" required />
      </label>
      <button class="good" type="submit" disabled={!connected}>{connected ? "Join" : "Connecting…"}</button>
      {#if error}<p class="error">{error}</p>{/if}
      <button type="button" class="ghost" onclick={() => navigate("/")}>Back</button>
    </form>
  </main>
{:else if view && isTeams && !mySide}
  <!-- Team mode: after entering a name, join a team or start one. -->
  <main class="page pick">
    <TeamPicker
      view={{ ...view, started: view.phase !== "lobby" }}
      name={myName}
      act={actPicker}
      events={{ join: "spin:set-team", create: "spin:create-team" }}
      blurb="Teammates share turns and money: anyone on the team can spin, buy a vowel or solve."
    />
  </main>
{:else if view}
  <main class="page play">
    <header>
      <span class="badge">
        {myName}{#if isTeams && mine}<span class="team-tag" style:--team={teamColor(mine.teamIndex)}>{mine.name}</span>{/if}
      </span>
      <span class="money">
        <span class="muted">This puzzle</span> <strong>{money(mine?.round ?? 0)}</strong>
        <span class="muted">Total</span> <strong class="total">{money(mine?.total ?? 0)}</strong>
      </span>
    </header>
    {#if !connected}<p class="error">Reconnecting…</p>{/if}

    {#if view.phase === "lobby"}
      <section class="panel center">
        <span class="big-emoji" aria-hidden="true">🎡</span>
        <h2>You're in!</h2>
        <p class="muted">Waiting for the host to start. Watch the big screen; your controls appear here on {isTeams ? "your team's" : "your"} turn.</p>
      </section>
    {:else if view.phase === "done"}
      <section class="panel center">
        <span class="big-emoji" aria-hidden="true">🏁</span>
        <h2>That's the game!</h2>
        <p>{isTeams ? "Your team" : "You"} finished with <strong>{money(mine?.total ?? 0)}</strong>.</p>
      </section>
    {:else if !r}
      <section class="panel center"><p class="muted">Next puzzle coming up…</p></section>
    {:else}
      <PuzzleBoard board={r.board} category={r.category} />
      {#if view.event}<p class="event {view.event.tone}">{view.event.text}</p>{/if}

      {#if r.phase === "solved"}
        <section class="panel center">
          <p>{r.winnerId && r.winnerId === mySide ? (isTeams ? "🎉 Your team solved it!" : "🎉 You solved it!") : r.winnerId ? `${nameOf(r.winnerId)} solved it.` : "Nobody got this one."}</p>
          <p class="muted">Waiting for the next puzzle…</p>
        </section>
      {:else if !myTurn}
        <section class="panel center">
          <p class="whose"><strong>{nameOf(r.turnId)}</strong>'s turn</p>
          <p class="muted">{othersText(r.phase, r.value)}</p>
        </section>
      {:else if r.phase === "spinning"}
        <section class="panel center say"><span class="big-emoji" aria-hidden="true">🎡</span><p class="whose">Spinning…{byTeammate}</p></section>
      {:else if r.phase === "guess"}
        <section class="panel center say">
          <span class="big-emoji" aria-hidden="true">🗣️</span>
          <p class="whose">{money(r.value)} each!{byTeammate}</p>
          <p>{isTeams ? "Agree on a" : "Say a"} <strong>consonant</strong>{isTeams ? " and say it" : ""} out loud to the host.</p>
        </section>
      {:else if r.phase === "vowel"}
        <section class="panel center say">
          <span class="big-emoji" aria-hidden="true">🗣️</span>
          <p class="whose">Buying a vowel{byTeammate}</p>
          <p>Say <strong>A, E, I, O or U</strong> out loud to the host. It costs {money(view.vowelCost)}.</p>
        </section>
      {:else if r.phase === "solving"}
        <section class="panel center say">
          <span class="big-emoji" aria-hidden="true">🗣️</span>
          <p class="whose">Solve it!{byTeammate}</p>
          <p>Say the whole answer out loud to the host.</p>
        </section>
      {:else}
        <section class="panel turn-panel">
          <h3>{isTeams ? "Your team's turn!" : "Your turn!"} What do you want to do?</h3>
          <div class="choices">
            <button class="spin-btn" disabled={!r.consonantsLeft} onclick={() => act("spin:spin")}>🎡 Spin</button>
            <button disabled={!canBuyVowel} onclick={() => act("spin:buy-vowel")}>Buy a vowel · {money(view.vowelCost)}</button>
            <button class="good" onclick={() => act("spin:solve")}>Solve</button>
          </div>
          {#if !r.consonantsLeft}<p class="muted small">No consonants left: buy a vowel or solve.</p>{/if}
          {#if r.vowelsLeft && (mine?.round ?? 0) < view.vowelCost}<p class="muted small">You need {money(view.vowelCost)} this puzzle to buy a vowel.</p>{/if}
          <p class="muted small">After you choose, you'll say your letter or answer out loud.{isTeams ? " Anyone on your team can press these." : ""}</p>
        </section>
      {/if}
    {/if}
    {#if error}<p class="error">{error}</p>{/if}
  </main>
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
  .kicker {
    margin: 0;
    letter-spacing: 0.25em;
    text-transform: uppercase;
    font-size: 0.84rem;
    font-weight: 700;
    color: var(--accent);
  }
  .pick {
    padding-top: 3rem;
  }
  .team-tag {
    margin-left: 0.5rem;
    padding: 0.1rem 0.55rem;
    border-radius: 999px;
    font-size: 0.84rem;
    background: var(--team);
    color: #0d1024;
    vertical-align: middle;
  }
  .play {
    max-width: 640px;
    display: grid;
    gap: 0.9rem;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .badge {
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.34rem;
  }
  .money {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
    font-size: 1.01rem;
  }
  .money strong {
    font-family: var(--display);
    font-size: 1.29rem;
    margin-right: 0.4rem;
  }
  .money .total {
    color: var(--mint);
  }
  .center {
    display: grid;
    gap: 0.5rem;
    justify-items: center;
    text-align: center;
  }
  .center p,
  .center h2 {
    margin: 0;
  }
  .big-emoji {
    font-size: 2.91rem;
  }
  .event {
    margin: 0;
    text-align: center;
    font-weight: 700;
  }
  .event.good {
    color: var(--mint);
  }
  .event.bad {
    color: var(--danger);
  }
  .whose {
    font-family: var(--display);
    font-size: 1.46rem;
  }
  .turn-panel {
    display: grid;
    gap: 0.75rem;
    border-color: var(--accent);
  }
  .turn-panel h3 {
    margin: 0;
    text-align: center;
  }
  .choices {
    display: grid;
    gap: 0.6rem;
  }
  .choices button {
    padding: 1rem;
    font-size: 1.29rem;
    font-family: var(--display);
  }
  .spin-btn {
    background: var(--special);
    color: var(--special-ink);
    font-size: 1.68rem !important;
  }
  .spin-btn:disabled {
    background: var(--surface-2);
    color: var(--muted);
  }
  .say {
    border-color: var(--accent);
  }
  .say strong {
    color: var(--accent);
  }
  .small {
    margin: 0;
    font-size: 0.95rem;
    text-align: center;
  }
</style>
