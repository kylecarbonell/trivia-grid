<script lang="ts">
  import { onMount } from "svelte";
  import ThemeScope from "../../components/ThemeScope.svelte";
  import LetterPad from "../../components/spin/LetterPad.svelte";
  import PuzzleBoard from "../../components/spin/PuzzleBoard.svelte";
  import { navigate } from "../../lib/router.svelte";
  import { CONSONANTS, VOWELS, connectSpin, money, type SpinView } from "../../lib/spin";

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

  // What the player is doing on their turn: choosing, picking a vowel, or typing a solve.
  let mode = $state<"choose" | "vowel" | "solve">("choose");
  let attempt = $state("");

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
  const mine = $derived(view?.players.find((p) => p.id === me));
  const myTurn = $derived(!!r && r.turnPlayerId === me && r.phase !== "solved");
  const nameOf = (id: string | null | undefined) => view?.players.find((p) => p.id === id)?.name ?? "?";
  const canBuyVowel = $derived(!!r && !!mine && r.vowelsLeft && mine.round >= (view?.vowelCost ?? 250));

  // Back to the main choices whenever the turn moves on.
  $effect(() => {
    if (!myTurn || r?.phase !== "turn") {
      mode = "choose";
      attempt = "";
    }
  });

  async function submitSolve(e: SubmitEvent) {
    e.preventDefault();
    if (attempt.trim()) await act("spin:solve", { text: attempt });
  }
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
{:else if view}
  <main class="page play">
    <header>
      <span class="badge">{mine?.name}</span>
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
        <p class="muted">Waiting for the host to start. Watch the big screen; your controls appear here on your turn.</p>
      </section>
    {:else if view.phase === "done"}
      <section class="panel center">
        <span class="big-emoji" aria-hidden="true">🏁</span>
        <h2>That's the game!</h2>
        <p>You finished with <strong>{money(mine?.total ?? 0)}</strong>.</p>
      </section>
    {:else if !r}
      <section class="panel center"><p class="muted">Next puzzle coming up…</p></section>
    {:else}
      <PuzzleBoard board={r.board} category={r.category} maxCols={12} />
      {#if view.event}<p class="event {view.event.tone}">{view.event.text}</p>{/if}

      {#if r.phase === "solved"}
        <section class="panel center">
          <p>{r.winnerId === me ? "🎉 You solved it!" : r.winnerId ? `${nameOf(r.winnerId)} solved it.` : "Nobody got this one."}</p>
          <p class="muted">Waiting for the next puzzle…</p>
        </section>
      {:else if !myTurn}
        <section class="panel center">
          <p class="whose"><strong>{nameOf(r.turnPlayerId)}</strong>'s turn</p>
          <p class="muted">{r.phase === "spinning" ? "Spinning…" : r.phase === "guess" ? `Picking a consonant for ${money(r.value)}` : "Deciding what to do…"}</p>
        </section>
      {:else if r.phase === "spinning"}
        <section class="panel center"><p class="whose">🎡 Spinning…</p></section>
      {:else if r.phase === "guess"}
        <section class="panel turn-panel">
          <h3>{money(r.value)} each: pick a consonant</h3>
          <LetterPad letters={CONSONANTS} called={r.called} onPick={(l) => act("spin:consonant", { letter: l })} />
        </section>
      {:else if mode === "vowel"}
        <section class="panel turn-panel">
          <h3>Buy a vowel ({money(view.vowelCost)})</h3>
          <LetterPad letters={VOWELS} called={r.called} onPick={(l) => act("spin:vowel", { letter: l })} />
          <button class="ghost" onclick={() => (mode = "choose")}>Back</button>
        </section>
      {:else if mode === "solve"}
        <form class="panel turn-panel" onsubmit={submitSolve}>
          <h3>Solve the puzzle</h3>
          <input bind:value={attempt} maxlength="100" placeholder="Type the whole answer" autocomplete="off" autocapitalize="characters" />
          <div class="actions">
            <button class="primary" type="submit" disabled={!attempt.trim()}>Solve</button>
            <button type="button" class="ghost" onclick={() => (mode = "choose")}>Back</button>
          </div>
          <p class="muted small">Spaces and punctuation don't matter. A wrong answer passes the turn.</p>
        </form>
      {:else}
        <section class="panel turn-panel">
          <h3>Your turn!</h3>
          <div class="choices">
            <button class="spin-btn" disabled={!r.consonantsLeft} onclick={() => act("spin:spin")}>🎡 Spin</button>
            <button disabled={!canBuyVowel} onclick={() => (mode = "vowel")}>Buy a vowel · {money(view.vowelCost)}</button>
            <button class="good" onclick={() => (mode = "solve")}>Solve</button>
          </div>
          {#if !r.consonantsLeft}<p class="muted small">No consonants left: buy a vowel or solve.</p>{/if}
          {#if r.vowelsLeft && (mine?.round ?? 0) < view.vowelCost}<p class="muted small">You need {money(view.vowelCost)} this puzzle to buy a vowel.</p>{/if}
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
    font-size: 0.75rem;
    font-weight: 700;
    color: var(--accent);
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
    font-size: 1.2rem;
  }
  .money {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
    font-size: 0.9rem;
  }
  .money strong {
    font-family: var(--display);
    font-size: 1.15rem;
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
    font-size: 2.6rem;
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
    font-size: 1.3rem;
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
    font-size: 1.15rem;
    font-family: var(--display);
  }
  .spin-btn {
    background: var(--special);
    color: var(--special-ink);
    font-size: 1.5rem !important;
  }
  .spin-btn:disabled {
    background: var(--surface-2);
    color: var(--muted);
  }
  .actions {
    display: flex;
    gap: 0.5rem;
  }
  .actions button {
    flex: 1;
  }
  .small {
    margin: 0;
    font-size: 0.85rem;
    text-align: center;
  }
  input {
    text-transform: uppercase;
    font-size: 1.1rem;
  }
</style>
