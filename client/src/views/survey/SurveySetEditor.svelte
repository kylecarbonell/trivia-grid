<script lang="ts">
  import { onMount } from "svelte";
  import { flip } from "svelte/animate";
  import { apiFetch } from "../../lib/api";
  import { navigate } from "../../lib/router.svelte";

  type Props = { id?: number };
  let { id }: Props = $props();

  // Must match the server's rules (server/src/surveys.ts).
  const MAX_QUESTIONS = 30;
  const MIN_ANSWERS = 2;
  const MAX_ANSWERS = 8;
  const BONUS_QUESTIONS = 5;

  type Answer = { key: number; text: string; points: number | null };
  type Row = { key: number; question: string; answers: Answer[] };
  let nextKey = 0;
  const blankAnswer = (): Answer => ({ key: nextKey++, text: "", points: null });
  const blankRow = (): Row => ({ key: nextKey++, question: "", answers: Array.from({ length: 5 }, blankAnswer) });

  let title = $state("");
  let rows = $state<Row[]>([]);
  /** Bonus round: exactly 5 questions, or none. */
  let bonusRows = $state<Row[]>([]);
  const blankBonus = (): Row => ({ key: nextKey++, question: "", answers: Array.from({ length: 4 }, blankAnswer) });
  let loading = $state(true);
  let saving = $state(false);
  let saved = $state(false);
  let dirty = $state(false);
  let error = $state("");
  let showErrors = $state(false);

  async function load() {
    try {
      if (id === undefined) {
        rows = [blankRow()];
      } else {
        type Q = { question: string; answers: { text: string; points: number }[] };
        const set = await apiFetch<{ title: string; questions: Q[]; bonus: Q[] }>(`/api/survey-sets/${id}`);
        title = set.title;
        const toRow = (q: Q): Row => ({
          key: nextKey++,
          question: q.question,
          answers: q.answers.map((a) => ({ key: nextKey++, text: a.text, points: a.points })),
        });
        rows = set.questions.map(toRow);
        bonusRows = set.bonus.map(toRow);
      }
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't load the survey set";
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

  /** Answers the person filled in (blank rows are ignored when saving). */
  const filled = (row: Row) => row.answers.filter((a) => a.text.trim() || a.points !== null);
  const total = (row: Row) => filled(row).reduce((s, a) => s + (a.points ?? 0), 0);

  /** The first problem with a question, or "" if it's fine. */
  function problem(row: Row): string {
    if (row.question.trim().length < 3) return "Write the survey question";
    const answers = filled(row);
    if (answers.length < MIN_ANSWERS) return `At least ${MIN_ANSWERS} answers`;
    if (answers.some((a) => !a.text.trim())) return "An answer is missing its text";
    if (answers.some((a) => a.points === null || !Number.isInteger(a.points) || a.points < 1 || a.points > 100)) {
      return "Each answer needs points from 1 to 100";
    }
    if (total(row) > 100) return `Points add up to ${total(row)}; the most is 100`;
    if (new Set(answers.map((a) => a.text.trim().toLowerCase())).size !== answers.length) return "The same answer appears twice";
    return "";
  }

  const problems = $derived(
    (title.trim() ? 0 : 1) + rows.filter((r) => problem(r)).length + (rows.length ? 0 : 1) + bonusRows.filter((r) => problem(r)).length,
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

  /** Highest points first, the way the board shows them. */
  function sortAnswers(row: Row) {
    row.answers.sort((a, b) => (b.points ?? -1) - (a.points ?? -1));
    touch();
  }

  async function save() {
    showErrors = true;
    error = "";
    if (problems > 0) {
      error = "Fix the highlighted questions before saving.";
      return;
    }
    saving = true;
    const toBody = (r: Row) => ({
      question: r.question.trim(),
      answers: filled(r).map((a) => ({ text: a.text.trim(), points: a.points })),
    });
    const body = JSON.stringify({ title: title.trim(), questions: rows.map(toBody), bonus: bonusRows.map(toBody) });
    try {
      if (id === undefined) {
        const res = await apiFetch<{ id: number }>("/api/survey-sets", { method: "POST", body });
        dirty = false;
        navigate(`/survey/sets/${res.id}`);
        return;
      }
      await apiFetch(`/api/survey-sets/${id}`, { method: "PUT", body });
      dirty = false;
      saved = true;
      // The server stores answers highest first; show them that way too.
      for (const r of [...rows, ...bonusRows]) r.answers = [...filled(r)].sort((a, b) => (b.points ?? 0) - (a.points ?? 0));
    } catch (err) {
      error = err instanceof Error ? err.message : "Couldn't save";
    } finally {
      saving = false;
    }
  }

  function leave() {
    if (dirty && !confirm("Leave without saving your changes?")) return;
    navigate("/survey/sets");
  }
</script>

{#snippet questionList(list: Row[], bonus: boolean)}
    <ol class="rows">
      {#each list as row, i (row.key)}
        {@const issue = problem(row)}
        <li class="panel" class:bad={showErrors && !!issue} animate:flip={{ duration: 200 }}>
          <div class="q-line">
            <span class="num">{i + 1}</span>
            <input class="question" bind:value={row.question} oninput={touch} maxlength="200" placeholder="Name something people bring to the beach" aria-label={`${bonus ? "Bonus question" : "Question"} ${i + 1}`} />
            <div class="tools">
              {#if !bonus}
                <button class="icon" onclick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
                <button class="icon" onclick={() => move(i, 1)} disabled={i === list.length - 1} aria-label="Move down">↓</button>
                <button class="icon danger" onclick={() => { list.splice(i, 1); touch(); }} aria-label="Remove question">✕</button>
              {/if}
            </div>
          </div>
          <ol class="answers">
            {#each row.answers as a, j (a.key)}
              <li>
                <span class="rank">{j + 1}</span>
                <input bind:value={a.text} oninput={touch} maxlength="40" placeholder="Answer" aria-label={`Question ${i + 1} answer ${j + 1}`} />
                <input class="pts" type="number" min="1" max="100" bind:value={a.points} oninput={touch} placeholder="pts" aria-label={`Question ${i + 1} answer ${j + 1} points`} />
                <button class="icon danger" onclick={() => { row.answers.splice(j, 1); touch(); }} disabled={row.answers.length <= MIN_ANSWERS} aria-label="Remove answer">✕</button>
              </li>
            {/each}
          </ol>
          <div class="foot">
            <button class="ghost small-btn" onclick={() => { row.answers.push(blankAnswer()); touch(); }} disabled={row.answers.length >= MAX_ANSWERS}>+ Answer</button>
            <button class="ghost small-btn" onclick={() => sortAnswers(row)}>Sort by points</button>
            <span class="sum" class:over={total(row) > 100}>Total {total(row)} / 100</span>
          </div>
          {#if issue && (showErrors || row.question.trim())}<p class="error small">{issue}</p>{/if}
        </li>
      {/each}
    </ol>
{/snippet}

{#if loading}
  <main class="page"><p class="muted">Loading…</p></main>
{:else}
  <main class="page editor">
    <header>
      <button class="ghost back" onclick={leave}>← Survey sets</button>
      <input class="title" class:invalid={showErrors && !title.trim()} bind:value={title} oninput={touch} maxlength="100" placeholder="Survey set title" aria-label="Survey set title" />
      <div class="save">
        {#if saved && !dirty}<span class="ok">Saved</span>{/if}
        <button class="primary" onclick={save} disabled={saving}>{saving ? "Saving…" : id === undefined ? "Create set" : "Save changes"}</button>
      </div>
    </header>
    {#if error}<p class="error">{error}</p>{/if}
    <p class="muted hint">
      One question per round, played in this order. Each has {MIN_ANSWERS} to {MAX_ANSWERS} survey answers with points (how many people out of 100 said it); points can add up to at most 100. The board shows the highest first.
    </p>

    {@render questionList(rows, false)}
    <button class="ghost add" onclick={() => { rows.push(blankRow()); touch(); }} disabled={rows.length >= MAX_QUESTIONS}>+ Add question</button>

    <section class="bonus-head">
      <h2>⚡ Bonus round</h2>
      {#if bonusRows.length}
        <button class="ghost danger" onclick={() => confirm("Remove the bonus round questions?") && ((bonusRows = []), touch())}>Remove bonus round</button>
      {/if}
    </section>
    {#if bonusRows.length}
      <p class="muted hint">Played after the last question, if the host chooses: {BONUS_QUESTIONS} quick questions answered by two players against the clock. Shorter answer lists of very common answers work best.</p>
      {@render questionList(bonusRows, true)}
    {:else}
      <p class="muted hint">Optional. Add {BONUS_QUESTIONS} quick questions and the host can play a bonus round after the last question.</p>
      <button class="ghost add" onclick={() => { bonusRows = Array.from({ length: BONUS_QUESTIONS }, blankBonus); touch(); }}>+ Add a bonus round</button>
    {/if}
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
    font-size: 1.6rem;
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
    font-size: 0.9rem;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.75rem;
  }
  .rows > li {
    display: grid;
    gap: 0.6rem;
    padding: 0.85rem;
  }
  .rows > li.bad {
    border-color: var(--danger);
  }
  .q-line {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 0.5rem;
    align-items: center;
  }
  .num {
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.1rem;
    color: var(--muted);
    width: 1.6rem;
    text-align: center;
  }
  .question {
    font-weight: 600;
    font-size: 1.05rem;
  }
  .answers {
    list-style: none;
    margin: 0;
    padding: 0 0 0 2.1rem;
    display: grid;
    gap: 0.35rem;
  }
  .answers li {
    display: grid;
    grid-template-columns: 1.4rem minmax(0, 1fr) 5.5rem auto;
    gap: 0.4rem;
    align-items: center;
  }
  @media (max-width: 560px) {
    .answers {
      padding-left: 0;
    }
  }
  .rank {
    color: var(--muted);
    font-family: var(--display);
    text-align: center;
  }
  .pts {
    text-align: right;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding-left: 2.1rem;
  }
  .small-btn {
    padding: 0.3rem 0.6rem;
    font-size: 0.85rem;
  }
  .sum {
    margin-left: auto;
    font-family: var(--display);
    color: var(--muted);
  }
  .sum.over {
    color: var(--danger);
    font-weight: 700;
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
    font-size: 0.9rem;
  }
  .add {
    justify-self: start;
  }
  .bonus-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 1rem;
    padding-top: 1rem;
    border-top: 1px solid var(--border);
  }
  .bonus-head h2 {
    margin: 0;
  }
</style>
