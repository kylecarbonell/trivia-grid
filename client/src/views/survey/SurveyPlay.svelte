<script lang="ts">
  import { onMount } from "svelte";
  import { keepAwake } from "../../lib/wakeLock";
  import BuzzLockCountdown from "../../components/BuzzLockCountdown.svelte";
  import ClueTimerBar from "../../components/ClueTimerBar.svelte";
  import TeamPicker from "../../components/TeamPicker.svelte";
  import ThemeScope from "../../components/ThemeScope.svelte";
  import AnswerBoard from "../../components/survey/AnswerBoard.svelte";
  import BonusBoard from "../../components/survey/BonusBoard.svelte";
  import StrikeMarks from "../../components/survey/StrikeMarks.svelte";
  import { navigate } from "../../lib/router.svelte";
  import type { AckResult } from "../../lib/socket";
  import { connectSurvey, multiplierLabel, points, type SurveyView } from "../../lib/survey";
  import { teamColor } from "../../lib/teams";

  /** Top Answers phone: the buzzer, the question, Play / Pass, and how it's going. */
  let { code }: { code: string } = $props();

  const idKey = $derived(`survey-player:${code}`);
  const nameKey = $derived(`survey-name:${code}`);

  let view = $state<SurveyView | null>(null);
  let me = $state<string | undefined>();
  let name = $state("");
  let joined = $state(false);
  let error = $state("");
  let connected = $state(false);
  let conn: ReturnType<typeof connectSurvey> | undefined;

  async function join(call: (e: string, p?: object) => Promise<AckResult>) {
    if (!name.trim()) return;
    const res = await call("survey:player:join", { code, name: name.trim(), playerId: me });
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

  const r = $derived(view?.round ?? null);
  const isTeams = $derived(view?.mode === "teams");
  const myName = $derived(view?.players.find((p) => p.id === me)?.name ?? name);
  const mySide = $derived(view?.you?.contestantId ?? null);
  const mine = $derived(view?.contestants.find((c) => c.id === mySide));
  const nameOf = (id: string | null | undefined) => view?.contestants.find((c) => c.id === id)?.name ?? "?";
  const you = $derived(isTeams ? "Your team" : "You");

  const canBuzz = $derived.by(() => {
    if (!r || !mySide || !r.buzzersOpen || r.buzzOrder.includes(mySide)) return false;
    if (r.stage === "faceoff") return !r.attempts.some((a) => a.contestantId === mySide);
    if (r.stage === "steal") return mySide !== r.controlId && !r.stealId;
    return false;
  });
  /** Show the buzzer at all (face-off, or a steal open to buzzing). */
  const buzzStage = $derived(!!r && (r.stage === "faceoff" || (r.stage === "steal" && !r.stealId && r.buzzersOpen)));
  const answering = $derived(!!r && !!mySide && r.answeringId === mySide && r.stage !== "decide");
  const byTeammate = $derived(isTeams && r?.answeringBy && r.answeringBy !== myName ? ` (${r.answeringBy} buzzed)` : "");

  const status = $derived.by(() => {
    if (!r || !mySide) return "";
    if (r.stage === "faceoff") {
      if (answering) return `${you === "You" ? "You're" : "Your team is"} up${byTeammate}! Say your answer out loud.`;
      if (r.attempts.some((a) => a.contestantId === mySide)) return "You've had your face-off answer. Fingers crossed…";
      const pos = r.buzzOrder.indexOf(mySide);
      if (pos > 0) return `Buzzed in: #${pos + 1} in line`;
      if (r.answeringId) return `${nameOf(r.answeringId)} is answering…`;
      return "";
    }
    if (r.stage === "decide") return r.controlId === mySide ? "" : `${nameOf(r.controlId)} won the face-off and is deciding…`;
    if (r.stage === "play") {
      return r.controlId === mySide
        ? `${you} ${isTeams ? "is" : "are"} playing! Keep naming answers out loud.`
        : `${nameOf(r.controlId)} is playing. Think of an answer in case they strike out!`;
    }
    if (r.stage === "steal") {
      if (r.stealId === mySide) return `Steal! ${isTeams ? "Agree on one answer and say it" : "Say one answer"} out loud.`;
      if (r.controlId === mySide) return `Three strikes. ${r.stealId ? nameOf(r.stealId) : "Someone"} can steal your points…`;
      if (r.stealId) return `${nameOf(r.stealId)} is trying to steal.`;
      return "Buzz in to steal the points!";
    }
    if (r.winnerId === mySide) return `🎉 ${you} won ${points(r.banked)} points!`;
    return r.winnerId ? `${nameOf(r.winnerId)} won ${points(r.banked)} points.` : "Nobody scored this one.";
  });

  async function buzz() {
    if (!conn || !canBuzz) return;
    navigator.vibrate?.(40);
    await conn.call("survey:buzz");
  }

  async function act(event: string, payload: object = {}) {
    if (!conn) return;
    const res = await conn.call(event, payload);
    error = res.ok ? "" : res.error;
  }
  async function actPicker(event: string, payload: object = {}): Promise<string | null> {
    if (!conn) return "Not connected";
    const res = await conn.call(event, payload);
    return res.ok ? null : res.error;
  }

  onMount(() => {
    me = localStorage.getItem(idKey) ?? undefined;
    name = localStorage.getItem(nameKey) ?? "";
    conn = connectSurvey({
      onConnect: (call) => {
        connected = true;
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

  // Keep the screen from dimming or locking mid-game (phones especially).
  onMount(keepAwake);
</script>

<ThemeScope theme={view?.options.theme} />

{#if !joined}
  <main class="page narrow">
    <form class="panel" onsubmit={(e) => { e.preventDefault(); if (conn) join(conn.call); }}>
      <p class="kicker">Top Answers</p>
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
  <main class="page pick">
    <TeamPicker
      view={{ ...view, started: view.phase !== "lobby" }}
      name={myName}
      act={actPicker}
      events={{ join: "survey:set-team", create: "survey:create-team" }}
      blurb="Teammates share one buzzer and one score, and play each question together."
    />
  </main>
{:else if view}
  <main class="page play">
    <header>
      <span class="badge">
        {myName}{#if isTeams && mine}<span class="team-tag" style:--team={teamColor(mine.teamIndex)}>{mine.name}</span>{/if}
      </span>
      <span class="score"><span class="muted">Score</span> <strong>{points(mine?.score ?? 0)}</strong></span>
    </header>
    {#if !connected}<p class="error">Reconnecting…</p>{/if}

    {#if view.phase === "lobby"}
      <section class="panel center">
        <span class="big-emoji" aria-hidden="true">📋</span>
        <h2>You're in!</h2>
        <p class="muted">Waiting for the host to start. Your buzzer appears here when a question comes up.</p>
      </section>
    {:else if view.phase === "bonus" && view.bonus}
      {@const b = view.bonus}
      {@const myTurn = b.stage === "turn" && b.playerIds[b.turn] === me}
      <div class="q-head">
        <span class="bonus">⚡ Bonus round</span>
        <span>for <strong class="for">{nameOf(b.contestantId)}</strong></span>
      </div>
      {#if myTurn}
        <section class="panel decide">
          <h3>Your turn! Answer fast, out loud.</h3>
          <p class="muted">Question {b.current + 1} of {b.questions.length}{b.turn === 1 ? ". Don't repeat the first player's answers" : ""}</p>
          {#if b.questions[b.current].question}<p class="question">{b.questions[b.current].question}</p>{/if}
        </section>
        {#if b.timer}<ClueTimerBar timer={b.timer} />{/if}
      {:else}
        <p class="status">
          {#if b.stage === "setup"}{b.playerNames[0]}{b.playerNames[0] !== b.playerNames[1] ? ` and ${b.playerNames[1]}` : ""} will play. Reach {view.bonusTarget} to double the points!
          {:else if b.stage === "turn"}{b.playerNames[b.turn]} is answering…
          {:else if b.stage === "between"}{b.playerIds[1] === me ? "You're next! Don't repeat the first player's answers." : `${b.playerNames[1]} is up next.`}
          {:else if b.stage === "reveal"}Revealing the answers…
          {:else}{b.won ? `🏆 Bonus won: +${points(b.banked)}!` : `+${points(b.banked)} from the bonus round.`}{/if}
        </p>
      {/if}
      {#if view.event}<p class="event {view.event.tone}">{view.event.text}</p>{/if}
      <BonusBoard bonus={b} target={view.bonusTarget} />
    {:else if view.phase === "done"}
      <section class="panel center">
        <span class="big-emoji" aria-hidden="true">🏁</span>
        <h2>That's the game!</h2>
        <p>{you} finished with <strong>{points(mine?.score ?? 0)}</strong> points.</p>
      </section>
    {:else if !r}
      <section class="panel center"><p class="muted">Next question coming up…</p></section>
    {:else}
      <div class="q-head">
        <span class="muted">Question {r.index + 1} of {view.questionCount}</span>
        {#if r.multiplier > 1}<span class="bonus">{multiplierLabel(r.multiplier)}</span>{/if}
        <span>Pot <strong>{points(r.pot)}</strong></span>
      </div>
      {#if r.question}
        <p class="question">{r.question}</p>
      {:else}
        <p class="question muted">Listen to the host for the question</p>
      {/if}

      {#if r.buzzLock}<BuzzLockCountdown lock={r.buzzLock} label="Listen… buzzers open in" />{/if}
      {#if r.timer && r.stage !== "over"}<ClueTimerBar timer={r.timer} />{/if}

      {#if r.stage === "decide" && r.controlId === mySide}
        <section class="panel decide">
          <h3>{you} won the face-off! 🎉</h3>
          <p class="muted">Play the question and try to find every answer, or pass it to the other side.</p>
          <div class="choices">
            <button class="good" onclick={() => act("survey:decide", { play: true })}>▶ Play</button>
            <button onclick={() => act("survey:decide", { play: false })}>↪ Pass</button>
          </div>
        </section>
      {:else if buzzStage}
        <button class="buzzer" onclick={buzz} disabled={!canBuzz}>
          {r.buzzLock ? "WAIT" : "BUZZ"}
          <small>{#if r.buzzLock}Listen to the question first{:else if mine && isTeams}for {mine.name}<span class="kbd-hint"> · or press space</span>{:else}<span class="kbd-hint">or press space</span>{/if}</small>
        </button>
      {/if}

      {#if status}<p class="status" class:hot={answering || (r.stage === "decide" && r.controlId === mySide)}>{status}</p>{/if}
      {#if view.event}<p class="event {view.event.tone}">{view.event.text}</p>{/if}
      {#if r.stage === "play" || r.stage === "steal"}<StrikeMarks strikes={r.strikes} max={view.maxStrikes} />{/if}
      <AnswerBoard answers={r.answers} />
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
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--accent);
  }
  .pick {
    padding-top: 3rem;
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
    font-size: 1.3rem;
  }
  .team-tag {
    margin-left: 0.5rem;
    padding: 0.1rem 0.55rem;
    border-radius: 999px;
    font-size: 0.8rem;
    background: var(--team);
    color: #0d1024;
    vertical-align: middle;
  }
  .score strong {
    font-family: var(--display);
    font-size: 1.35rem;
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
  .q-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .q-head strong {
    font-family: var(--display);
    color: var(--mint);
    font-size: 1.2rem;
  }
  .bonus {
    padding: 0.1rem 0.5rem;
    border-radius: 999px;
    background: var(--special);
    color: var(--special-ink);
    font-weight: 700;
    font-size: 0.85rem;
  }
  .for {
    color: var(--accent);
  }
  .question {
    margin: 0;
    text-align: center;
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.5rem;
  }
  .question.muted {
    font-size: 1.1rem;
  }
  .status {
    margin: 0;
    text-align: center;
    font-size: 1.15rem;
  }
  .status.hot {
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.35rem;
    color: var(--accent);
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
  .decide {
    display: grid;
    gap: 0.6rem;
    text-align: center;
    border-color: var(--accent);
  }
  .decide h3,
  .decide p {
    margin: 0;
  }
  .choices {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
  }
  .choices button {
    padding: 1.1rem;
    font-size: 1.3rem;
    font-family: var(--display);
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
    font-size: 2.2rem;
    font-weight: 700;
    letter-spacing: 0.15em;
    box-shadow:
      0 8px 0 var(--accent-shadow),
      0 20px 40px color-mix(in srgb, var(--accent) 35%, transparent);
  }
  .buzzer small {
    font-size: 0.8rem;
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
</style>
