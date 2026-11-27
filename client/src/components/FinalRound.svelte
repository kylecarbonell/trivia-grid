<script lang="ts">
  import { onMount } from "svelte";
  import { flip } from "svelte/animate";
  import { scale } from "svelte/transition";
  import type { FinalParticipant, GameView } from "../lib/types";

  type Props = {
    view: GameView;
    /** screen: the shared big screen, view-only. */
    role: "host" | "player" | "screen";
    /** Players only: the contestant this device plays for (their own id, or their team's). */
    mine?: string | null;
    /** Sends a socket event; resolves to an error message, or null on success. */
    act: (event: string, payload?: object) => Promise<string | null>;
  };
  let { view, role, mine: mySide, act }: Props = $props();

  const final = $derived(view.final!);
  const isHost = $derived(role === "host");
  const isScreen = $derived(role === "screen");
  const isTeams = $derived(view.mode === "teams");
  const contestants = $derived(new Map(view.contestants.map((c) => [c.id, c])));
  const mine = $derived(final.participants.find((p) => p.contestantId === mySide));
  const myScore = $derived(mySide ? (contestants.get(mySide)?.score ?? 0) : 0);
  // What this side has entered so far, from the server, so teammates stay in sync.
  const entered_ = $derived(final.mine);

  // ---- big card: category on the front, question on the back
  let entered = $state(false);
  onMount(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => (entered = true)));
    return () => cancelAnimationFrame(id);
  });
  const cardFlipped = $derived(entered && final.stage !== "wager");

  // ---- countdown. The server sends time *remaining*, so device clocks don't need to agree.
  let deadline = $state<number | null>(null);
  let now = $state(Date.now());
  $effect(() => {
    deadline = final.remainingMs === null ? null : Date.now() + final.remainingMs;
  });
  onMount(() => {
    const id = setInterval(() => (now = Date.now()), 100);
    return () => clearInterval(id);
  });
  const msLeft = $derived(deadline === null ? 0 : Math.max(0, deadline - now));
  const timeUp = $derived(final.stage === "answer" && deadline !== null && msLeft === 0);

  // ---- player inputs. What's been saved comes back from the server (final.mine),
  // which only ever includes this player's own side.
  let wagerInput = $state<number | null>(null);
  let responseInput = $state("");
  let error = $state("");

  async function run(event: string, payload?: object) {
    error = (await act(event, payload)) ?? "";
    return !error;
  }

  async function sendWager(amount: number) {
    const value = Math.max(0, Math.min(myScore, Math.floor(amount)));
    wagerInput = value;
    await run("player:final-wager", { amount: value });
  }

  async function sendResponse(e: SubmitEvent) {
    e.preventDefault();
    await run("player:final-answer", { response: responseInput });
  }

  function byline(by: string | undefined) {
    return isTeams && by ? ` (set by ${by})` : "";
  }

  // ---- host helpers
  const wageredCount = $derived(final.participants.filter((p) => p.wagered).length);
  const answeredCount = $derived(final.participants.filter((p) => p.answered).length);
  const allJudged = $derived(final.participants.every((p) => p.correct !== null));
  const watching = $derived(view.contestants.filter((c) => !final.participants.some((f) => f.contestantId === c.id)));

  const standings = $derived([...view.contestants].sort((a, b) => b.score - a.score));
  const topScore = $derived(standings[0]?.score ?? 0);

  function signed(n: number) {
    return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "±0";
  }
  function outcome(p: FinalParticipant) {
    return p.correct === null || p.wager === undefined ? "" : signed(p.correct ? p.wager : -p.wager);
  }
</script>

<section class="final">
  <div class="banner">
    <span class="badge">Final round</span>
    {#if final.stage === "answer"}
      <span class="clock" class:low={msLeft < 10_000}>{Math.ceil(msLeft / 1000)}s</span>
    {/if}
  </div>

  {#if final.stage !== "done"}
    <div class="stage">
      <div class="card" class:flipped={cardFlipped}>
        <div class="face front">
          <small>Category</small>
          <p>{final.category}</p>
        </div>
        <div class="face back">
          <small>{final.category}</small>
          <p>{final.question ?? ""}</p>
        </div>
      </div>
      {#if final.stage === "answer"}
        <div class="timer" aria-hidden="true">
          <div class="fill" style:width={`${(msLeft / final.durationMs) * 100}%`}></div>
        </div>
      {/if}
    </div>
  {/if}

  {#if isHost && final.answer && final.stage !== "done"}
    <p class="secret"><span class="muted">Correct answer (only you see this):</span> {final.answer}</p>
  {/if}

  <!-- ============================== WAGER ============================== -->
  {#if final.stage === "wager"}
    {#if isHost}
      <div class="panel controls">
        <h3>Wagers: {wageredCount} of {final.participants.length} in</h3>
        <ul class="people">
          {#each final.participants as p (p.contestantId)}
            <li>
              <span>{p.name}</span>
              <span class="muted">score {contestants.get(p.contestantId)?.score ?? 0}</span>
              <span class:done={p.wagered}>{p.wagered ? `✓ ${p.wager}` : "thinking…"}</span>
            </li>
          {/each}
        </ul>
        {#if watching.length}
          <p class="muted small">Watching (no points to wager): {watching.map((c) => c.name).join(", ")}</p>
        {/if}
        <div class="row">
          <button class="primary" onclick={() => run("host:final-question")}>
            Show the question{wageredCount < final.participants.length ? " (missing wagers count as 0)" : ""}
          </button>
          <button class="ghost" onclick={() => confirm("Cancel the final round and go back to the board?") && run("host:final-cancel")}>
            Cancel
          </button>
        </div>
      </div>
    {:else if mine}
      <form class="panel controls" onsubmit={(e) => { e.preventDefault(); sendWager(wagerInput ?? 0); }}>
        <h3>How much {isTeams ? "does your team" : "do you"} want to wager?</h3>
        <p class="muted small">
          {isTeams ? "Your team has" : "You have"} {myScore}. Bet anything from 0 to {myScore}; {isTeams ? "anyone on the team" : "you"} can change it until the question appears.
        </p>
        <div class="row">
          <input type="number" min="0" max={myScore} step="1" bind:value={wagerInput} placeholder="0" aria-label="Wager" />
          <button class="primary" type="submit">Lock in</button>
        </div>
        <div class="row">
          <button type="button" class="chip" onclick={() => sendWager(0)}>Nothing</button>
          <button type="button" class="chip" onclick={() => sendWager(Math.floor(myScore / 2))}>Half ({Math.floor(myScore / 2)})</button>
          <button type="button" class="chip" onclick={() => sendWager(myScore)}>Everything ({myScore})</button>
        </div>
        {#if entered_?.wager !== undefined}<p class="ok">Wager locked in: {entered_.wager}{byline(entered_.wagerBy)}</p>{/if}
      </form>
    {:else if isScreen}
      <div class="panel controls screen-progress">
        <h3>Placing wagers… {wageredCount} of {final.participants.length} in</h3>
        <ul class="people">
          {#each final.participants as p (p.contestantId)}
            <li><span>{p.name}</span><span class:done={p.wagered}>{p.wagered ? "✓ locked in" : "thinking…"}</span></li>
          {/each}
        </ul>
      </div>
    {:else}
      <p class="panel muted center">{isTeams ? "Your team needs" : "You need"} points to play the final round. Watch along!</p>
    {/if}
  {/if}

  <!-- ============================== ANSWER ============================== -->
  {#if final.stage === "answer"}
    {#if isHost}
      <div class="panel controls">
        <h3>Answers: {answeredCount} of {final.participants.length} in</h3>
        <ul class="people">
          {#each final.participants as p (p.contestantId)}
            <li><span>{p.name}</span><span class:done={p.answered}>{p.answered ? "✓ answered" : "typing…"}</span></li>
          {/each}
        </ul>
        <div class="row">
          <button onclick={() => run("host:final-lock")}>Lock answers now</button>
        </div>
      </div>
    {:else if mine}
      <form class="panel controls" onsubmit={sendResponse}>
        <h3>{isTeams ? "Your team's answer" : "Your answer"}</h3>
        <div class="row">
          <input bind:value={responseInput} maxlength="200" placeholder="Type your answer" disabled={timeUp} aria-label="Your answer" />
          <button class="primary" type="submit" disabled={timeUp || !responseInput.trim()}>
            {entered_?.response === undefined ? "Submit" : "Update"}
          </button>
        </div>
        {#if timeUp}
          <p class="muted">Time's up!</p>
        {:else if entered_?.response !== undefined}
          <p class="ok">Saved: "{entered_.response}"{byline(entered_.responseBy)}. {isTeams ? "Anyone on the team" : "You"} can change it until time runs out.</p>
        {/if}
      </form>
    {:else if isScreen}
      <div class="panel controls screen-progress">
        <h3>{isTeams ? "Teams are" : "Players are"} writing their answers… {answeredCount} of {final.participants.length} in</h3>
        <ul class="people">
          {#each final.participants as p (p.contestantId)}
            <li><span>{p.name}</span><span class:done={p.answered}>{p.answered ? "✓ answered" : "typing…"}</span></li>
          {/each}
        </ul>
      </div>
    {:else}
      <p class="panel muted center">{isTeams ? "Teams are" : "Players are"} writing their answers…</p>
    {/if}
  {/if}

  <!-- ============================== REVEAL ============================== -->
  {#if final.stage === "reveal"}
    <div class="reveals">
      {#each final.participants as p (p.contestantId)}
        <div class="reveal" class:flipped={p.revealed} class:right={p.correct === true} class:wrong={p.correct === false}>
          <div class="inner">
            <div class="face front">
              <strong>{p.name}</strong>
              <span class="muted">?</span>
            </div>
            <div class="face back">
              <strong>{p.name}</strong>
              <span class="response">{p.response || "(no answer)"}</span>
              <span class="wager">wagered {p.wager ?? 0}</span>
              {#if p.correct !== null}<span class="result">{p.correct ? "✓" : "✗"} {outcome(p)}</span>{/if}
            </div>
          </div>
          {#if isHost}
            <div class="host-actions">
              {#if !p.revealed}
                <span class="muted small peek">“{p.response || "no answer"}”</span>
                <button onclick={() => run("host:final-reveal", { contestantId: p.contestantId })}>Reveal</button>
              {:else if p.correct === null}
                <button class="good" onclick={() => run("host:final-judge", { contestantId: p.contestantId, correct: true })}>Right</button>
                <button class="bad" onclick={() => run("host:final-judge", { contestantId: p.contestantId, correct: false })}>Wrong</button>
              {/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>
    {#if isHost}
      <div class="row center">
        <button class="primary" onclick={() => run("host:final-finish")} disabled={!allJudged}>
          {allJudged ? "Show final standings" : "Reveal and judge every answer"}
        </button>
      </div>
    {:else}
      <p class="muted center">The host is revealing answers…</p>
    {/if}
  {/if}

  <!-- ============================== DONE ============================== -->
  {#if final.stage === "done"}
    <div class="results" in:scale={{ start: 0.9, duration: 400 }}>
      <p class="answer-line"><span class="muted">The answer was</span> <strong>{final.answer}</strong></p>
      <ol class="podium">
        {#each standings as p, i (p.id)}
          <li animate:flip={{ duration: 400 }} class:winner={p.score === topScore && topScore > 0} class:me={p.id === mySide}>
            <span class="rank">{p.score === topScore && topScore > 0 ? "👑" : i + 1}</span>
            <span class="name">{p.name}</span>
            <span class="score" class:neg={p.score < 0}>{p.score}</span>
          </li>
        {/each}
      </ol>
      {#if isHost}
        <div class="row center"><button class="ghost" onclick={() => run("host:final-cancel")}>Back to the board</button></div>
      {/if}
    </div>
  {/if}

  {#if error}<p class="error center">{error}</p>{/if}
</section>

<style>
  .final {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
    max-width: 900px;
    width: 100%;
    min-width: 0;
    margin: 0 auto;
  }
  .banner {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 1rem;
  }
  .badge {
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.23rem;
    letter-spacing: 0.25em;
    text-transform: uppercase;
    background: linear-gradient(90deg, var(--accent-2), var(--mint));
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
  .clock {
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.57rem;
    color: var(--mint);
    min-width: 3ch;
  }
  .clock.low {
    color: var(--accent);
  }

  /* Big flip card */
  .stage {
    display: grid;
    gap: 0.5rem;
    perspective: 1600px;
  }
  /* Both faces sit in the same grid cell, so the card is as tall as its
     longer face: long questions on narrow phones grow the card instead of
     overflowing it. */
  .card {
    display: grid;
    transform-style: preserve-3d;
    transition: transform 900ms cubic-bezier(0.45, 0.05, 0.2, 1);
  }
  .card .face {
    position: relative;
    inset: auto;
    grid-area: 1 / 1;
    min-height: clamp(170px, 30vw, 360px);
  }
  .card.flipped {
    transform: rotateY(180deg);
  }
  .face {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    gap: 0.5rem;
    padding: clamp(1rem, 4vw, 3rem);
    border-radius: 20px;
    text-align: center;
    backface-visibility: hidden;
  }
  .card .face {
    box-shadow: 0 30px 80px rgba(0, 0, 0, 0.45);
  }
  .card .front {
    background: var(--card-final);
  }
  .card .back {
    background: var(--card-back);
    transform: rotateY(180deg);
  }
  .card small {
    text-transform: uppercase;
    letter-spacing: 0.2em;
    font-weight: 600;
    opacity: 0.75;
  }
  .card p {
    margin: 0;
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.4rem, 4.03vw, 2.69rem);
    line-height: 1.2;
    text-wrap: balance;
  }
  .card .front p {
    font-size: clamp(2.02rem, 6.72vw, 4.03rem);
    color: var(--tile-ink);
  }
  .timer {
    height: 8px;
    border-radius: 999px;
    background: var(--surface-2);
    overflow: hidden;
  }
  .fill {
    height: 100%;
    background: linear-gradient(90deg, var(--accent), var(--mint));
    transition: width 100ms linear;
  }

  .secret {
    margin: 0;
    text-align: center;
    font-weight: 600;
  }
  .controls {
    display: grid;
    gap: 0.75rem;
  }
  .controls h3,
  .controls p {
    margin: 0;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }
  .row input {
    flex: 1;
    min-width: 160px;
  }
  .center {
    text-align: center;
    justify-content: center;
  }
  .small {
    font-size: 0.95rem;
  }
  .ok {
    color: var(--mint);
    font-weight: 600;
  }
  .chip {
    padding: 0.35rem 0.75rem;
    font-size: 0.95rem;
    border-radius: 999px;
  }
  .screen-progress {
    font-size: clamp(1.12rem, 1.68vw, 1.57rem);
  }
  .people {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.35rem;
  }
  .people li {
    display: flex;
    gap: 0.75rem;
    justify-content: space-between;
    padding: 0.45rem 0.7rem;
    border-radius: 8px;
    background: var(--surface-2);
  }
  .people li span:first-child {
    flex: 1;
  }
  .people .done {
    color: var(--mint);
    font-weight: 600;
  }

  /* Answer reveal cards */
  .reveals {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 0.75rem;
    perspective: 1200px;
  }
  .reveal {
    display: grid;
    gap: 0.4rem;
  }
  .inner {
    position: relative;
    min-height: 150px;
    transform-style: preserve-3d;
    transition: transform 700ms cubic-bezier(0.3, 1.3, 0.5, 1);
  }
  .reveal.flipped .inner {
    transform: rotateY(180deg);
  }
  .reveal .face {
    gap: 0.3rem;
    padding: 0.9rem;
    border: 2px solid transparent;
  }
  .reveal .front {
    background: var(--tile);
  }
  .reveal .front span {
    font-family: var(--display);
    font-size: 2.46rem;
  }
  .reveal .back {
    background: var(--surface-2);
    transform: rotateY(180deg);
  }
  .reveal.right .back {
    border-color: var(--mint);
  }
  .reveal.wrong .back {
    border-color: var(--danger);
  }
  .response {
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.4rem;
    word-break: break-word;
  }
  .wager {
    color: var(--muted);
    font-size: 0.95rem;
  }
  .result {
    font-weight: 700;
  }
  .reveal.right .result {
    color: var(--mint);
  }
  .reveal.wrong .result {
    color: var(--danger);
  }
  .host-actions {
    display: flex;
    gap: 0.4rem;
    justify-content: center;
    align-items: center;
    flex-wrap: wrap;
    min-height: 2.4rem;
  }
  .host-actions button {
    padding: 0.4rem 0.8rem;
  }
  .peek {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Final standings */
  .results {
    display: grid;
    gap: 1rem;
  }
  .answer-line {
    margin: 0;
    text-align: center;
    font-size: 1.34rem;
  }
  .answer-line strong {
    color: var(--mint);
  }
  .podium {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }
  .podium li {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.8rem 1.1rem;
    border-radius: 14px;
    background: var(--surface);
    border: 1px solid var(--border);
    font-size: 1.23rem;
  }
  .podium li.winner {
    background: linear-gradient(135deg, rgba(255, 209, 102, 0.22), rgba(63, 228, 176, 0.12));
    border-color: #ffd166;
    font-size: 1.57rem;
    transform: scale(1.02);
  }
  .podium li.me {
    box-shadow: 0 0 0 2px var(--mint);
  }
  .rank {
    width: 2rem;
    text-align: center;
    font-family: var(--display);
    font-weight: 700;
  }
  .podium .name {
    flex: 1;
    font-weight: 600;
  }
  .podium .score {
    font-family: var(--display);
    font-weight: 700;
    color: var(--mint);
  }
  .podium .score.neg {
    color: var(--danger);
  }

  @media (prefers-reduced-motion: reduce) {
    .card,
    .inner {
      transition-duration: 1ms;
    }
  }
</style>
