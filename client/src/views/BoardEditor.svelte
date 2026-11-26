<script lang="ts">
  import { onMount } from "svelte";
  import { flip } from "svelte/animate";
  import AdminKeyPrompt from "../components/AdminKeyPrompt.svelte";
  import ClueCard from "../components/ClueCard.svelte";
  import { adminFetch, NeedsAdminKey } from "../lib/adminApi";
  import { navigate } from "../lib/router.svelte";
  import type { ActiveClue, BoardFull, Phase } from "../lib/types";

  type Props = { id?: number };
  let { id }: Props = $props();

  // Limits match the server's validation (server/src/boards.ts).
  const MAX_CATEGORIES = 8;
  const MAX_CLUES = 10;
  const DEFAULT_VALUES = [200, 400, 600, 800, 1000];

  type DraftClue = { key: number; value: number; question: string; answer: string };
  type DraftCategory = { key: number; title: string; clues: DraftClue[] };

  let nextKey = 0;
  const newClue = (value: number): DraftClue => ({ key: nextKey++, value, question: "", answer: "" });
  const newCategory = (): DraftCategory => ({
    key: nextKey++,
    title: "",
    clues: DEFAULT_VALUES.map(newClue),
  });

  let title = $state("");
  let categories = $state<DraftCategory[]>([]);
  // Final round clue: all three blank means "no final round".
  let final = $state({ category: "", question: "", answer: "" });
  let loading = $state(true);
  let locked = $state(false);
  let saving = $state(false);
  let error = $state("");
  let saved = $state(false);
  let dirty = $state(false);
  // Only highlight empty fields after the first save attempt.
  let showErrors = $state(false);

  let preview = $state<{ active: ActiveClue; phase: Phase } | null>(null);

  async function load() {
    loading = true;
    error = "";
    try {
      await adminFetch("/api/admin/check");
      locked = false;
      if (id === undefined) {
        title = "";
        categories = Array.from({ length: 5 }, newCategory);
        final = { category: "", question: "", answer: "" };
      } else {
        const board = await adminFetch<BoardFull>(`/api/boards/${id}`);
        title = board.title;
        final = board.final ? { ...board.final } : { category: "", question: "", answer: "" };
        categories = board.categories.map((c) => ({
          key: nextKey++,
          title: c.title,
          clues: c.clues.map((q) => ({ key: nextKey++, value: q.value, question: q.question, answer: q.answer })),
        }));
      }
      dirty = false;
    } catch (err) {
      if (err instanceof NeedsAdminKey) locked = true;
      else error = err instanceof Error ? err.message : "Couldn't load board";
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    load();
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  });

  const blank = (s: string) => s.trim() === "";
  const problems = $derived.by(() => {
    let count = 0;
    if (blank(title)) count++;
    if (categories.length === 0) count++;
    for (const c of categories) {
      if (blank(c.title)) count++;
      if (c.clues.length === 0) count++;
      for (const q of c.clues) {
        if (blank(q.question)) count++;
        if (blank(q.answer)) count++;
        if (!Number.isInteger(q.value) || q.value <= 0) count++;
      }
    }
    // A final round is optional, but if any part is filled in, all of it must be.
    if (finalStarted) count += [final.category, final.question, final.answer].filter(blank).length;
    return count;
  });

  const finalStarted = $derived(!blank(final.category) || !blank(final.question) || !blank(final.answer));

  function clearFinal() {
    if (finalStarted && !confirm("Remove the final round clue?")) return;
    final = { category: "", question: "", answer: "" };
    touch();
  }

  function previewFinal() {
    preview = {
      phase: "clue",
      active: {
        clueId: -1,
        categoryTitle: `Final round · ${final.category || "Untitled"}`,
        value: 0,
        question: final.question || "(no question yet)",
        answer: final.answer || "(no answer yet)",
      },
    };
  }

  function touch() {
    dirty = true;
    saved = false;
  }

  function addCategory() {
    if (categories.length >= MAX_CATEGORIES) return;
    categories.push(newCategory());
    touch();
  }

  function removeCategory(i: number) {
    const c = categories[i];
    const hasContent = !blank(c.title) || c.clues.some((q) => !blank(q.question) || !blank(q.answer));
    if (hasContent && !confirm(`Remove category "${c.title || "Untitled"}" and its clues?`)) return;
    categories.splice(i, 1);
    touch();
  }

  function moveCategory(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= categories.length) return;
    [categories[i], categories[j]] = [categories[j], categories[i]];
    touch();
  }

  function addClue(c: DraftCategory) {
    if (c.clues.length >= MAX_CLUES) return;
    const last = c.clues.at(-1)?.value ?? 0;
    c.clues.push(newClue(last + 200));
    touch();
  }

  function removeClue(c: DraftCategory, i: number) {
    c.clues.splice(i, 1);
    touch();
  }

  function moveClue(c: DraftCategory, i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= c.clues.length) return;
    [c.clues[i], c.clues[j]] = [c.clues[j], c.clues[i]];
    touch();
  }

  function openPreview(c: DraftCategory, q: DraftClue) {
    preview = {
      phase: "clue",
      active: {
        clueId: q.key,
        categoryTitle: c.title || "Untitled category",
        value: q.value,
        question: q.question || "(no question yet)",
        answer: q.answer || "(no answer yet)",
      },
    };
  }

  async function save() {
    showErrors = true;
    error = "";
    if (problems > 0) {
      error = `Fill in the ${problems} highlighted ${problems === 1 ? "field" : "fields"} before saving.`;
      return;
    }
    saving = true;
    const body = JSON.stringify({
      title: title.trim(),
      categories: categories.map((c) => ({
        title: c.title.trim(),
        clues: c.clues.map((q) => ({ value: q.value, question: q.question.trim(), answer: q.answer.trim() })),
      })),
      final: finalStarted
        ? { category: final.category.trim(), question: final.question.trim(), answer: final.answer.trim() }
        : null,
    });
    try {
      if (id === undefined) {
        const res = await adminFetch<{ id: number }>("/api/boards", { method: "POST", body });
        dirty = false;
        navigate(`/boards/${res.id}`);
        return;
      }
      await adminFetch(`/api/boards/${id}`, { method: "PUT", body });
      dirty = false;
      saved = true;
    } catch (err) {
      if (err instanceof NeedsAdminKey) locked = true;
      else error = err instanceof Error ? err.message : "Couldn't save board";
    } finally {
      saving = false;
    }
  }

  function leave() {
    if (dirty && !confirm("Leave without saving your changes?")) return;
    navigate("/boards");
  }
</script>

{#if locked}
  <main class="page"><AdminKeyPrompt onUnlocked={load} /></main>
{:else if loading}
  <main class="page"><p class="muted">Loading…</p></main>
{:else}
  <main class="page editor">
    <header>
      <button class="ghost back" onclick={leave}>← Boards</button>
      <input
        class="title"
        class:invalid={showErrors && blank(title)}
        bind:value={title}
        oninput={touch}
        maxlength="100"
        placeholder="Board title"
        aria-label="Board title"
      />
      <div class="save">
        {#if saved && !dirty}<span class="ok">Saved</span>{/if}
        <button class="primary" onclick={save} disabled={saving}>
          {saving ? "Saving…" : id === undefined ? "Create board" : "Save changes"}
        </button>
      </div>
    </header>
    {#if error}<p class="error">{error}</p>{/if}
    <p class="muted hint">
      {categories.length}/{MAX_CATEGORIES} categories · up to {MAX_CLUES} clues each. Running games keep the
      version they started with.
    </p>

    <div class="columns">
      {#each categories as cat, ci (cat.key)}
        <section class="column panel" animate:flip={{ duration: 250 }}>
          <div class="col-head">
            <input
              class="cat-title"
              class:invalid={showErrors && blank(cat.title)}
              bind:value={cat.title}
              oninput={touch}
              maxlength="60"
              placeholder="Category"
              aria-label={`Category ${ci + 1} title`}
            />
            <div class="tools">
              <button class="icon" onclick={() => moveCategory(ci, -1)} disabled={ci === 0} aria-label="Move category left">←</button>
              <button class="icon" onclick={() => moveCategory(ci, 1)} disabled={ci === categories.length - 1} aria-label="Move category right">→</button>
              <button class="icon danger" onclick={() => removeCategory(ci)} aria-label="Remove category">✕</button>
            </div>
          </div>

          {#each cat.clues as q, qi (q.key)}
            <div class="clue" animate:flip={{ duration: 200 }}>
              <div class="clue-head">
                <input
                  class="value"
                  class:invalid={showErrors && (!Number.isInteger(q.value) || q.value <= 0)}
                  type="number"
                  min="1"
                  step="100"
                  bind:value={q.value}
                  oninput={touch}
                  aria-label="Point value"
                />
                <div class="tools">
                  <button class="icon" onclick={() => openPreview(cat, q)} aria-label="Preview clue">👁</button>
                  <button class="icon" onclick={() => moveClue(cat, qi, -1)} disabled={qi === 0} aria-label="Move clue up">↑</button>
                  <button class="icon" onclick={() => moveClue(cat, qi, 1)} disabled={qi === cat.clues.length - 1} aria-label="Move clue down">↓</button>
                  <button class="icon danger" onclick={() => removeClue(cat, qi)} aria-label="Remove clue">✕</button>
                </div>
              </div>
              <textarea
                class:invalid={showErrors && blank(q.question)}
                bind:value={q.question}
                oninput={touch}
                maxlength="500"
                rows="2"
                placeholder="Question"
                aria-label="Question"
              ></textarea>
              <input
                class:invalid={showErrors && blank(q.answer)}
                bind:value={q.answer}
                oninput={touch}
                maxlength="200"
                placeholder="Answer"
                aria-label="Answer"
              />
            </div>
          {/each}

          {#if showErrors && cat.clues.length === 0}<p class="error">Add at least one clue.</p>{/if}
          <button class="ghost" onclick={() => addClue(cat)} disabled={cat.clues.length >= MAX_CLUES}>+ Clue</button>
        </section>
      {/each}

      {#if categories.length < MAX_CATEGORIES}
        <button class="add-col" onclick={addCategory}>+ Category</button>
      {/if}
    </div>

    <section class="final panel">
      <div class="final-head">
        <div>
          <h3>Final round <span class="muted optional">optional</span></h3>
          <p class="muted">
            Players see only the category, bet some of their points, then get 30 seconds to type an answer.
          </p>
        </div>
        <div class="tools">
          <button class="icon" onclick={previewFinal} disabled={!finalStarted} aria-label="Preview final clue">👁</button>
          <button class="icon danger" onclick={clearFinal} disabled={!finalStarted} aria-label="Remove final round">✕</button>
        </div>
      </div>
      <div class="final-fields">
        <label>
          Category
          <input
            class:invalid={showErrors && finalStarted && blank(final.category)}
            bind:value={final.category}
            oninput={touch}
            maxlength="60"
            placeholder="e.g. Famous Firsts"
          />
        </label>
        <label class="wide">
          Question
          <textarea
            class:invalid={showErrors && finalStarted && blank(final.question)}
            bind:value={final.question}
            oninput={touch}
            maxlength="500"
            rows="2"
            placeholder="A harder clue, still answerable in a few words"
          ></textarea>
        </label>
        <label>
          Answer
          <input
            class:invalid={showErrors && finalStarted && blank(final.answer)}
            bind:value={final.answer}
            oninput={touch}
            maxlength="200"
            placeholder="Answer"
          />
        </label>
      </div>
    </section>
  </main>

  {#if preview}
    {#key preview.active.clueId}
      <ClueCard active={preview.active} phase={preview.phase}>
        <div class="preview-controls">
          {#if preview.phase === "clue"}
            <button class="good" onclick={() => preview && (preview.phase = "answer")}>Flip to answer</button>
          {:else}
            <button onclick={() => preview && (preview.phase = "clue")}>Back to question</button>
          {/if}
          <button class="ghost" onclick={() => (preview = null)}>Close preview</button>
        </div>
      </ClueCard>
    {/key}
  {/if}
{/if}

<style>
  .editor {
    max-width: none;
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
  }  .hint {
    margin: 0;
    font-size: 0.85rem;
  }

  /* Category columns scroll sideways, like the game board. */
  .columns {
    display: flex;
    gap: 0.75rem;
    overflow-x: auto;
    padding-bottom: 0.75rem;
    align-items: start;
  }
  .column {
    flex: 0 0 270px;
    display: grid;
    gap: 0.6rem;
    padding: 0.75rem;
  }
  .col-head,
  .clue-head {
    display: flex;
    gap: 0.4rem;
    align-items: center;
  }
  .cat-title {
    font-family: var(--display);
    font-weight: 700;
    text-transform: uppercase;
  }
  .tools {
    display: flex;
    gap: 0.15rem;
    flex: none;
  }
  .icon {
    padding: 0.25rem 0.45rem;
    font-size: 0.8rem;
    background: transparent;
    color: var(--muted);
  }
  .icon:hover:not(:disabled) {
    color: var(--text);
    background: var(--surface-2);
  }
  .danger {
    color: var(--danger);
  }

  .clue {
    display: grid;
    gap: 0.35rem;
    padding: 0.6rem;
    border-radius: 10px;
    background: var(--surface-2);
  }
  .value {
    width: 6.5rem;
    color: var(--mint);
    font-family: var(--display);
    font-weight: 700;
  }
  textarea {
    font: inherit;
    width: 100%;
    padding: 0.55rem 0.7rem;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    resize: vertical;
  }
  textarea:focus {
    outline: 2px solid var(--mint);
    outline-offset: 1px;
  }
  .invalid {
    border-color: var(--danger) !important;
    box-shadow: 0 0 0 1px var(--danger);
  }

  .final {
    display: grid;
    gap: 0.75rem;
    border-color: #6d5cff;
    background: linear-gradient(160deg, rgba(109, 92, 255, 0.12), transparent 60%), var(--surface);
  }
  .final-head {
    display: flex;
    justify-content: space-between;
    align-items: start;
    gap: 1rem;
  }
  .final-head p {
    margin: 0.25rem 0 0;
    font-size: 0.85rem;
  }
  .optional {
    font-family: "Inter", sans-serif;
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.1em;
  }
  .final-fields {
    display: grid;
    grid-template-columns: minmax(160px, 1fr) minmax(240px, 2.5fr) minmax(160px, 1fr);
    gap: 0.75rem;
    align-items: start;
  }
  @media (max-width: 760px) {
    .final-fields {
      grid-template-columns: 1fr;
    }
  }

  .add-col {
    flex: 0 0 160px;
    min-height: 120px;
    border: 2px dashed var(--border);
    background: transparent;
    color: var(--muted);
  }

  .preview-controls {
    display: flex;
    gap: 0.5rem;
    justify-content: center;
    flex-wrap: wrap;
  }
</style>
