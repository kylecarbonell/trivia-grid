<script lang="ts">
  import { onMount } from "svelte";
  import AdminKeyPrompt from "../components/AdminKeyPrompt.svelte";
  import { adminFetch, NeedsAdminKey } from "../lib/adminApi";
  import { navigate } from "../lib/router.svelte";
  import type { BoardSummary } from "../lib/types";

  let boards = $state<BoardSummary[] | null>(null);
  let locked = $state(false);
  let error = $state("");

  async function load() {
    error = "";
    try {
      // Confirms the admin key first, so a locked server shows the prompt
      // instead of a list you can't act on.
      await adminFetch("/api/admin/check");
      locked = false;
      boards = await adminFetch<BoardSummary[]>("/api/boards");
    } catch (err) {
      if (err instanceof NeedsAdminKey) locked = true;
      else error = err instanceof Error ? err.message : "Couldn't load boards";
    }
  }
  onMount(load);

  async function remove(b: BoardSummary) {
    if (!confirm(`Delete "${b.title}"? Games played on it are deleted too. This can't be undone.`)) return;
    try {
      await adminFetch(`/api/boards/${b.id}`, { method: "DELETE" });
      boards = boards?.filter((x) => x.id !== b.id) ?? null;
    } catch (err) {
      if (err instanceof NeedsAdminKey) locked = true;
      else error = err instanceof Error ? err.message : "Couldn't delete board";
    }
  }
</script>

<main class="page boards">
  <header>
    <div>
      <button class="ghost back" onclick={() => navigate("/")}>← Home</button>
      <h1>Boards</h1>
    </div>
    {#if !locked}
      <button class="primary" onclick={() => navigate("/boards/new")}>New board</button>
    {/if}
  </header>

  {#if locked}
    <AdminKeyPrompt onUnlocked={load} />
  {:else if error}
    <p class="error">{error}</p>
  {:else if !boards}
    <p class="muted">Loading…</p>
  {:else if boards.length === 0}
    <div class="panel empty">
      <p>No boards yet.</p>
      <button class="primary" onclick={() => navigate("/boards/new")}>Create your first board</button>
    </div>
  {:else}
    <ul>
      {#each boards as b (b.id)}
        <li class="panel">
          <div>
            <h3>{b.title}</h3>
            <span class="muted">{b.categories} {b.categories === 1 ? "category" : "categories"}</span>
          </div>
          <div class="actions">
            <button onclick={() => navigate(`/boards/${b.id}`)}>Edit</button>
            <button class="ghost danger" onclick={() => remove(b)}>Delete</button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
  .boards {
    max-width: 820px;
    display: grid;
    gap: 1.25rem;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: end;
    gap: 1rem;
  }
  .back {
    padding: 0.3rem 0.6rem;
    margin-bottom: 0.5rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.6rem;
  }
  li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    flex-wrap: wrap;
  }
  .actions {
    display: flex;
    gap: 0.5rem;
  }
  .danger {
    color: var(--danger);
  }
  .empty {
    display: grid;
    gap: 0.75rem;
    justify-items: center;
  }
  .empty p {
    margin: 0;
  }
</style>
