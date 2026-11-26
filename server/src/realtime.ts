import type { Server, Socket } from "socket.io";
import { z } from "zod";
import * as game from "./game.js";
import type { Ack, Role } from "./types.js";

type SocketData = { code?: string; role?: Role; playerId?: string };

const code = z.string().trim().toUpperCase().length(4);
const hostJoin = z.object({ code, hostKey: z.string().min(1) });
const playerJoin = z.object({
  code,
  name: z.string().trim().min(1).max(24),
  playerId: z.string().uuid().optional(),
});

const hostRoom = (c: string) => `game:${c}:host`;
const playerRoom = (c: string) => `game:${c}:players`;

/**
 * Host and players share one Socket.IO server but sit in separate rooms,
 * so each side gets its own view of the game (players never see answers early).
 */
export function registerRealtime(io: Server) {
  const broadcast = (g: game.GameState) => {
    io.to(hostRoom(g.code)).emit("state", game.viewFor(g, "host"));
    io.to(playerRoom(g.code)).emit("state", game.viewFor(g, "player"));
  };

  io.on("connection", (socket: Socket) => {
    const data = socket.data as SocketData;

    /** Wrap a handler with validation, error-to-ack mapping, and a broadcast. */
    const on = <T extends z.ZodTypeAny>(
      event: string,
      schema: T,
      handler: (input: z.infer<T>, ack: Ack) => Promise<void> | void,
    ) => {
      socket.on(event, async (raw: unknown, maybeAck?: unknown) => {
        const ack: Ack = typeof maybeAck === "function" ? (maybeAck as Ack) : () => {};
        const parsed = schema.safeParse(raw ?? {});
        if (!parsed.success) return ack({ ok: false, error: "Invalid request" });
        try {
          await handler(parsed.data, ack);
        } catch (err) {
          if (err instanceof game.GameError) return ack({ ok: false, error: err.message });
          console.error(`[socket] ${event}`, err);
          ack({ ok: false, error: "Server error" });
        }
      });
    };

    /** Host-only actions: require a verified host socket. */
    const onHost = <T extends z.ZodTypeAny>(
      event: string,
      schema: T,
      handler: (g: game.GameState, input: z.infer<T>) => void,
    ) =>
      on(event, schema, async (input, ack) => {
        if (data.role !== "host" || !data.code) return ack({ ok: false, error: "Not the host" });
        const g = await game.getGame(data.code);
        if (!g) return ack({ ok: false, error: "Game not found" });
        handler(g, input);
        broadcast(g);
        ack({ ok: true });
      });

    on("host:join", hostJoin, async ({ code, hostKey }, ack) => {
      const g = await game.getGame(code);
      if (!g || !game.verifyHost(g, hostKey)) return ack({ ok: false, error: "Invalid game code or host key" });
      Object.assign(data, { code, role: "host" });
      await socket.join(hostRoom(code));
      ack({ ok: true });
      socket.emit("state", game.viewFor(g, "host"));
    });

    on("player:join", playerJoin, async ({ code, name, playerId }, ack) => {
      const g = await game.getGame(code);
      if (!g) return ack({ ok: false, error: "No game with that code" });
      const player = await game.joinPlayer(g, name, playerId);
      Object.assign(data, { code, role: "player", playerId: player.id });
      await socket.join(playerRoom(code));
      ack({ ok: true, playerId: player.id, name: player.name });
      broadcast(g);
    });

    /** Player-only actions: require a joined player socket. */
    const onPlayer = <T extends z.ZodTypeAny>(
      event: string,
      schema: T,
      handler: (g: game.GameState, playerId: string, input: z.infer<T>) => void,
    ) =>
      on(event, schema, async (input, ack) => {
        if (data.role !== "player" || !data.code || !data.playerId) return ack({ ok: false, error: "Join a game first" });
        const g = await game.getGame(data.code);
        if (!g) return ack({ ok: false, error: "Game not found" });
        handler(g, data.playerId, input);
        broadcast(g);
        ack({ ok: true });
      });

    onPlayer("player:final-wager", z.object({ amount: z.number().int().min(0).max(10_000_000) }), (g, id, { amount }) =>
      game.submitWager(g, id, amount),
    );
    onPlayer("player:final-answer", z.object({ response: z.string().max(200) }), (g, id, { response }) =>
      game.submitFinalResponse(g, id, response),
    );

    on("player:buzz", z.object({}), async (_input, ack) => {
      if (data.role !== "player" || !data.code || !data.playerId) return ack({ ok: false, error: "Join a game first" });
      const g = await game.getGame(data.code);
      if (!g) return ack({ ok: false, error: "Game not found" });
      const accepted = game.buzz(g, data.playerId);
      if (accepted) broadcast(g);
      ack({ ok: true, accepted });
    });

    onHost("host:open", z.object({ clueId: z.number().int() }), (g, { clueId }) => game.openClue(g, clueId));
    onHost("host:judge", z.object({ correct: z.boolean() }), (g, { correct }) => game.judge(g, correct));
    onHost("host:reveal", z.object({}), (g) => game.revealAnswer(g));
    onHost("host:close", z.object({}), (g) => game.closeClue(g));
    onHost("host:reset", z.object({}), (g) => game.resetBoard(g));

    // Final round
    const playerId = z.object({ playerId: z.string() });
    onHost("host:final-start", z.object({}), (g) => game.startFinal(g));
    onHost("host:final-cancel", z.object({}), (g) => game.cancelFinal(g));
    onHost("host:final-question", z.object({}), (g) => {
      const deadline = game.revealFinalQuestion(g);
      // Lock answers when time runs out, unless the host already locked them
      // (or restarted the round) by then. The extra second matches the grace
      // period for answers that were sent just before the deadline.
      setTimeout(() => {
        if (g.final?.stage === "answer" && g.final.deadline === deadline) {
          game.lockFinalResponses(g);
          broadcast(g);
        }
      }, deadline - Date.now() + 1_000);
    });
    onHost("host:final-lock", z.object({}), (g) => game.lockFinalResponses(g));
    onHost("host:final-reveal", playerId, (g, { playerId }) => game.revealFinalResponse(g, playerId));
    onHost("host:final-judge", playerId.extend({ correct: z.boolean() }), (g, { playerId, correct }) =>
      game.judgeFinal(g, playerId, correct),
    );
    onHost("host:final-finish", z.object({}), (g) => game.finishFinal(g));
    onHost(
      "host:adjust",
      z.object({ playerId: z.string(), delta: z.number().int().min(-100_000).max(100_000) }),
      (g, { playerId, delta }) => game.adjustScore(g, playerId, delta),
    );

    socket.on("disconnect", async () => {
      if (data.role !== "player" || !data.code || !data.playerId) return;
      const g = await game.getGame(data.code);
      if (!g) return;
      // Only mark offline if this player has no other open tab.
      const sockets = await io.in(playerRoom(data.code)).fetchSockets();
      const stillHere = sockets.some((s) => (s.data as SocketData).playerId === data.playerId);
      if (!stillHere) {
        game.setConnected(g, data.playerId, false);
        broadcast(g);
      }
    });
  });
}
