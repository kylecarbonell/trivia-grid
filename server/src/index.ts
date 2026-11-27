import { existsSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { Server } from "socket.io";
import { api } from "./api.js";
import { pool } from "./db.js";
import { migrate } from "./migrate.js";
import { registerRealtime } from "./realtime.js";
import { registerSpinRealtime } from "./spinRealtime.js";
import { registerSurveyRealtime } from "./surveyRealtime.js";

await migrate();

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = process.env.CLIENT_DIR ?? path.resolve(here, "../../client/dist");
const port = Number(process.env.PORT ?? 3000);

const app = express();
app.use(express.json({ limit: "256kb" }));
app.use("/api", api);

// In production the same server hosts both UIs (/host/:code and /play/:code).
if (existsSync(clientDir)) {
  app.use(express.static(clientDir));
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api") || req.path.startsWith("/socket.io")) {
      return next();
    }
    res.sendFile(path.join(clientDir, "index.html"));
  });
}

const server = createServer(app);
const io = new Server(server);
registerRealtime(io);
registerSpinRealtime(io);
registerSurveyRealtime(io);

server.listen(port, () => {
  console.log(`Trivia Grid listening on http://localhost:${port}`);
});

const shutdown = () => {
  io.close();
  server.close(() => pool.end().then(() => process.exit(0)));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
