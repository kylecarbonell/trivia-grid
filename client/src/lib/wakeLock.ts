/**
 * Keep the display awake while a game page is open, so a laptop driving the TV
 * or a phone holding the buzzer doesn't dim or lock mid-game. Browsers drop the
 * lock whenever the tab is hidden, so it is re-requested when the tab comes back.
 * Returns a cleanup function (suitable as an onMount return value).
 * Silently does nothing where the Screen Wake Lock API is unavailable (e.g. plain http on a LAN IP).
 */
export function keepAwake(): () => void {
  if (!("wakeLock" in navigator)) return () => {};
  let lock: WakeLockSentinel | null = null;
  let stopped = false;

  async function request() {
    if (stopped || document.visibilityState !== "visible" || (lock && !lock.released)) return;
    try {
      lock = await navigator.wakeLock.request("screen");
    } catch {
      /* denied (battery saver, unfocused tab…); try again on the next visibility change */
    }
  }
  const onVisible = () => void request();

  request();
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", onVisible);
    lock?.release().catch(() => {});
  };
}
