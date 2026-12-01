<script lang="ts">
  import { flip } from "svelte/animate";
  import { onMount } from "svelte";
  import BuzzLockCountdown from "../../components/BuzzLockCountdown.svelte";
  import ClueTimerBar from "../../components/ClueTimerBar.svelte";
  import MusicToggle from "../../components/MusicToggle.svelte";
  import FullscreenToggle from "../../components/FullscreenToggle.svelte";
  import ThemeScope from "../../components/ThemeScope.svelte";
  import AnswerBoard from "../../components/survey/AnswerBoard.svelte";
  import BonusBoard from "../../components/survey/BonusBoard.svelte";
  import StrikeMarks from "../../components/survey/StrikeMarks.svelte";
  import { createJoinLink } from "../../lib/joinLink.svelte";
  import { connectSurvey, multiplierLabel, points, type SurveyView } from "../../lib/survey";
  import { teamColor } from "../../lib/teams";

  /** Top Answers big screen: the question, the answer board, strikes, pot and scores. View-only. */
  let { code }: { code: string } = $props();

  let view = $state<SurveyView | null>(null);
  let error = $state("");
  let connected = $state(false);
  const join = createJoinLink(() => code, "/survey/play");

  onMount(() => {
    const conn = connectSurvey({
      onConnect: async (call) => {
        connected = true;
        const res = await call("survey:screen:join", { code });
        error = res.ok ? "" : res.error;
      },
      onState: (v) => (view = v),
      onDisconnect: () => (connected = false),
    });
    return () => conn.close();
  });

  const r = $derived(view?.round ?? null);
  const isTeams = $derived(view?.mode === "teams");
  const nameOf = (id: string | null | undefined) => view?.contestants.find((c) => c.id === id)?.name ?? "?";
  const playerName = (id: string) => view?.players.find((p) => p.id === id)?.name ?? "?";
  const standings = $derived([...(view?.contestants ?? [])].sort((a, b) => b.score - a.score));

  /** Who's on and what they're doing, under the board. */
  const whoLine = $derived.by(() => {
    if (!r) return null;
    const by = isTeams && r.answeringBy ? ` (${r.answeringBy})` : "";
    if (r.stage === "faceoff") {
      if (r.buzzLock) return { who: "", doing: "Get ready to buzz…" };
      if (r.answeringId) return { who: nameOf(r.answeringId) + by, doing: "Face-off answer" };
      return { who: "", doing: r.attempts.length ? "Who else knows it? Buzz in!" : "Face-off! First to buzz answers" };
    }
    if (r.stage === "decide") return { who: nameOf(r.controlId), doing: "Play or pass?" };
    if (r.stage === "play") return { who: nameOf(r.controlId), doing: "is playing" };
    if (r.stage === "steal") return r.stealId ? { who: nameOf(r.stealId) + by, doing: "to steal!" } : { who: "", doing: "Buzz in to steal!" };
    return { who: r.winnerId ? nameOf(r.winnerId) : "", doing: r.winnerId ? `wins ${points(r.banked)}!` : "Nobody scored" };
  });

  // Banner for each new event; a big ✕ (and a shake) for each strike. Only for
  // things that happen while this screen is open.
  let seenEvent: number | null = null;
  let seenStrike: number | null = null;
  let banner = $state<{ text: string; tone: string; key: number } | null>(null);
  let bigX = $state<{ count: number; key: number } | null>(null);
  let shake = $state(false);
  let timers: ReturnType<typeof setTimeout>[] = [];
  $effect(() => {
    if (!view) return;
    const e = view.event;
    const s = view.strike;
    if (seenEvent === null) {
      seenEvent = e?.seq ?? 0;
      seenStrike = s?.seq ?? 0;
      return;
    }
    if (e && e.seq > seenEvent) {
      seenEvent = e.seq;
      banner = { text: e.text, tone: e.tone, key: e.seq };
    }
    if (s && s.seq > (seenStrike ?? 0)) {
      seenStrike = s.seq;
      bigX = { count: s.count, key: s.seq };
      shake = true;
      timers.push(setTimeout(() => (shake = false), 650));
      timers.push(setTimeout(() => (bigX = null), 1400));
    }
  });
  onMount(() => () => timers.forEach(clearTimeout));
</script>

<ThemeScope theme={view?.options.theme} />

{#if error}
  <main class="screen center-msg"><p class="error">{error}</p></main>
{:else if !view}
  <main class="screen center-msg"><p class="muted">Connecting to game {code}…</p></main>
{:else}
  <main class="screen">
    {#if !connected}<p class="reconnect error">Reconnecting…</p>{/if}

    {#if view.phase === "lobby"}
      <section class="welcome">
        <p class="kicker">Top Answers</p>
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
    {:else if view.phase === "bonus" && view.bonus}
      {@const b = view.bonus}
      <header>
        <h1>⚡ Bonus round <span class="muted for">for {nameOf(b.contestantId)}</span></h1>
        <span class="join-small"><span>Reach <strong>{view.bonusTarget}</strong> to double it!</span></span>
      </header>
      <div class="under">
        {#if b.stage === "setup"}
          <p class="who"><strong>{b.playerNames[0]}</strong>{b.playerNames[0] !== b.playerNames[1] ? ` and ${b.playerNames[1]}` : ""}: 5 quick questions, twice.</p>
        {:else if b.stage === "turn"}
          <p class="who"><strong>{b.playerNames[b.turn]}</strong> · question {b.current + 1} of {b.questions.length}</p>
          <p class="question">{b.questions[b.current].question}</p>
          {#if b.timer}<div class="timer"><ClueTimerBar timer={b.timer} /></div>{/if}
        {:else if b.stage === "between"}
          <p class="who"><strong>{b.playerNames[1]}</strong>, you're up next. Don't repeat the first answers!</p>
        {:else if b.stage === "done"}
          <p class="who"><strong>{b.won ? `🏆 ${nameOf(b.contestantId)} did it!` : "So close!"}</strong> +{points(b.banked)}</p>
        {/if}
      </div>
      <div class="board-wrap" class:shake>
        <BonusBoard bonus={b} target={view.bonusTarget} large />
        {#if bigX}
          {#key bigX.key}<div class="big-x" aria-hidden="true"><span>✕</span></div>{/key}
        {/if}
      </div>
      {#if banner}
        <div class="under">{#key banner.key}<p class="banner {banner.tone}">{banner.text}</p>{/key}</div>
      {/if}
    {:else if view.phase === "done"}
      <section class="final">
        <h1>Final standings</h1>
        <ol class="podium">
          {#each standings as p, i (p.id)}
            <li animate:flip={{ duration: 400 }} class:winner={i === 0 && p.score > 0} style:--team={teamColor(p.teamIndex)} class:team={isTeams}>
              <span class="rank">{i === 0 && p.score > 0 ? "👑" : i + 1}</span>
              <span class="pname">
                {p.name}
                {#if isTeams}<small class="members">{p.memberIds.map(playerName).join(", ")}</small>{/if}
              </span>
              <span class="ptotal">{points(p.score)}</span>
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

      {#if r}
        <div class="q-row">
          <span class="q-no">Question {r.index + 1} of {view.questionCount}</span>
          {#if r.multiplier > 1}<span class="bonus">{multiplierLabel(r.multiplier)}!</span>{/if}
          <span class="pot">Pot <strong>{points(r.pot)}</strong></span>
        </div>
        <p class="question">{r.question}</p>
        <div class="board-wrap" class:shake>
          <AnswerBoard answers={r.answers} large />
          {#if bigX}
            {#key bigX.key}
              <div class="big-x" aria-hidden="true">
                {#each Array.from({ length: bigX.count }, (_, i) => i) as i (i)}<span>✕</span>{/each}
              </div>
            {/key}
          {/if}
        </div>
        <div class="under">
          {#if r.buzzLock}
            <BuzzLockCountdown lock={r.buzzLock} label="Buzzers open in" large />
          {:else if whoLine}
            <p class="who">{#if whoLine.who}<strong>{whoLine.who}</strong>{" "}{/if}<span>{whoLine.doing}</span></p>
          {/if}
          {#if r.stage === "play" || r.stage === "steal"}<StrikeMarks strikes={r.strikes} max={view.maxStrikes} large />{/if}
          {#if r.timer && r.stage !== "over"}<div class="timer"><ClueTimerBar timer={r.timer} /></div>{/if}
          {#if banner}
            {#key banner.key}<p class="banner {banner.tone}">{banner.text}</p>{/key}
          {/if}
        </div>
      {:else}
        <p class="between">Get ready for question {view.nextIndex + 1} of {view.questionCount}…</p>
      {/if}

      <ul class="scores">
        {#each view.contestants as c (c.id)}
          {@const online = c.memberIds.some((id) => view!.players.find((p) => p.id === id)?.connected)}
          <li class:turn={!!r && r.stage !== "over" && (r.answeringId === c.id || r.controlId === c.id)} class:offline={!online} class:team={isTeams} style:--team={teamColor(c.teamIndex)}>
            <span class="pname">
              {c.name}
              {#if isTeams}<small class="members">{c.memberIds.map(playerName).join(", ")}</small>{/if}
            </span>
            <span class="ptotal">{points(c.score)}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </main>
  <MusicToggle theme={view.options.theme} />
  <FullscreenToggle />
{/if}

<style>
  .screen {
    min-height: 100vh;
    padding: clamp(0.75rem, 1.6vw, 1.6rem);
    display: grid;
    gap: clamp(0.5rem, 1.4vh, 1rem);
    align-content: start;
  }
  .center-msg {
    place-content: center;
    text-align: center;
    font-size: 1.6rem;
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
    margin: 0;
    font-size: clamp(1.5rem, 2.8vw, 2.6rem);
  }
  .for {
    font-size: 0.7em;
  }
  .join-small {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-size: clamp(1.1rem, 1.6vw, 1.5rem);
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
  .q-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    font-size: clamp(1.1rem, 1.8vw, 1.7rem);
  }
  .q-no {
    color: var(--muted);
  }
  .bonus {
    padding: 0.2rem 0.9rem;
    border-radius: 999px;
    background: var(--special);
    color: var(--special-ink);
    font-family: var(--display);
    font-weight: 700;
  }
  .pot {
    font-family: var(--display);
  }
  .pot strong {
    display: inline-block;
    min-width: 3ch;
    padding: 0.1rem 0.7rem;
    border-radius: 12px;
    background: var(--surface);
    border: 3px solid var(--border);
    color: var(--mint);
    font-size: 1.6em;
    text-align: center;
  }
  .question {
    margin: 0;
    text-align: center;
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.6rem, 3.4vw, 3.4rem);
    line-height: 1.15;
  }
  .board-wrap {
    position: relative;
    width: min(1400px, 100%);
    justify-self: center;
  }
  .big-x {
    position: absolute;
    inset: 0;
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 2vw;
    pointer-events: none;
    animation: x-in 1400ms ease forwards;
  }
  .big-x span {
    font-size: clamp(6rem, 26vh, 20rem);
    font-weight: 900;
    line-height: 1;
    color: var(--danger);
    text-shadow:
      0 0 30px rgba(0, 0, 0, 0.7),
      0 0 4px #fff;
  }
  @keyframes x-in {
    0% {
      transform: scale(2.2);
      opacity: 0;
    }
    15% {
      transform: scale(1);
      opacity: 1;
    }
    80% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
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
    .shake,
    .big-x {
      animation: none;
    }
  }
  .under {
    display: grid;
    gap: 0.5rem;
    justify-items: center;
  }
  .who {
    margin: 0;
    font-family: var(--display);
    font-size: clamp(1.4rem, 2.6vw, 2.5rem);
    text-align: center;
  }
  .who strong {
    color: var(--accent);
  }
  .timer {
    width: min(700px, 90%);
  }
  .banner {
    margin: 0;
    padding: 0.4rem 1.3rem;
    border-radius: 999px;
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.2rem, 2vw, 2rem);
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
  .between {
    margin: 4rem 0;
    font-family: var(--display);
    font-size: clamp(1.6rem, 3vw, 3rem);
    text-align: center;
  }
  .scores {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.6rem;
    font-size: clamp(1.1rem, 1.8vw, 1.8rem);
  }
  .scores li {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.45rem 1.1rem;
    border-radius: 14px;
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
  .scores li.turn {
    border-color: var(--accent);
  }
  .scores li.offline {
    opacity: 0.55;
  }
  .members {
    display: block;
    font-size: 0.6em;
    font-weight: 400;
    color: var(--muted);
  }
  .ptotal {
    color: var(--mint);
    font-family: var(--display);
    font-weight: 700;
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
    font-size: clamp(1rem, 1.6vw, 1.5rem);
  }
  .welcome h1,
  .final h1 {
    margin: 0;
    font-size: clamp(2.4rem, 5.4vw, 5rem);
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
    font-size: clamp(1.1rem, 2vw, 1.8rem);
  }
  .url {
    color: var(--mint);
    font-weight: 600;
    word-break: break-all;
    max-width: 32ch;
  }
  .big-code {
    font-size: clamp(3rem, 7vw, 6rem) !important;
  }
  .names {
    font-family: var(--display);
    font-weight: 700;
    font-size: clamp(1.4rem, 2.6vw, 2.4rem) !important;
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
    font-size: clamp(1.1rem, 1.6vw, 1.5rem);
  }
  .lobby-team strong {
    color: var(--team);
    font-family: var(--display);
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
    font-size: clamp(1.3rem, 2.4vw, 2.2rem);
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
</style>
