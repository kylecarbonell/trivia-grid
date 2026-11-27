<script lang="ts">
  import { onMount } from "svelte";
  import { apiFetch } from "../../lib/api";
  import { navigate } from "../../lib/router.svelte";

  type SetSummary = { id: number; title: string; questions: number; bonus: number };
  let sets = $state<SetSummary[] | null>(null);
  let error = $state("");

  onMount(async () => {
    try {
      sets = await apiFetch<SetSummary[]>("/api/survey-sets");
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't load survey sets";
    }
  });

  async function remove(s: SetSummary) {
    if (!confirm(`Delete "${s.title}"? Games played with it are deleted too. This can't be undone.`)) return;
    try {
      await apiFetch(`/api/survey-sets/${s.id}`, { method: "DELETE" });
      sets = sets?.filter((x) => x.id !== s.id) ?? null;
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't delete";
    }
  }
</script>

<main class="page sets">
  <header>
    <div>
      <button class="ghost back" onclick={() => navigate("/")}>← Home</button>
      <h1>Top Answers surveys</h1>
    </div>
    <button class="primary" onclick={() => navigate("/survey/sets/new")}>New survey set</button>
  </header>
  {#if error}
    <p class="error">{error}</p>
  {:else if !sets}
    <p class="muted">Loading…</p>
  {:else if sets.length === 0}
    <div class="panel empty">
      <p>No survey sets yet.</p>
      <button class="primary" onclick={() => navigate("/survey/sets/new")}>Create your first set</button>
    </div>
  {:else}
    <ul>
      {#each sets as s (s.id)}
        <li class="panel">
          <div>
            <h3>{s.title}</h3>
            <span class="muted">{s.questions} {s.questions === 1 ? "question" : "questions"}{s.bonus ? " + bonus round" : ""}</span>
          </div>
          <div class="actions">
            <button onclick={() => navigate(`/survey/sets/${s.id}`)}>Edit</button>
            <button class="ghost danger" onclick={() => remove(s)}>Delete</button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
  .sets {
    max-width: 820px;
    display: grid;
    gap: 1.25rem;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: end;
    gap: 1rem;
    flex-wrap: wrap;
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
