import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

// In dev, Vite serves the UI on :5173 and proxies the API + websockets
// to the game server on :3000. In production the server serves dist/ itself.
export default defineConfig({
  plugins: [svelte()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3000",
      "/socket.io": { target: "http://localhost:3000", ws: true },
    },
  },
});
