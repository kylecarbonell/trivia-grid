<script lang="ts">
  import { teamColor } from "../../lib/teams";
  import type { SpinView } from "../../lib/spin";

  /**
   * Spin & Solve host: single or team play, and the teams. Same rules as the
   * Trivia Grid panel: mode and the list of teams lock once the game starts;
   * players can be moved between turns.
   */
  type Props = {
    view: SpinView;
    /** Sends a host event; resolves to an error message or null. */
    act: (event: string, payload?: object) => Promise<string | null>;
  };
  let { view, act }: Props = $props();

  const MAX_TEAMS = 8;
  let error = $state("");
  const started = $derived(view.phase !== "lobby");
  const teams = $derived(view.mode === "teams" ? view.contestants : []);
  const players = $derived(new Map(view.players.map((p) => [p.id, p])));
  const unassigned = $derived(view.players.filter((p) => !p.teamId || !teams.some((t) => t.id === p.teamId)));

  async function run(event: string, payload?: object) {
    error = (await act(event, payload)) ?? "";
  }

  function rename(teamId: string, input: HTMLInputElement, current: string) {
    const name = input.value.trim();
    if (!name) input.value = current;
    else if (name !== current) run("spin:team-rename", { teamId, name });
  }
</script>

<section class="editor">
  <div class="head">
    <h3>Game mode</h3>
    {#if started}<span class="muted small">Locked once the game starts</span>{/if}
  </div>
  <div class="segmented" role="radiogroup" aria-label="Game mode">
    <button role="radio" aria-checked={view.mode === "single"} class:on={view.mode === "single"} disabled={started} onclick={() => view.mode !== "single" && run("spin:mode", { mode: "single" })}>Single</button>
    <button role="radio" aria-checked={view.mode === "teams"} class:on={view.mode === "teams"} disabled={started} onclick={() => view.mode !== "teams" && run("spin:mode", { mode: "teams" })}>Teams</button>
  </div>
  <p class="muted small">
    {view.mode === "single"
      ? "Everyone takes their own turns and keeps their own money."
      : "Teams take turns. Any teammate can spin, buy a vowel or solve for the team, and the money is shared."}
  </p>

  {#if view.mode === "teams"}
    <ul class="teams">
      {#each teams as t (t.id)}
        <li style:--team={teamColor(t.teamIndex)}>
          <div class="team-row">
            <span class="swatch"></span>
            <input value={t.name} maxlength="30" aria-label="Team name" onchange={(e) => rename(t.id, e.currentTarget, t.name)} onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
            <button class="icon" onclick={() => confirm(`Remove ${t.name}? Its players move to another team.`) && run("spin:team-remove", { teamId: t.id })} disabled={started || teams.length <= 2} aria-label={`Remove ${t.name}`}>✕</button>
          </div>
          <div class="members">
            {#each t.memberIds as id (id)}
              {@const p = players.get(id)}
              {#if p}
                <label class="member" class:offline={!p.connected}>
                  <span>{p.name}</span>
                  <select value={t.id} aria-label={`Move ${p.name} to another team`} onchange={(e) => run("spin:team-assign", { playerId: id, teamId: e.currentTarget.value })}>
                    {#each teams as option (option.id)}<option value={option.id}>{option.name}</option>{/each}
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
    <button class="ghost" onclick={() => run("spin:team-add")} disabled={started || teams.length >= MAX_TEAMS}>+ Add team</button>
    {#if unassigned.length}
      <div class="unassigned">
        <span class="muted small">Still picking a team:</span>
        {#each unassigned as p (p.id)}
          <label class="member">
            <span>{p.name}</span>
            <select value="" aria-label={`Put ${p.name} on a team`} onchange={(e) => run("spin:team-assign", { playerId: p.id, teamId: e.currentTarget.value })}>
              <option value="" disabled>Assign…</option>
              {#each teams as option (option.id)}<option value={option.id}>{option.name}</option>{/each}
            </select>
          </label>
        {/each}
      </div>
    {/if}
  {/if}
  {#if error}<p class="error small">{error}</p>{/if}
</section>

<style>
  .editor {
    display: grid;
    gap: 0.6rem;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.5rem;
  }
  .editor p {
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
  .members,
  .unassigned {
    display: grid;
    gap: 0.3rem;
  }
  .unassigned {
    padding: 0.5rem;
    border-radius: 10px;
    border: 1px dashed var(--border);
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
</style>
