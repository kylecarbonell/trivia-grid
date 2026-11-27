import QRCode from "qrcode";
import { onMount } from "svelte";

/**
 * The link (and QR code) players use to join a game. Prefers the server's
 * public address (tunnel or PUBLIC_URL) so it works from any network, and
 * re-checks it because a tunnel's address changes when it restarts.
 * Call from a component's <script> (it uses onMount and $effect).
 * `playPath` is the players' page: "/play" for Trivia Grid, "/spin/play" for Spin & Solve.
 */
export function createJoinLink(getCode: () => string, playPath = "/play", qrColors = { dark: "#0d1024", light: "#ffffff" }) {
  let publicOrigin = $state<string | null>(null);
  let qrSvg = $state("");
  const url = $derived(`${publicOrigin ?? location.origin}${playPath}/${getCode()}`);
  const isLocalOnly = $derived(!publicOrigin && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname));

  async function refresh() {
    try {
      const res = await fetch("/api/public-url");
      if (res.ok) publicOrigin = ((await res.json()) as { url: string | null }).url;
    } catch {
      /* keep the last known value */
    }
  }

  onMount(() => {
    refresh();
    const id = setInterval(refresh, 20_000);
    return () => clearInterval(id);
  });

  $effect(() => {
    let cancelled = false;
    QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: qrColors })
      .then((svg) => !cancelled && (qrSvg = svg))
      .catch(() => (qrSvg = ""));
    return () => {
      cancelled = true;
    };
  });

  return {
    get url() {
      return url;
    },
    get qrSvg() {
      return qrSvg;
    },
    get isLocalOnly() {
      return isLocalOnly;
    },
  };
}
