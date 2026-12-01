<script lang="ts">
  import { onMount } from "svelte";

  // The three pages of one running game, shown in the host's sidebar so the host
  // can grab the right link for the big screen, the players, or another host device.

  let { code, prefix = "" }: { code: string; prefix?: "" | "/spin" | "/survey" } = $props();

  let publicOrigin = $state<string | null>(null);
  const origin = $derived(publicOrigin ?? location.origin);
  let copied = $state("");

  const links = $derived([
    { label: "Host controls", tag: "Host only", kind: "host", path: `${prefix}/host/${code}`, note: "This page. Keep it to yourself." },
    { label: "Game screen", tag: "Big screen", kind: "screen", path: `${prefix}/screen/${code}`, note: "Open on the TV or projector." },
    { label: "Player page", tag: "Players", kind: "players", path: `${prefix}/play/${code}`, note: "Players join here on their phones." },
  ]);

  // A tunnel's address changes when it restarts, so keep checking.
  async function refresh() {
    try {
      const res = await fetch("/api/public-url");
      if (res.ok) publicOrigin = ((await res.json()) as { url: string | null }).url;
    } catch {
      /* keep the last known value */
    }
  }
  onMount(() => {
    refresh();
    const id = setInterval(refresh, 20_000);
    return () => clearInterval(id);
  });

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      copied = url;
      setTimeout(() => copied === url && (copied = ""), 1500);
    } catch {
      /* clipboard needs https or localhost; the link is still visible to copy by hand */
    }
  }
</script>

<details class="game-links">
  <summary><h3>Game links</h3></summary>
  <ul>
    {#each links as l (l.kind)}
      {@const url = origin + l.path}
      <li>
        <div class="head">
          <strong>{l.label}</strong>
          <span class="tag {l.kind}">{l.tag}</span>
        </div>
        <a class="url" href={l.path} target="_blank" rel="noreferrer">{url}</a>
        <div class="foot">
          <small class="muted">{l.note}</small>
          <button class="ghost copy" type="button" onclick={() => copy(url)}>{copied === url ? "Copied" : "Copy"}</button>
        </div>
      </li>
    {/each}
  </ul>
  <p class="muted small">Host controls only work in a browser that created the game.</p>
</details>

<style>
  summary {
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    list-style: none;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary::before {
    content: "▸";
    color: var(--muted);
    transition: transform 150ms ease;
  }
  details[open] summary::before {
    transform: rotate(90deg);
  }
  summary h3 {
    margin: 0;
  }
  ul {
    list-style: none;
    margin: 0.75rem 0 0;
    padding: 0;
    display: grid;
    gap: 0.45rem;
  }
  li {
    display: grid;
    gap: 0.2rem;
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--border);
    border-radius: 10px;
  }
  .head,
  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .url {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.78rem;
    overflow-wrap: anywhere;
    color: var(--mint);
  }
  .tag {
    font-size: 0.7rem;
    font-weight: 700;
    padding: 0.15rem 0.45rem;
    border-radius: 999px;
    border: 1px solid currentColor;
    white-space: nowrap;
  }
  .tag.host {
    color: #ff8a8a;
  }
  .tag.screen {
    color: #ffd166;
  }
  .tag.players {
    color: var(--mint);
  }
  .copy {
    padding: 0.3rem 0.65rem;
    font-size: 0.78rem;
  }
  .small {
    font-size: 0.78rem;
    margin: 0.5rem 0 0;
  }
</style>
