<script lang="ts">
  import { onMount } from "svelte";
  import { flip } from "svelte/animate";
  import PuzzleBoard from "../../components/spin/PuzzleBoard.svelte";
  import { apiFetch } from "../../lib/api";
  import { navigate } from "../../lib/router.svelte";

  type Props = { id?: number };
  let { id }: Props = $props();

  // Must match the server's rules (server/src/puzzles.ts).
  const MAX_WORD = 14;
  const MAX_PUZZLES = 40;
  const ALLOWED = /^[A-Z0-9 '&\-.,!?:]*$/;

  type Row = { key: number; category: string; phrase: string };
  let nextKey = 0;
  const blankRow = (): Row => ({ key: nextKey++, category: "", phrase: "" });

  let title = $state("");
  let rows = $state<Row[]>([]);
  let loading = $state(true);
  let saving = $state(false);
  let saved = $state(false);
  let dirty = $state(false);
  let error = $state("");
  let showErrors = $state(false);

  async function load() {
    try {
      if (id === undefined) {
        rows = [blankRow(), blankRow(), blankRow()];
      } else {
        const set = await apiFetch<{ title: string; puzzles: { category: string; phrase: string }[] }>(`/api/puzzle-sets/${id}`);
        title = set.title;
        rows = set.puzzles.map((p) => ({ key: nextKey++, category: p.category, phrase: p.phrase }));
      }
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't load puzzles";
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    load();
    // Warn before closing the tab with unsaved changes.
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  });

  const clean = (s: string) => s.toUpperCase().replace(/\s+/g, " ").trim();

  /** The first problem with a phrase, or "" if it's fine. */
  function phraseProblem(raw: string): string {
    const p = clean(raw);
    if (!p) return "Write a phrase";
    if (p.length < 2 || p.length > 60) return "2 to 60 characters";
    if (!ALLOWED.test(p)) return "Letters, numbers, spaces and ' & - . , ! ? : only";
    if (!/[A-Z]/.test(p)) return "Needs at least one letter";
    const long = p.split(" ").find((w) => w.length > MAX_WORD);
    if (long) return `"${long}" is too long for one row (max ${MAX_WORD})`;
    return "";
  }

  const problems = $derived(
    (title.trim() ? 0 : 1) + rows.filter((r) => !r.category.trim() || phraseProblem(r.phrase)).length + (rows.length ? 0 : 1),
  );

  function touch() {
    dirty = true;
    saved = false;
  }

  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j], rows[i]];
    touch();
  }

  async function save() {
    showErrors = true;
    error = "";
    if (problems > 0) {
      error = "Fix the highlighted puzzles before saving.";
      return;
    }
    saving = true;
    const body = JSON.stringify({
      title: title.trim(),
      puzzles: rows.map((r) => ({ category: r.category.trim(), phrase: clean(r.phrase) })),
    });
    try {
      if (id === undefined) {
        const res = await apiFetch<{ id: number }>("/api/puzzle-sets", { method: "POST", body });
        dirty = false;
        navigate(`/spin/sets/${res.id}`);
        return;
      }
      await apiFetch(`/api/puzzle-sets/${id}`, { method: "PUT", body });
      dirty = false;
      saved = true;
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't save";
    } finally {
      saving = false;
    }
  }

  function leave() {
    if (dirty && !confirm("Leave without saving your changes?")) return;
    navigate("/spin/sets");
  }
</script>

{#if loading}
  <main class="page"><p class="muted">Loading…</p></main>
{:else}
  <main class="page editor">
    <header>
      <button class="ghost back" onclick={leave}>← Puzzle sets</button>
      <input class="title" class:invalid={showErrors && !title.trim()} bind:value={title} oninput={touch} maxlength="100" placeholder="Puzzle set title" aria-label="Puzzle set title" />
      <div class="save">
        {#if saved && !dirty}<span class="ok">Saved</span>{/if}
        <button class="primary" onclick={save} disabled={saving}>{saving ? "Saving…" : id === undefined ? "Create set" : "Save changes"}</button>
      </div>
    </header>
    {#if error}<p class="error">{error}</p>{/if}
    <p class="muted hint">
      One puzzle per round, played in this order. Phrases are shown in capitals; letters, numbers and simple punctuation only, and no word longer than {MAX_WORD} letters.
    </p>

    <ol class="rows">
      {#each rows as row, i (row.key)}
        {@const problem = phraseProblem(row.phrase)}
        <li class="panel" animate:flip={{ duration: 200 }}>
          <div class="fields">
            <span class="num">{i + 1}</span>
            <input class="cat" class:invalid={showErrors && !row.category.trim()} bind:value={row.category} oninput={touch} maxlength="30" placeholder="Category (e.g. Phrase)" aria-label={`Puzzle ${i + 1} category`} />
            <input class="phrase" class:invalid={(showErrors || row.phrase.trim()) && !!problem} bind:value={row.phrase} oninput={touch} maxlength="70" placeholder="The answer phrase" aria-label={`Puzzle ${i + 1} phrase`} />
            <div class="tools">
              <button class="icon" onclick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
              <button class="icon" onclick={() => move(i, 1)} disabled={i === rows.length - 1} aria-label="Move down">↓</button>
              <button class="icon danger" onclick={() => { rows.splice(i, 1); touch(); }} aria-label="Remove puzzle">✕</button>
            </div>
          </div>
          {#if row.phrase.trim() && problem}
            <p class="error small">{problem}</p>
          {:else if row.phrase.trim()}
            <div class="preview">
              <PuzzleBoard board={clean(row.phrase)} category={row.category || "Category"} maxCols={14} />
            </div>
          {/if}
        </li>
      {/each}
    </ol>
    <button class="ghost add" onclick={() => { rows.push(blankRow()); touch(); }} disabled={rows.length >= MAX_PUZZLES}>+ Add puzzle</button>
  </main>
{/if}

<style>
  .editor {
    max-width: 900px;
    display: grid;
    gap: 0.75rem;
  }
  header {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  .back {
    padding: 0.4rem 0.7rem;
  }
  .title {
    flex: 1;
    min-width: 200px;
    font-family: var(--display);
    font-size: 1.5rem;
    font-weight: 700;
    background: transparent;
  }
  .save {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .ok {
    color: var(--mint);
    font-weight: 600;
  }
  .hint {
    margin: 0;
    font-size: 0.85rem;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.6rem;
  }
  .rows li {
    display: grid;
    gap: 0.6rem;
    padding: 0.75rem;
  }
  .fields {
    display: grid;
    grid-template-columns: auto minmax(120px, 1fr) minmax(180px, 2.5fr) auto;
    gap: 0.5rem;
    align-items: center;
  }
  @media (max-width: 640px) {
    .fields {
      grid-template-columns: auto 1fr auto;
    }
    .phrase {
      grid-column: 1 / -1;
    }
  }
  .num {
    font-family: var(--display);
    font-weight: 700;
    color: var(--muted);
    width: 1.6rem;
    text-align: center;
  }
  .phrase {
    text-transform: uppercase;
  }
  .tools {
    display: flex;
    gap: 0.15rem;
  }
  .icon {
    padding: 0.25rem 0.45rem;
    font-size: 0.8rem;
    background: transparent;
    color: var(--muted);
  }
  .danger {
    color: var(--danger);
  }
  .invalid {
    border-color: var(--danger) !important;
    box-shadow: 0 0 0 1px var(--danger);
  }
  .small {
    margin: 0;
    font-size: 0.85rem;
  }
  .preview {
    overflow-x: auto;
    --tile-w: 1.4rem;
  }
  .add {
    justify-self: start;
  }
</style>
