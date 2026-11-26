// Calls to the board-authoring API. When the server has ADMIN_KEY set, these
// need the key; it's remembered in this browser after the first entry.

const STORAGE_KEY = "trivia-grid:adminKey";

export class NeedsAdminKey extends Error {
  constructor() {
    super("Admin key required");
  }
}

export function getAdminKey(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setAdminKey(key: string) {
  try {
    localStorage.setItem(STORAGE_KEY, key);
  } catch {
    /* private mode: key lasts only for this page */
  }
}

export async function adminFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "x-admin-key": getAdminKey(),
      ...init.headers,
    },
  });
  if (res.status === 401) throw new NeedsAdminKey();
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as T;
}
