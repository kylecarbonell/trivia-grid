<script lang="ts">
  import { onMount } from "svelte";

  // Quick reference of every page in the app, so a host can see which link goes where
  // (the host's own controls vs. the big screen vs. players' phones).

  type Audience = "host" | "screen" | "players" | "anyone";
  type PageLink = { label: string; path: string; audience: Audience; note: string };

  const AUDIENCE_LABEL: Record<Audience, string> = {
    host: "Host only",
    screen: "Big screen",
    players: "Players",
    anyone: "Setup",
  };

  const GAMES: { name: string; icon: string; prefix: string }[] = [
    { name: "Trivia Grid", icon: "🔲", prefix: "" },
    { name: "Spin & Solve", icon: "🎡", prefix: "/spin" },
    { name: "Top Answers", icon: "📋", prefix: "/survey" },
  ];

  function gameLinks(prefix: string): PageLink[] {
    return [
      { label: "Host controls", path: `${prefix}/host/:code`, audience: "host", note: "Only works on the device that created the game." },
      { label: "Game screen", path: `${prefix}/screen/:code`, audience: "screen", note: "Put this on the TV or projector everyone watches." },
      { label: "Player page", path: `${prefix}/play/:code`, audience: "players", note: "What players open on their phones (the QR code links here)." },
    ];
  }

  const SETUP: PageLink[] = [
    { label: "Home", path: "/", audience: "anyone", note: "Start hosting or join a game." },
    { label: "Trivia boards", path: "/boards", audience: "anyone", note: "Create or edit Trivia Grid boards." },
    { label: "Puzzle sets", path: "/spin/sets", audience: "anyone", note: "Create or edit Spin & Solve puzzles." },
    { label: "Survey sets", path: "/survey/sets", audience: "anyone", note: "Create or edit Top Answers surveys." },
  ];

  // Prefer the public (tunnel / PUBLIC_URL) address so copied links work from other devices.
  let publicOrigin = $state<string | null>(null);
  const origin = $derived(publicOrigin ?? location.origin);

  let code = $state("");
  const cleanCode = $derived(code.trim().toUpperCase());
  const hasCode = $derived(/^[A-Z]{4}$/.test(cleanCode));

  let copied = $state("");

  onMount(async () => {
    try {
      const res = await fetch("/api/public-url");
      if (res.ok) publicOrigin = ((await res.json()) as { url: string | null }).url;
    } catch {
      /* fall back to this page's address */
    }
  });

  function fill(path: string) {
    return hasCode ? path.replace(":code", cleanCode) : path;
  }
  function needsCode(path: string) {
    return path.includes(":code") && !hasCode;
  }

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

{#snippet row(link: PageLink)}
  {@const path = fill(link.path)}
  {@const url = origin + path}
  <li>
    <span class="tag {link.audience}">{AUDIENCE_LABEL[link.audience]}</span>
    <div class="info">
      <strong>{link.label}</strong>
      {#if needsCode(link.path)}
        <code class="url">{url}</code>
      {:else}
        <a class="url" href={path}>{url}</a>
      {/if}
      <small class="muted">{link.note}</small>
    </div>
    <button class="ghost copy" type="button" disabled={needsCode(link.path)} onclick={() => copy(url)}>
      {copied === url ? "Copied" : "Copy"}
    </button>
  </li>
{/snippet}

<details class="panel links">
  <summary>
    <h2>Page links</h2>
    <span class="muted small">Every page in the app, and who it's for</span>
  </summary>

  <div class="body">
    <div class="base">
      <span class="muted small">Base link{publicOrigin ? " (public tunnel)" : ""}</span>
      <div class="base-row">
        <a class="url" href="/">{origin}</a>
        <button class="ghost copy" type="button" onclick={() => copy(origin)}>{copied === origin ? "Copied" : "Copy"}</button>
      </div>
    </div>

    <label class="code-field">
      Game code (fills in the game links)
      <input bind:value={code} maxlength="4" autocomplete="off" autocapitalize="characters" placeholder="ABCD" />
    </label>

    {#each GAMES as g (g.name)}
      <section>
        <h3>{g.icon} {g.name}</h3>
        <ul>
          {#each gameLinks(g.prefix) as link (link.path)}{@render row(link)}{/each}
        </ul>
      </section>
    {/each}

    <section>
      <h3>⚙️ Setup &amp; editors</h3>
      <ul>
        {#each SETUP as link (link.path)}{@render row(link)}{/each}
      </ul>
    </section>
  </div>
</details>

<style>
  .links {
    display: block;
  }
  summary {
    cursor: pointer;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.75rem;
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
  summary h2 {
    margin: 0;
  }
  .body {
    display: grid;
    gap: 1.1rem;
    margin-top: 1rem;
  }
  .base {
    display: grid;
    gap: 0.3rem;
  }
  .base-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .base-row .url {
    font-size: 1.05rem;
    font-weight: 600;
  }
  .code-field {
    max-width: 220px;
  }
  .code-field input {
    text-transform: uppercase;
  }
  h3 {
    margin: 0 0 0.4rem;
    font-size: 1rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }
  li {
    display: grid;
    grid-template-columns: 6.5rem 1fr auto;
    align-items: center;
    gap: 0.75rem;
    padding: 0.55rem 0.7rem;
    border: 1px solid var(--border);
    border-radius: 10px;
  }
  .info {
    display: grid;
    gap: 0.1rem;
    min-width: 0;
  }
  .url {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.85rem;
    overflow-wrap: anywhere;
    color: var(--mint);
  }
  code.url {
    color: var(--muted);
  }
  .tag {
    justify-self: start;
    font-size: 0.72rem;
    font-weight: 700;
    padding: 0.2rem 0.5rem;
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
  .tag.anyone {
    color: var(--muted);
  }
  .copy {
    padding: 0.35rem 0.7rem;
    font-size: 0.8rem;
  }
  .small {
    font-size: 0.8rem;
  }
  @media (max-width: 560px) {
    li {
      grid-template-columns: 1fr auto;
    }
    .tag {
      grid-column: 1 / -1;
    }
  }
</style>
