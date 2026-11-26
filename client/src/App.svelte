<script lang="ts">
  import { route } from "./lib/router.svelte";
  import Home from "./views/Home.svelte";
  import Host from "./views/Host.svelte";
  import Play from "./views/Play.svelte";

  const match = $derived.by(() => {
    const m = route.path.match(/^\/(host|play)\/([A-Za-z]{4})\/?$/);
    return m ? { view: m[1] as "host" | "play", code: m[2].toUpperCase() } : null;
  });
</script>

{#if match?.view === "host"}
  {#key match.code}<Host code={match.code} />{/key}
{:else if match?.view === "play"}
  {#key match.code}<Play code={match.code} />{/key}
{:else}
  <Home />
{/if}
