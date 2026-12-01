<script lang="ts">
  import { onMount } from "svelte";
  import { keepAwake } from "../../lib/wakeLock";
  import BuzzLockCountdown from "../../components/BuzzLockCountdown.svelte";
  import ClueTimerBar from "../../components/ClueTimerBar.svelte";
  import MusicToggle from "../../components/MusicToggle.svelte";
  import ThemeScope from "../../components/ThemeScope.svelte";
  import AnswerBoard from "../../components/survey/AnswerBoard.svelte";
  import BonusBoard from "../../components/survey/BonusBoard.svelte";
  import StrikeMarks from "../../components/survey/StrikeMarks.svelte";
  import SurveySettings from "../../components/survey/SurveySettings.svelte";
  import GameLinks from "../../components/GameLinks.svelte";
  import { createJoinLink } from "../../lib/joinLink.svelte";
  import { navigate } from "../../lib/router.svelte";
  import { connectSurvey, multiplierLabel, points, type SurveyView } from "../../lib/survey";
  import { teamColor } from "../../lib/teams";

  /** Top Answers host: sees every answer and taps what people say. */
  let { code }: { code: string } = $props();

  let view = $state<SurveyView | null>(null);
  let fatal = $state("");
  let error = $state("");
  let connected = $state(false);
  let conn: ReturnType<typeof connectSurvey> | undefined;
  const join = createJoinLink(() => code, "/survey/play");

  // Hide the QR code and link (e.g. once everyone's in); shared with the other games.
  const QR_HIDDEN_KEY = "trivia-grid:qrHidden";
  let qrHidden = $state(false);
  function setQrHidden(hidden: boolean) {
    qrHidden = hidden;
    try {
      localStorage.setItem(QR_HIDDEN_KEY, hidden ? "1" : "0");
    } catch {
      /* private mode */
    }
  }

  onMount(() => {
    try {
      qrHidden = localStorage.getItem(QR_HIDDEN_KEY) === "1";
    } catch {
      /* private mode */
    }
    const hostKey = localStorage.getItem(`survey-host:${code}`);
    if (!hostKey) {
      fatal = "This browser isn't the host for that game. Start a new game from the home page.";
      return;
    }
    conn = connectSurvey({
      onConnect: async (call) => {
        connected = true;
        const res = await call("survey:host:join", { code, hostKey });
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
  async function actResult(event: string, payload: object = {}): Promise<string | null> {
    if (!conn) return "Not connected";
    const res = await conn.call(event, payload);
    return res.ok ? null : res.error;
  }

  const r = $derived(view?.round ?? null);
  const isTeams = $derived(view?.mode === "teams");
  const nameOf = (id: string | null | undefined) => view?.contestants.find((c) => c.id === id)?.name ?? "?";
  const playerName = (id: string) => view?.players.find((p) => p.id === id)?.name ?? "?";
  const unteamed = $derived(isTeams && view ? view.players.filter((p) => !p.teamId).length : 0);
  const lastQuestion = $derived(!!view && view.nextIndex >= view.questionCount);
  const timerOn = $derived((view?.options.timerSeconds ?? 0) > 0);
  /** Someone is answering, so the host can tap an answer or strike. */
  const canJudge = $derived(!!r && ((r.stage === "faceoff" && !!r.answeringId) || r.stage === "play" || (r.stage === "steal" && !!r.stealId)));
  const by = $derived(isTeams && r?.answeringBy ? ` (${r.answeringBy})` : "");

  const stageText = $derived.by(() => {
    if (!r) return "";
    const who = nameOf(r.answeringId);
    if (r.stage === "faceoff") {
      if (r.buzzLock) return "Read the question out loud. Buzzers open soon.";
      if (!r.answeringId) return r.attempts.length ? "Waiting for someone else to buzz in…" : "Face-off: waiting for the first buzz…";
      return `Face-off: ${who}${by} answers. Tap what they say, or ✕ if it's not on the board.`;
    }
    if (r.stage === "decide") return `${nameOf(r.controlId)} won the face-off: play or pass?`;
    if (r.stage === "play") return `${nameOf(r.controlId)} is playing: tap each answer they give, or ✕ for a strike.`;
    if (r.stage === "steal") {
      if (!r.stealId) return "Three strikes! Waiting for someone else to buzz in and steal…";
      return `${nameOf(r.stealId)}${by} gets one answer to steal. Tap it if it's up there, otherwise ✕.`;
    }
    return r.winnerId ? `${nameOf(r.winnerId)} banked ${points(r.banked)}` : "Nobody scored this one";
  });

  function startGame() {
    if (unteamed && !confirm(`${unteamed} ${unteamed === 1 ? "player hasn't" : "players haven't"} picked a team yet and can't buzz until they do. Start anyway?`)) return;
    act("survey:start");
  }

  // Keyboard: X (or Backspace) for a strike while someone is answering.
  onMount(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if ((e.key === "x" || e.key === "X") && canJudge) act("survey:strike");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const standings = $derived([...(view?.contestants ?? [])].sort((a, b) => b.score - a.score));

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
        <span class="badge">Top Answers · Host</span>
        <h1>{view.setTitle}</h1>
      </div>
      <div class="join panel">
        {#if !qrHidden}
          {#if join.qrSvg}<span class="qr">{@html join.qrSvg}</span>{/if}
          <span class="muted">Join at</span>
          <a href={join.url} target="_blank" rel="noreferrer">{join.url}</a>
        {/if}
        <span>Code <span class="code">{code}</span></span>
        <button class="ghost small-btn" onclick={() => setQrHidden(!qrHidden)}>{qrHidden ? "Show QR" : "Hide QR"}</button>
        <a class="screen-btn" href={`/survey/screen/${code}`} target="_blank" rel="noreferrer">📺 Open big screen</a>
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
              <p class="muted">{view.questionCount} questions in this set. Put the big screen on the TV so people can scan the QR code.</p>
            </div>
            <button class="start-btn" disabled={view.players.length === 0} onclick={startGame}>▶ Start game</button>
          </div>
        {:else if view.phase === "bonus" && view.bonus}
          {@const b = view.bonus}
          {@const bq = b.questions[b.current]}
          <div class="q-head">
            <span class="bonus">⚡ Bonus round</span>
            <span class="muted">Playing for <strong>{nameOf(b.contestantId)}</strong> · {view.bonusTarget} points doubles it</span>
          </div>
          {#if view.event}<p class="event {view.event.tone}">{view.event.text}</p>{/if}

          {#if b.stage === "setup"}
            <section class="panel bonus-setup">
              <p>Five quick questions, answered twice: once by each player (or the same player twice). The second answers can't repeat the first. {view.bonusTarget}+ points in total doubles them.</p>
              <label class="row-label">
                <span>Playing for</span>
                <select value={b.contestantId} onchange={(e) => act("survey:bonus-setup", { contestantId: e.currentTarget.value })}>
                  {#each view.contestants as c (c.id)}<option value={c.id}>{c.name} ({points(c.score)})</option>{/each}
                </select>
              </label>
              {#each [0, 1] as t (t)}
                <label class="row-label">
                  <span>{t === 0 ? "First" : "Second"} turn ({b.seconds[t]}s)</span>
                  <select
                    value={b.playerIds[t]}
                    onchange={(e) => {
                      const ids: [string, string] = [...b.playerIds];
                      ids[t] = e.currentTarget.value;
                      act("survey:bonus-setup", { playerIds: ids });
                    }}
                  >
                    {#each b.candidates as id (id)}<option value={id}>{playerName(id)}</option>{/each}
                  </select>
                </label>
              {/each}
              <p class="muted small">Send the second player out of the room (or have them cover their ears) during the first turn.</p>
              <button class="start-btn" onclick={() => act("survey:bonus-turn")}>▶ Start {b.playerNames[0]}'s turn</button>
            </section>
          {:else if b.stage === "turn"}
            <p class="stage"><strong>{b.playerNames[b.turn]}</strong>: question {b.current + 1} of {b.questions.length}</p>
            <p class="question">{bq.question}</p>
            {#if b.timer}<ClueTimerBar timer={b.timer} />{/if}
            <div class="bonus-answers">
              {#each bq.answers ?? [] as a, i (i)}
                {@const dup = b.turn === 1 && b.columns[0][b.current].matched && b.columns[0][b.current].text === a.text}
                <button class:dup onclick={() => act("survey:bonus-answer", { index: i })} title={dup ? "The first player said this: they'll be asked again" : ""}>
                  {a.text} <em>{a.points}</em>{#if dup} <small>(said already)</small>{/if}
                </button>
              {/each}
            </div>
            <div class="controls">
              <button class="bad" onclick={() => act("survey:bonus-answer", { index: null })}>✕ No match</button>
              <button onclick={() => act("survey:bonus-pass")}>Pass (come back)</button>
              <button class="ghost" onclick={() => confirm("End this turn? Unanswered questions score nothing.") && act("survey:bonus-end-turn")}>End turn</button>
            </div>
          {:else if b.stage === "between"}
            <section class="panel center">
              <p>First turn: <strong>{b.columns[0].reduce((s, c) => s + (c.points ?? 0), 0)}</strong> points. The big screen now covers those answers.</p>
              <p>Bring in <strong>{b.playerNames[1]}</strong>. Their answers can't repeat the first turn's.</p>
              <button class="start-btn" onclick={() => act("survey:bonus-turn")}>▶ Start {b.playerNames[1]}'s turn</button>
            </section>
          {:else if b.stage === "reveal"}
            {@const left = b.columns[b.turn].filter((c) => !c.revealed).length}
            <div class="controls">
              {#if left}
                <button class="primary" onclick={() => act("survey:bonus-reveal")}>Reveal next answer ({left} left)</button>
              {:else if b.turn === 0}
                <button class="primary" onclick={() => act("survey:bonus-next-player")}>{b.playerNames[1]}'s turn ▶</button>
              {/if}
            </div>
          {:else}
            <section class="panel center">
              <h2>{b.won ? `🏆 ${nameOf(b.contestantId)} did it!` : "So close!"}</h2>
              <p>{b.total} points{b.won ? ", doubled" : ""}: <strong>+{points(b.banked)}</strong></p>
              <button class="primary" onclick={() => act("survey:next")}>Show final standings</button>
            </section>
          {/if}
          <BonusBoard bonus={b} target={view.bonusTarget} />
        {:else if view.phase === "done"}
          <div class="panel center">
            <h2>That's the game!</h2>
            {#if view.hasBonus}
              <button class="start-btn" disabled={!!view.bonusBlocker} onclick={() => act("survey:bonus-start")}>⚡ Play the bonus round</button>
            {/if}
            <ol class="final">
              {#each standings as c, i (c.id)}
                <li><span>{i === 0 && c.score > 0 ? "👑" : i + 1}. {c.name}</span><strong>{points(c.score)}</strong></li>
              {/each}
            </ol>
          </div>
        {:else if r}
          <div class="q-head">
            <span class="muted">Question {r.index + 1} of {view.questionCount}</span>
            {#if r.multiplier > 1}<span class="bonus">{multiplierLabel(r.multiplier)}</span>{/if}
            <span class="pot">Pot <strong>{points(r.pot)}</strong></span>
          </div>
          <p class="question">{r.question}</p>
          {#if view.event}<p class="event {view.event.tone}">{view.event.text}</p>{/if}
          <p class="stage">{stageText}</p>

          {#if r.buzzLock}
            <div class="lock-row">
              <BuzzLockCountdown lock={r.buzzLock} label="Buzzers open in" />
              <button class="ghost" onclick={() => act("survey:open-buzzers")}>Open buzzers now</button>
            </div>
          {/if}
          {#if r.stage !== "over" && r.timer}<ClueTimerBar timer={r.timer} />{/if}

          <AnswerBoard answers={r.answers} onPick={(i) => act("survey:answer", { index: i })} pickable={canJudge || r.stage === "over"} />
          <p class="muted hint">
            {r.stage === "over" ? "Tap any answer nobody found to show it (no points)." : "Answers are faint until revealed; only you can see them. Press X for a strike."}
          </p>

          {#if r.stage === "decide"}
            <section class="panel decide">
              <h3>{nameOf(r.controlId)} chooses on their phone, or tap for them:</h3>
              <div class="judge">
                <button class="good" onclick={() => act("survey:decide", { play: true })}>▶ Play it</button>
                <button onclick={() => act("survey:decide", { play: false })}>↪ Pass it</button>
              </div>
            </section>
          {/if}

          {#if r.stage === "play" || r.stage === "steal"}
            <StrikeMarks strikes={r.strikes} max={view.maxStrikes} />
          {/if}

          <div class="controls">
            {#if r.stage === "over"}
              <button onclick={() => act("survey:reveal-rest")} disabled={r.answers.every((a) => a.revealed)}>Show the rest</button>
              {#if lastQuestion && view.hasBonus}
                <button class="start-btn" onclick={() => act("survey:bonus-start")}>⚡ Bonus round</button>
              {/if}
              <button class="primary" onclick={() => act("survey:next")}>{lastQuestion ? "Show final standings" : "Next question ▶"}</button>
            {:else}
              <button class="bad strike" disabled={!canJudge} onclick={() => act("survey:strike")}>✕ {r.stage === "faceoff" ? "Not on the board" : r.stage === "steal" ? "Steal fails" : "Strike"}</button>
              {#if timerOn && r.stage !== "decide"}
                {#if r.timer && !r.timer.expired}
                  <button class="ghost" onclick={() => act("survey:timer-stop")}>Stop timer</button>
                {:else}
                  <button onclick={() => act("survey:timer-start")}>⏱ Start timer</button>
                {/if}
              {/if}
              <button class="ghost" onclick={() => confirm("End this question? Nobody scores and the answers are shown.") && act("survey:end")}>End question</button>
            {/if}
          </div>

          {#if r.stage === "faceoff" || r.stage === "decide" || r.stage === "play"}
            <label class="override">
              <span class="muted">Give control to</span>
              <select value="" onchange={(e) => { const id = e.currentTarget.value; e.currentTarget.value = ""; if (id) act("survey:control", { contestantId: id }); }}>
                <option value="">Choose…</option>
                {#each view.contestants as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
              </select>
            </label>
          {/if}
        {:else}
          <div class="panel center">
            <p>Ready for question {view.nextIndex + 1} of {view.questionCount}.</p>
            <button class="primary" onclick={() => act("survey:next")}>{lastQuestion ? "Show final standings" : "Next question ▶"}</button>
          </div>
        {/if}
      </section>

      <aside>
        <div class="panel side">
          <h3>{isTeams ? "Teams" : "Players"}</h3>
          <ul class="players">
            {#each view.contestants as c (c.id)}
              {@const online = c.memberIds.some((id) => view!.players.find((p) => p.id === id)?.connected)}
              <li class:turn={r && r.stage !== "over" && (r.answeringId === c.id || r.controlId === c.id)} class:offline={!online} class:team={isTeams} style:--team={teamColor(c.teamIndex)}>
                <div class="row">
                  <span class="name">{c.name}{#if r?.controlId === c.id && r.stage !== "over"} <span class="tag">control</span>{/if}</span>
                  <span class="score">{points(c.score)}</span>
                  <span class="adjust">
                    <button class="ghost" onclick={() => act("survey:adjust", { contestantId: c.id, delta: -10 })} aria-label={`Subtract 10 from ${c.name}`}>−</button>
                    <button class="ghost" onclick={() => act("survey:adjust", { contestantId: c.id, delta: 10 })} aria-label={`Add 10 to ${c.name}`}>+</button>
                  </span>
                </div>
                {#if isTeams}<span class="muted small">{c.memberIds.map(playerName).join(", ") || "No players yet"}</span>{/if}
              </li>
            {:else}
              <li class="muted">No players yet</li>
            {/each}
          </ul>
        </div>
        <div class="panel side">
          <SurveySettings {view} act={actResult} />
        </div>
        <div class="panel side">
          <GameLinks {code} prefix="/survey" />
        </div>
      </aside>
    </div>
  </main>
  <MusicToggle theme={view.options.theme} />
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
    font-size: 0.8rem;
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
  .small-btn {
    padding: 0.3rem 0.6rem;
    font-size: 0.85rem;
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
    grid-template-columns: minmax(0, 1fr) 320px;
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
    font-size: 1.2rem;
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
  .final {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 0.35rem;
    width: min(420px, 100%);
  }
  .final li {
    display: flex;
    justify-content: space-between;
    font-size: 1.15rem;
  }
  .q-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  .bonus {
    padding: 0.15rem 0.6rem;
    border-radius: 999px;
    background: var(--special);
    color: var(--special-ink);
    font-weight: 700;
  }
  .pot {
    font-family: var(--display);
    font-size: 1.15rem;
  }
  .pot strong {
    color: var(--mint);
    font-size: 1.5rem;
  }
  .question {
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.65rem;
    text-align: center;
  }
  .event {
    text-align: center;
    font-weight: 700;
    font-size: 1.15rem;
  }
  .event.good {
    color: var(--mint);
  }
  .event.bad {
    color: var(--danger);
  }
  .stage {
    text-align: center;
    font-size: 1.1rem;
  }
  .lock-row {
    display: grid;
    gap: 0.5rem;
    justify-items: center;
  }
  .hint {
    text-align: center;
    font-size: 0.9rem;
  }
  .decide {
    display: grid;
    gap: 0.6rem;
    border-color: var(--accent);
  }
  .decide h3 {
    margin: 0;
    text-align: center;
  }
  .judge {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
  }
  .judge button {
    padding: 0.9rem;
    font-size: 1.15rem;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
  }
  .strike {
    padding-inline: 1.4rem;
    font-size: 1.1rem;
  }
  .override {
    display: flex;
    flex-direction: row;
    justify-content: center;
    align-items: center;
    gap: 0.5rem;
    color: var(--text);
  }
  .override select {
    width: auto;
  }
  aside {
    display: grid;
    gap: 0.75rem;
  }
  .side {
    display: grid;
    gap: 0.6rem;
  }
  .side h3 {
    margin: 0;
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
  .players li.turn {
    border-color: var(--accent);
  }
  .players li.offline {
    opacity: 0.55;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tag {
    padding: 0 0.4rem;
    border-radius: 6px;
    background: var(--accent);
    color: var(--accent-ink);
    font-size: 0.75rem;
    font-weight: 700;
  }
  .score {
    font-family: var(--display);
    font-weight: 700;
    color: var(--mint);
  }
  .adjust {
    display: flex;
    gap: 0.15rem;
  }
  .adjust button {
    padding: 0.1rem 0.45rem;
  }
  .warn-text {
    color: var(--accent);
  }
  .bonus-setup {
    display: grid;
    gap: 0.7rem;
    border-color: var(--accent);
  }
  .bonus-setup .start-btn {
    justify-self: center;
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
    min-width: 12rem;
  }
  .bonus-answers {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    gap: 0.5rem;
  }
  .bonus-answers button {
    padding: 0.8rem;
    font-size: 1.1rem;
    font-weight: 600;
  }
  .bonus-answers em {
    font-style: normal;
    color: var(--mint);
    margin-left: 0.3rem;
  }
  .bonus-answers button.dup {
    opacity: 0.6;
    border: 1px dashed var(--danger);
  }
  .small {
    margin: 0;
    font-size: 0.85rem;
  }
</style>
