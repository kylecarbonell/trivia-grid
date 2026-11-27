<script lang="ts">
  import { teamColor } from "../lib/teams";
  import { THEMES } from "../lib/themes";
  import type { GameView, Mode } from "../lib/types";

  type Props = {
    view: GameView;
    /** Sends a host event; resolves to an error message or null. */
    act: (event: string, payload?: object) => Promise<string | null>;
  };
  let { view, act }: Props = $props();

  const MAX_TEAMS = 8;
  let error = $state("");
  const players = $derived(new Map(view.players.map((p) => [p.id, p])));
  const teams = $derived(view.mode === "teams" ? view.contestants : []);
  // Players can move between teams any time the board is showing.
  const canMove = $derived(view.phase === "board");
  const unassigned = $derived(view.players.filter((p) => !p.teamId || !teams.some((t) => t.id === p.teamId)));
  // Must match TIMER_CHOICES on the server (which also allows 0 = no timer).
  const TIMER_CHOICES = [5, 10, 15, 20, 30, 45, 60];
  // Must match BUZZ_DELAY_CHOICES on the server.
  const BUZZ_DELAY_CHOICES = [0, 2, 3, 4, 5];
  const timerOn = $derived(view.options.timerSeconds > 0);
  // Length to go back to when the timer is switched on again.
  let lastLength = $state(10);
  $effect(() => {
    if (view.options.timerSeconds > 0) lastLength = view.options.timerSeconds;
  });

  async function run(event: string, payload?: object) {
    error = (await act(event, payload)) ?? "";
  }

  function setMode(mode: Mode) {
    if (mode !== view.mode) run("host:set-mode", { mode });
  }

  function rename(teamId: string, input: HTMLInputElement, current: string) {
    const name = input.value.trim();
    if (!name) input.value = current;
    else if (name !== current) run("host:team-rename", { teamId, name });
  }
</script>

<section class="settings">
  <div class="head">
    <h3>Game mode</h3>
    {#if view.started}<span class="muted small">Locked after the first clue</span>{/if}
  </div>
  <div class="segmented" role="radiogroup" aria-label="Game mode">
    <button
      role="radio"
      aria-checked={view.mode === "single"}
      class:on={view.mode === "single"}
      disabled={view.started}
      onclick={() => setMode("single")}
    >
      Single
    </button>
    <button
      role="radio"
      aria-checked={view.mode === "teams"}
      class:on={view.mode === "teams"}
      disabled={view.started}
      onclick={() => setMode("teams")}
    >
      Teams
    </button>
  </div>
  <p class="muted small">
    {view.mode === "single"
      ? "Everyone buzzes and scores for themselves."
      : "Teammates share one buzzer and one score: if anyone on a team buzzes, the whole team is in line to answer."}
  </p>

  {#if view.mode === "teams"}
    <ul class="teams">
      {#each teams as t (t.id)}
        <li style:--team={teamColor(t.teamIndex)}>
          <div class="team-row">
            <span class="swatch"></span>
            <input
              value={t.name}
              maxlength="30"
              aria-label="Team name"
              onchange={(e) => rename(t.id, e.currentTarget, t.name)}
              onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
            <button
              class="icon"
              onclick={() => confirm(`Remove ${t.name}? Its players move to another team.`) && run("host:team-remove", { teamId: t.id })}
              disabled={view.started || teams.length <= 2}
              aria-label={`Remove ${t.name}`}
              title={teams.length <= 2 ? "Team mode needs at least 2 teams" : ""}
            >
              ✕
            </button>
          </div>
          <div class="members">
            {#each t.memberIds as id (id)}
              {@const p = players.get(id)}
              {#if p}
                <label class="member" class:offline={!p.connected}>
                  <span>{p.name}</span>
                  <select
                    value={t.id}
                    disabled={!canMove}
                    aria-label={`Move ${p.name} to another team`}
                    onchange={(e) => run("host:team-assign", { playerId: id, teamId: e.currentTarget.value })}
                  >
                    {#each teams as option (option.id)}
                      <option value={option.id}>{option.name}</option>
                    {/each}
                  </select>
                </label>
              {/if}
            {:else}
              <span class="muted small">Nobody yet. Players pick a team after entering their name.</span>
            {/each}
          </div>
        </li>
      {/each}
    </ul>
    <button class="ghost" onclick={() => run("host:team-add")} disabled={view.started || teams.length >= MAX_TEAMS}>
      + Add team
    </button>
  {/if}

  {#if view.mode === "teams" && unassigned.length}
    <div class="unassigned">
      <span class="muted small">Still picking a team:</span>
      {#each unassigned as p (p.id)}
        <label class="member">
          <span>{p.name}</span>
          <select
            value=""
            disabled={!canMove}
            aria-label={`Put ${p.name} on a team`}
            onchange={(e) => run("host:team-assign", { playerId: p.id, teamId: e.currentTarget.value })}
          >
            <option value="" disabled>Assign…</option>
            {#each teams as option (option.id)}
              <option value={option.id}>{option.name}</option>
            {/each}
          </select>
        </label>
      {/each}
    </div>
  {/if}

  <div class="head options-head">
    <h3>Options</h3>
    <span class="muted small">Change any time</span>
  </div>
  <label class="toggle">
    <input
      type="checkbox"
      role="switch"
      checked={view.options.hideQuestions}
      onchange={(e) => run("host:set-options", { hideQuestions: e.currentTarget.checked })}
    />
    <span>
      <strong>Hide questions</strong>
      <small class="muted">Players only get the buzzer. You read each clue aloud; they see it once the answer is revealed.</small>
    </span>
  </label>
  <label class="timer-len">
    <span>Theme</span>
    <select
      value={view.options.theme}
      onchange={(e) => run("host:set-options", { theme: e.currentTarget.value })}
    >
      {#each THEMES as t (t.id)}<option value={t.id}>{t.icon} {t.name}</option>{/each}
    </select>
  </label>
  <label class="toggle">
    <input
      type="checkbox"
      role="switch"
      checked={timerOn}
      onchange={(e) => run("host:set-options", { timerSeconds: e.currentTarget.checked ? lastLength : 0 })}
    />
    <span>
      <strong>Clue timer</strong>
      <small class="muted">
        {timerOn
          ? "Adds a Start timer button to each clue; buzzers close when it runs out."
          : "No timer: the Start timer button is hidden and buzzers stay open until you move on."}
      </small>
    </span>
  </label>
  {#if timerOn}
    <label class="timer-len">
      <span>Timer length</span>
      <select
        value={view.options.timerSeconds}
        onchange={(e) => run("host:set-options", { timerSeconds: Number(e.currentTarget.value) })}
      >
        {#each TIMER_CHOICES as s (s)}<option value={s}>{s} seconds</option>{/each}
      </select>
    </label>
  {/if}
  <label class="timer-len" title="Buzzers stay locked this long after you open a clue, so you can read it first">
    <span>Buzzer delay</span>
    <select
      value={view.options.buzzDelaySeconds}
      onchange={(e) => run("host:set-options", { buzzDelaySeconds: Number(e.currentTarget.value) })}
    >
      {#each BUZZ_DELAY_CHOICES as s (s)}<option value={s}>{s === 0 ? "Off (open right away)" : `${s} seconds`}</option>{/each}
    </select>
  </label>

  {#if error}<p class="error small">{error}</p>{/if}
</section>

<style>
  .settings {
    display: grid;
    gap: 0.6rem;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.5rem;
  }
  .settings p {
    margin: 0;
  }
  .small {
    font-size: 0.8rem;
  }
  .segmented {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 4px;
    border-radius: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
  }
  .segmented button {
    padding: 0.45rem;
    background: transparent;
    color: var(--muted);
  }
  .segmented button.on {
    background: var(--surface-2);
    color: var(--text);
  }
  .segmented button:disabled:not(.on) {
    opacity: 0.35;
  }
  .segmented button.on:disabled {
    opacity: 1;
  }
  .teams {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }
  .teams li {
    display: grid;
    gap: 0.4rem;
    padding: 0.5rem;
    border-radius: 10px;
    background: var(--surface-2);
    border-left: 4px solid var(--team);
  }
  .team-row {
    display: flex;
    gap: 0.4rem;
    align-items: center;
  }
  .team-row input {
    padding: 0.35rem 0.5rem;
    font-weight: 600;
  }
  .swatch {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    background: var(--team);
    flex: none;
  }
  .icon {
    padding: 0.25rem 0.45rem;
    background: transparent;
    color: var(--danger);
    font-size: 0.8rem;
  }
  .members {
    display: grid;
    gap: 0.3rem;
  }
  .member {
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    color: var(--text);
    font-size: 0.85rem;
  }
  .member.offline span {
    opacity: 0.5;
  }
  .member select {
    width: auto;
    max-width: 55%;
    padding: 0.2rem 0.35rem;
    font-size: 0.8rem;
  }
  .unassigned {
    display: grid;
    gap: 0.3rem;
    padding: 0.5rem;
    border-radius: 10px;
    border: 1px dashed var(--border);
  }
  .options-head {
    margin-top: 0.4rem;
    padding-top: 0.75rem;
    border-top: 1px solid var(--border);
  }
  .toggle {
    display: flex;
    flex-direction: row;
    align-items: start;
    gap: 0.6rem;
    color: var(--text);
    cursor: pointer;
  }
  .toggle input {
    width: auto;
    margin-top: 0.2rem;
    accent-color: var(--mint);
    transform: scale(1.2);
  }
  .toggle span {
    display: grid;
    gap: 0.15rem;
  }
  .toggle small {
    font-size: 0.78rem;
  }
  .timer-len {
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    color: var(--text);
  }
  .timer-len select {
    width: auto;
    padding: 0.3rem 0.5rem;
  }
</style>
