<script lang="ts">
  import { adminFetch, NeedsAdminKey, setAdminKey } from "../lib/adminApi";

  type Props = { onUnlocked: () => void };
  let { onUnlocked }: Props = $props();

  let key = $state("");
  let error = $state("");
  let checking = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    checking = true;
    error = "";
    setAdminKey(key.trim());
    try {
      await adminFetch("/api/admin/check");
      onUnlocked();
    } catch (err) {
      error = err instanceof NeedsAdminKey ? "That key isn't right." : "Couldn't reach the server.";
    } finally {
      checking = false;
    }
  }
</script>

<form class="panel prompt" onsubmit={submit}>
  <h2>Admin key</h2>
  <p class="muted">
    Editing boards is locked on this server. Enter the <code>ADMIN_KEY</code> from its
    <code>.env</code> file. This browser will remember it.
  </p>
  <label>
    Key
    <input type="password" bind:value={key} autocomplete="current-password" required />
  </label>
  <button class="primary" type="submit" disabled={checking}>{checking ? "Checking…" : "Unlock"}</button>
  {#if error}<p class="error">{error}</p>{/if}
</form>

<style>
  .prompt {
    max-width: 420px;
    margin: 3rem auto;
    display: grid;
    gap: 0.9rem;
  }
  .prompt p {
    margin: 0;
  }
</style>
