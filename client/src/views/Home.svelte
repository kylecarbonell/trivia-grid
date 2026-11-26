<script lang="ts">
  import { onMount } from "svelte";
  import { navigate } from "../lib/router.svelte";
  import type { BoardSummary } from "../lib/types";

  let boards = $state<BoardSummary[]>([]);
  let boardId = $state<number | null>(null);
  let hostError = $state("");
  let creating = $state(false);

  let joinCode = $state("");
  let joinName = $state("");

  onMount(async () => {
    try {
      const res = await fetch("/api/boards");
      if (!res.ok) throw new Error();
      boards = await res.json();
      boardId = boards[0]?.id ?? null;
    } catch {
      hostError = "Couldn't load boards. Is the server (and database) running?";
    }
  });

  async function hostGame() {
    if (boardId === null) return;
    creating = true;
    hostError = "";
    try {
      const res = await fetch("/api/games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ boardId }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't create game");
      localStorage.setItem(`host:${body.code}`, body.hostKey);
      navigate(`/host/${body.code}`);
    } catch (err) {
      hostError = err instanceof Error ? err.message : "Couldn't create game";
    } finally {
      creating = false;
    }
  }

  function joinGame(e: SubmitEvent) {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(code)) return;
    if (joinName.trim()) sessionStorage.setItem(`name:${code}`, joinName.trim());
    navigate(`/play/${code}`);
  }
</script>

<main class="page home">
  <header>
    <h1>Trivia <span>Grid</span></h1>
    <p class="muted">Pick a tile. Flip a clue. Buzz first.</p>
  </header>

  <div class="cards">
    <section class="panel">
      <h2>Host a game</h2>
      <p class="muted">You control the board from this device. Players join on theirs.</p>
      <label>
        Board
        <select bind:value={boardId} disabled={boards.length === 0}>
          {#each boards as b (b.id)}
            <option value={b.id}>{b.title} · {b.categories} categories</option>
          {/each}
        </select>
      </label>
      <button class="primary" onclick={hostGame} disabled={boardId === null || creating}>
        {creating ? "Creating…" : "Start hosting"}
      </button>
      {#if hostError}<p class="error">{hostError}</p>{/if}
      <button class="ghost" onclick={() => navigate("/boards")}>Create or edit boards</button>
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
    </form>
  </div>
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
  .panel p {
    margin: 0;
  }
  input.code {
    text-transform: uppercase;
    font-size: 1.3rem;
  }
</style>
