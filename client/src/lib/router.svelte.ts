// Tiny history-API router: "/", "/host/:code", "/play/:code".

export const route = $state({ path: location.pathname });

export function navigate(to: string) {
  history.pushState({}, "", to);
  route.path = to;
}

window.addEventListener("popstate", () => {
  route.path = location.pathname;
});
