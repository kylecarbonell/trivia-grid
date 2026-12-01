<script lang="ts">
  import { onMount } from "svelte";
  import { navigate } from "../lib/router.svelte";
  import type { BoardSummary } from "../lib/types";
  import ThemeScope from "../components/ThemeScope.svelte";
  import PageLinks from "../components/PageLinks.svelte";
  import { THEMES, type ThemeId } from "../lib/themes";

  let boards = $state<BoardSummary[]>([]);
  let boardId = $state<number | null>(null);
  let hostError = $state("");
  let creating = $state(false);
  let mode = $state<"single" | "teams">("single");
  let teamCount = $state(2);
  // Previewed on this page as soon as it's picked.
  let theme = $state<ThemeId>("classic");

  let joinCode = $state("");
  let joinName = $state("");
  let joinError = $state("");

  // Which game to host: the trivia board game or Spin & Solve (puzzle wheel).
  let game = $state<"trivia" | "spin" | "survey">("trivia");
  let sets = $state<{ id: number; title: string; puzzles: number }[]>([]);
  let setId = $state<number | null>(null);
  // Top Answers survey sets.
  let surveys = $state<{ id: number; title: string; questions: number }[]>([]);
  let surveyId = $state<number | null>(null);

  onMount(async () => {
    try {
      const [b, p, s] = await Promise.all([fetch("/api/boards"), fetch("/api/puzzle-sets"), fetch("/api/survey-sets")]);
      if (!b.ok || !p.ok || !s.ok) throw new Error();
      surveys = await s.json();
      surveyId = surveys[0]?.id ?? null;
      boards = await b.json();
      boardId = boards[0]?.id ?? null;
      sets = await p.json();
      setId = sets[0]?.id ?? null;
    } catch {
      hostError = "Couldn't load boards. Is the server (and database) running?";
    }
  });

  const selected = $derived(game === "trivia" ? boardId : game === "spin" ? setId : surveyId);

  async function hostGame() {
    if (selected === null) return;
    creating = true;
    hostError = "";
    try {
      const target = {
        trivia: { url: "/api/games", body: { boardId, mode, teamCount, theme }, key: "host", page: "/host" },
        spin: { url: "/api/spin/games", body: { setId, theme, mode, teamCount }, key: "spin-host", page: "/spin/host" },
        survey: { url: "/api/survey/games", body: { setId: surveyId, theme, mode, teamCount }, key: "survey-host", page: "/survey/host" },
      }[game];
      const res = await fetch(target.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(target.body),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't create game");
      localStorage.setItem(`${target.key}:${body.code}`, body.hostKey);
      navigate(`${target.page}/${body.code}`);
    } catch (err) {
      hostError = err instanceof Error ? err.message : "Couldn't create game";
    } finally {
      creating = false;
    }
  }

  /** Send the player to the right game for that code (trivia or Spin & Solve). */
  async function joinGame(e: SubmitEvent) {
    e.preventDefault();
    joinError = "";
    const code = joinCode.trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(code)) return;
    let kind = "trivia";
    try {
      const res = await fetch(`/api/games/${code}/kind`);
      if (res.status === 404) {
        joinError = "No game with that code.";
        return;
      }
      if (res.ok) kind = (await res.json()).kind;
    } catch {
      /* fall back to trivia; its page reports a bad code */
    }
    if (kind === "survey") {
      if (joinName.trim()) localStorage.setItem(`survey-name:${code}`, joinName.trim());
      navigate(`/survey/play/${code}`);
    } else if (kind === "spin") {
      if (joinName.trim()) localStorage.setItem(`spin-name:${code}`, joinName.trim());
      navigate(`/spin/play/${code}`);
    } else {
      if (joinName.trim()) sessionStorage.setItem(`name:${code}`, joinName.trim());
      navigate(`/play/${code}`);
    }
  }
</script>

<ThemeScope {theme} />

<main class="page home">
  <header>
    <h1>Trivia <span>Grid</span></h1>
    <p class="muted">Pick a tile. Flip a clue. Buzz first. Spin the wheel and solve the puzzle. Or find the top survey answers.</p>
  </header>

  <div class="cards">
    <section class="panel">
      <h2>Host a game</h2>
      <p class="muted">You control the game from this device. Players join on theirs.</p>
      <div class="segmented" role="radiogroup" aria-label="Game">
        <button role="radio" aria-checked={game === "trivia"} class:on={game === "trivia"} onclick={() => (game = "trivia")}>🔲 Trivia Grid</button>
        <button role="radio" aria-checked={game === "spin"} class:on={game === "spin"} onclick={() => (game = "spin")}>🎡 Spin &amp; Solve</button>
        <button role="radio" aria-checked={game === "survey"} class:on={game === "survey"} onclick={() => (game = "survey")}>📋 Top Answers</button>
      </div>
      {#if game === "survey"}
        <p class="muted small">Guess the most popular survey answers. Win the face-off, clear the board in three strikes, or steal the points.</p>
        <label>
          Survey set
          <select bind:value={surveyId} disabled={surveys.length === 0}>
            {#each surveys as ss (ss.id)}
              <option value={ss.id}>{ss.title} · {ss.questions} questions</option>
            {/each}
          </select>
        </label>
      {:else if game === "spin"}
        <p class="muted small">Spin the wheel, call letters, buy vowels and solve hidden phrases. Players take turns on their phones.</p>
        <label>
          Puzzle set
          <select bind:value={setId} disabled={sets.length === 0}>
            {#each sets as ps (ps.id)}
              <option value={ps.id}>{ps.title} · {ps.puzzles} puzzles</option>
            {/each}
          </select>
        </label>
      {:else}
      <label>
        Board
        <select bind:value={boardId} disabled={boards.length === 0}>
          {#each boards as b (b.id)}
            <option value={b.id}>{b.title} · {b.categories} categories</option>
          {/each}
        </select>
      </label>
      {/if}
      <fieldset class="mode">
        <legend>Play as</legend>
        <label class="opt" class:on={mode === "single"}>
          <input type="radio" bind:group={mode} value="single" />
          <span><strong>Single</strong><small>Everyone for themselves</small></span>
        </label>
        <label class="opt" class:on={mode === "teams"}>
          <input type="radio" bind:group={mode} value="teams" />
          <span><strong>Teams</strong><small>{game === "spin" ? "Shared turns and money" : "Shared buzzer and score"}</small></span>
        </label>
      </fieldset>
      {#if mode === "teams"}
        <label>
          Number of teams
          <select bind:value={teamCount}>
            {#each [2, 3, 4, 5, 6, 7, 8] as n (n)}<option value={n}>{n} teams</option>{/each}
          </select>
        </label>
      {/if}
      <p class="muted small">You can change this in the host panel until you press Start game.</p>
      <fieldset class="themes">
        <legend>Theme</legend>
        <div class="theme-grid" role="radiogroup" aria-label="Theme">
          {#each THEMES as t (t.id)}
            <label class="theme" class:on={theme === t.id} style:--t-tile={t.vars["--tile"]} style:--t-accent={t.vars["--accent"]} style:--t-bg={t.vars["--bg"]} style:--t-ink={t.vars["--tile-ink"]}>
              <input type="radio" bind:group={theme} value={t.id} />
              <span class="swatch" aria-hidden="true">
                <span class="icon">{t.icon}</span>
                <span class="chip"></span>
              </span>
              <span class="theme-name">{t.name}</span>
            </label>
          {/each}
        </div>
      </fieldset>
      <button class="primary" onclick={hostGame} disabled={selected === null || creating}>
        {creating ? "Creating…" : "Start hosting"}
      </button>
      {#if hostError}<p class="error">{hostError}</p>{/if}
      {#if game === "survey"}
        <button class="ghost" onclick={() => navigate("/survey/sets")}>Create or edit surveys</button>
      {:else if game === "spin"}
        <button class="ghost" onclick={() => navigate("/spin/sets")}>Create or edit puzzles</button>
      {:else}
        <button class="ghost" onclick={() => navigate("/boards")}>Create or edit boards</button>
      {/if}
    </section>

    <form class="panel" onsubmit={joinGame}>
      <h2>Join a game</h2>
      <p class="muted">Enter the 4-letter code on the host's screen.</p>
      <label>
        Game code
        <input
          bind:value={joinCode}
          maxlength="4"
          autocomplete="off"
          autocapitalize="characters"
          class="code"
          placeholder="ABCD"
          required
        />
      </label>
      <label>
        Your name
        <input bind:value={joinName} maxlength="24" placeholder="Name" required />
      </label>
      <button class="good" type="submit">Join</button>
      {#if joinError}<p class="error">{joinError}</p>{/if}
    </form>
  </div>

  <PageLinks />
</main>

<style>
  .home {
    max-width: 880px;
    display: grid;
    gap: 2rem;
    padding-top: 4rem;
  }
  header {
    text-align: center;
  }
  h1 {
    font-size: clamp(2.5rem, 8vw, 4.5rem);
    letter-spacing: -0.02em;
  }
  h1 span {
    color: var(--mint);
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
    gap: 1rem;
  }
  .panel {
    display: grid;
    gap: 0.9rem;
    align-content: start;
  }
  .mode {
    border: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
  }
  .mode legend {
    font-size: 0.85rem;
    color: var(--muted);
    margin-bottom: 0.35rem;
  }
  .opt {
    display: flex;
    flex-direction: row;
    align-items: start;
    gap: 0.5rem;
    padding: 0.55rem 0.65rem;
    border-radius: 10px;
    border: 1px solid var(--border);
    color: var(--text);
    cursor: pointer;
  }
  .opt.on {
    border-color: var(--mint);
    background: color-mix(in srgb, var(--mint) 8%, transparent);
  }
  .opt input {
    width: auto;
    margin-top: 0.2rem;
    accent-color: var(--mint);
  }
  .opt span {
    display: grid;
  }
  .opt small {
    color: var(--muted);
  }
  .segmented {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    padding: 4px;
    border-radius: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
  }
  .segmented button {
    padding: 0.55rem;
    background: transparent;
    color: var(--muted);
  }
  .segmented button.on {
    background: var(--surface-2);
    color: var(--text);
  }
  .themes {
    border: none;
    margin: 0;
    padding: 0;
  }
  .themes legend {
    font-size: 0.85rem;
    color: var(--muted);
    margin-bottom: 0.35rem;
  }
  .theme-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
    gap: 0.45rem;
  }
  .theme {
    display: grid;
    gap: 0.3rem;
    justify-items: center;
    padding: 0.45rem 0.3rem 0.4rem;
    border-radius: 12px;
    border: 1px solid var(--border);
    color: var(--text);
    cursor: pointer;
    text-align: center;
    transition:
      border-color 150ms ease,
      transform 150ms ease;
  }
  .theme:hover {
    transform: translateY(-1px);
  }
  .theme.on {
    border-color: var(--mint);
    box-shadow: 0 0 0 1px var(--mint);
  }
  .theme input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  .theme:has(input:focus-visible) {
    outline: 2px solid var(--mint);
    outline-offset: 2px;
  }
  /* A mini tile in the theme's own colours. */
  .swatch {
    position: relative;
    width: 100%;
    height: 40px;
    border-radius: 8px;
    background: var(--t-tile);
    display: grid;
    place-items: center;
    box-shadow: inset 0 -6px 0 var(--t-bg);
  }
  .icon {
    font-size: 1.3rem;
    line-height: 1;
  }
  .chip {
    position: absolute;
    right: 5px;
    top: 5px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--t-accent);
  }
  .theme-name {
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.15;
  }
  .small {
    font-size: 0.8rem;
  }
  .panel p {
    margin: 0;
  }
  input.code {
    text-transform: uppercase;
    font-size: 1.3rem;
  }
</style>
