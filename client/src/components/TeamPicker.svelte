<script lang="ts">
  import { teamColor } from "../lib/teams";
  /** What the picker needs; both Trivia Grid and Spin & Solve views have it. */
  type PickerView = {
    started: boolean;
    players: { id: string; name: string }[];
    contestants: { id: string; name: string; memberIds: string[]; teamIndex: number }[];
  };

  type Props = {
    view: PickerView;
    name: string;
    /** Sends a player event; resolves to an error message or null. */
    act: (event: string, payload?: object) => Promise<string | null>;
    /** Event names to join / start a team (Spin & Solve uses "spin:" ones). */
    events?: { join: string; create: string };
    /** One line under the heading explaining what teams share. */
    blurb?: string;
  };
  let {
    view,
    name,
    act,
    events = { join: "player:set-team", create: "player:create-team" },
    blurb = "Teammates share one buzzer and one score.",
  }: Props = $props();

  const MAX_TEAMS = 8;
  const players = $derived(new Map(view.players.map((p) => [p.id, p])));
  const canCreate = $derived(!view.started && view.contestants.length < MAX_TEAMS);

  let newTeam = $state("");
  let busy = $state(false);
  let error = $state("");

  async function run(event: string, payload: object) {
    busy = true;
    error = (await act(event, payload)) ?? "";
    busy = false;
  }

  function create(e: SubmitEvent) {
    e.preventDefault();
    if (newTeam.trim()) run(events.create, { name: newTeam.trim() });
  }
</script>

<section class="picker">
  <header>
    <p class="muted">Hi {name}!</p>
    <h2>Pick your team</h2>
    <p class="muted small">{blurb}</p>
  </header>

  {#if view.contestants.length}
    <ul class="teams">
      {#each view.contestants as t (t.id)}
        <li style:--team={teamColor(t.teamIndex)}>
          <div class="info">
            <span class="name"><span class="swatch"></span>{t.name}</span>
            <span class="members muted small">
              {#if t.memberIds.length}
                {t.memberIds.map((id) => players.get(id)?.name ?? "?").join(", ")}
              {:else}
                No one yet
              {/if}
            </span>
          </div>
          <button class="join" disabled={busy} onclick={() => run(events.join, { teamId: t.id })}>Join</button>
        </li>
      {/each}
    </ul>
  {/if}

  {#if canCreate}
    <form class="create" onsubmit={create}>
      <label>
        Or start a new team
        <div class="row">
          <input bind:value={newTeam} maxlength="30" placeholder="Team name" disabled={busy} />
          <button class="good" type="submit" disabled={busy || !newTeam.trim()}>Create &amp; join</button>
        </div>
      </label>
    </form>
  {:else if view.started}
    <p class="muted small center">The game has started, so pick one of the teams above.</p>
  {/if}

  {#if error}<p class="error center">{error}</p>{/if}
</section>

<style>
  .picker {
    display: grid;
    gap: 1rem;
    max-width: 480px;
    width: 100%;
    margin: 0 auto;
  }
  header {
    text-align: center;
  }
  header p,
  header h2 {
    margin: 0;
  }
  header h2 {
    font-size: 1.8rem;
    margin: 0.2rem 0;
  }
  .small {
    font-size: 0.85rem;
  }
  .center {
    text-align: center;
    margin: 0;
  }
  .teams {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }
  .teams li {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.75rem 0.9rem;
    border-radius: 12px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 5px solid var(--team);
  }
  .info {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 0.15rem;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.1rem;
  }
  .swatch {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    background: var(--team);
    flex: none;
  }
  .members {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .join {
    background: var(--team);
    color: #0d1024;
  }
  .create {
    padding: 0.9rem;
    border-radius: 12px;
    border: 1px dashed var(--border);
  }
  .row {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .row input {
    flex: 1;
    min-width: 150px;
  }
</style>
