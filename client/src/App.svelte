<script lang="ts">
  import { route } from "./lib/router.svelte";
  import BoardEditor from "./views/BoardEditor.svelte";
  import Boards from "./views/Boards.svelte";
  import Home from "./views/Home.svelte";
  import Host from "./views/Host.svelte";
  import Play from "./views/Play.svelte";
  import Screen from "./views/Screen.svelte";
  import PuzzleSetEditor from "./views/spin/PuzzleSetEditor.svelte";
  import PuzzleSets from "./views/spin/PuzzleSets.svelte";
  import SpinHost from "./views/spin/SpinHost.svelte";
  import SpinPlay from "./views/spin/SpinPlay.svelte";
  import SpinScreen from "./views/spin/SpinScreen.svelte";
  import SurveyHost from "./views/survey/SurveyHost.svelte";
  import SurveyPlay from "./views/survey/SurveyPlay.svelte";
  import SurveyScreen from "./views/survey/SurveyScreen.svelte";
  import SurveySetEditor from "./views/survey/SurveySetEditor.svelte";
  import SurveySets from "./views/survey/SurveySets.svelte";

  const match = $derived.by(() => {
    const m = route.path.match(/^\/(host|play|screen)\/([A-Za-z]{4})\/?$/);
    return m ? { view: m[1] as "host" | "play" | "screen", code: m[2].toUpperCase() } : null;
  });
  // Spin & Solve puzzle editor at /spin/sets (game pages are matched below).
  const spinRoute = $derived.by(() => {
    if (/^\/spin\/sets\/?$/.test(route.path)) return { view: "sets" as const };
    if (/^\/spin\/sets\/new\/?$/.test(route.path)) return { view: "set" as const, id: undefined };
    const s = route.path.match(/^\/spin\/sets\/(\d+)\/?$/);
    return s ? { view: "set" as const, id: Number(s[1]) } : null;
  });
  // TypeScript widens the union above (code?: undefined on the other shapes), so match the game pages on their own.
  const spinGame = $derived.by(() => {
    const m = route.path.match(/^\/spin\/(host|play|screen)\/([A-Za-z]{4})\/?$/);
    return m ? { view: m[1] as "host" | "play" | "screen", code: m[2].toUpperCase() } : null;
  });
  // Top Answers: game pages and the survey set editor.
  const surveyGame = $derived.by(() => {
    const m = route.path.match(/^\/survey\/(host|play|screen)\/([A-Za-z]{4})\/?$/);
    return m ? { view: m[1] as "host" | "play" | "screen", code: m[2].toUpperCase() } : null;
  });
  const surveyRoute = $derived.by(() => {
    if (/^\/survey\/sets\/?$/.test(route.path)) return { view: "sets" as const, id: undefined };
    if (/^\/survey\/sets\/new\/?$/.test(route.path)) return { view: "set" as const, id: undefined };
    const s = route.path.match(/^\/survey\/sets\/(\d+)\/?$/);
    return s ? { view: "set" as const, id: Number(s[1]) } : null;
  });
  const boardRoute = $derived.by(() => {
    if (/^\/boards\/?$/.test(route.path)) return { view: "list" as const };
    if (/^\/boards\/new\/?$/.test(route.path)) return { view: "edit" as const, id: undefined };
    const m = route.path.match(/^\/boards\/(\d+)\/?$/);
    return m ? { view: "edit" as const, id: Number(m[1]) } : null;
  });
</script>

{#if surveyGame}
  {#key surveyGame.code}
    {#if surveyGame.view === "host"}<SurveyHost code={surveyGame.code} />
    {:else if surveyGame.view === "play"}<SurveyPlay code={surveyGame.code} />
    {:else}<SurveyScreen code={surveyGame.code} />{/if}
  {/key}
{:else if surveyRoute?.view === "sets"}
  <SurveySets />
{:else if surveyRoute?.view === "set"}
  {#key surveyRoute.id ?? "new"}<SurveySetEditor id={surveyRoute.id} />{/key}
{:else if spinGame}
  {#key spinGame.code}
    {#if spinGame.view === "host"}<SpinHost code={spinGame.code} />
    {:else if spinGame.view === "play"}<SpinPlay code={spinGame.code} />
    {:else}<SpinScreen code={spinGame.code} />{/if}
  {/key}
{:else if spinRoute?.view === "sets"}
  <PuzzleSets />
{:else if spinRoute?.view === "set"}
  {#key spinRoute.id ?? "new"}<PuzzleSetEditor id={spinRoute.id} />{/key}
{:else if boardRoute?.view === "list"}
  <Boards />
{:else if boardRoute?.view === "edit"}
  {#key boardRoute.id ?? "new"}<BoardEditor id={boardRoute.id} />{/key}
{:else if match?.view === "host"}
  {#key match.code}<Host code={match.code} />{/key}
{:else if match?.view === "play"}
  {#key match.code}<Play code={match.code} />{/key}
{:else if match?.view === "screen"}
  {#key match.code}<Screen code={match.code} />{/key}
{:else}
  <Home />
{/if}
