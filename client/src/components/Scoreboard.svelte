<script lang="ts">
  import { flip } from "svelte/animate";
  import { teamColor } from "../lib/teams";
  import type { GameView } from "../lib/types";

  type Props = {
    view: GameView;
    /** The viewer's contestant id (their own id, or their team's), to highlight. */
    mine?: string | null;
    /** Host only: manual score correction for a player or team. */
    onAdjust?: (contestantId: string, delta: number) => void;
  };
  let { view, mine, onAdjust }: Props = $props();

  const players = $derived(new Map(view.players.map((p) => [p.id, p])));
  const ranked = $derived([...view.contestants].sort((a, b) => b.score - a.score));
  const answering = $derived(view.buzzOrder[0]);
  const isTeams = $derived(view.mode === "teams");
</script>

<ul class="scores">
  {#each ranked as c (c.id)}
    {@const online = c.memberIds.some((id) => players.get(id)?.connected)}
    <li
      animate:flip={{ duration: 300 }}
      class:me={c.id === mine}
      class:answering={c.id === answering}
      class:offline={!isTeams && !online}
      class:team={isTeams}
      style:--team={teamColor(c.teamIndex)}
    >
      <div class="row">
        <span class="name">
          {#if isTeams}
            <span class="swatch"></span>
          {:else}
            <span class="dot" title={online ? "Online" : "Offline"}></span>
          {/if}
          {c.name}
        </span>
        <span class="score" class:neg={c.score < 0}>{c.score}</span>
        {#if onAdjust}
          <span class="adjust">
            <button class="ghost" onclick={() => onAdjust(c.id, -100)} aria-label={`Subtract 100 from ${c.name}`}>−</button>
            <button class="ghost" onclick={() => onAdjust(c.id, 100)} aria-label={`Add 100 to ${c.name}`}>+</button>
          </span>
        {/if}
      </div>
      {#if isTeams}
        <div class="members">
          {#each c.memberIds as id (id)}
            {@const p = players.get(id)}
            {#if p}
              <span class="member" class:offline={!p.connected} class:you={id === view.you?.playerId}>{p.name}</span>
            {/if}
          {:else}
            <span class="muted">No players yet</span>
          {/each}
        </div>
      {/if}
    </li>
  {:else}
    <li class="empty muted">No players yet</li>
  {/each}
</ul>

<style>
  .scores {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }
  li {
    display: grid;
    gap: 0.3rem;
    padding: 0.55rem 0.75rem;
    border-radius: 10px;
    background: var(--surface-2);
    border: 1px solid transparent;
    transition: border-color 150ms ease;
  }
  li.team {
    border-left: 4px solid var(--team);
  }
  li.me {
    border-color: var(--mint);
  }
  li.team.me {
    border-color: var(--team);
    box-shadow: 0 0 0 1px var(--team);
  }
  li.answering {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent);
  }
  li.offline {
    opacity: 0.55;
  }
  li.empty {
    justify-content: center;
    background: transparent;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .name {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dot,
  .swatch {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--mint);
    flex: none;
  }
  .swatch {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--team);
  }
  .offline .dot {
    background: var(--muted);
  }
  .score {
    font-family: var(--display);
    font-weight: 700;
    color: var(--mint);
  }
  .score.neg {
    color: var(--danger);
  }
  .adjust {
    display: flex;
    gap: 0.25rem;
  }
  .adjust button {
    padding: 0.15rem 0.55rem;
  }
  .members {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    font-size: 0.8rem;
  }
  .member {
    padding: 0.1rem 0.45rem;
    border-radius: 999px;
    background: var(--bg);
  }
  .member.offline {
    opacity: 0.5;
  }
  .member.you {
    outline: 1px solid var(--team);
  }
</style>
