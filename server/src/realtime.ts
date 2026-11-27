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
const teamName = z.string().trim().min(1).max(30);

const hostRoom = (c: string) => `game:${c}:host`;
const playerRoom = (c: string) => `game:${c}:players`;
const screenRoom = (c: string) => `game:${c}:screen`;

/**
 * Host and players share one Socket.IO server but sit in separate rooms, so
 * each side gets its own view of the game (players never see answers early).
 * Each player's view is personalised: it says which side they're on and shows
 * their own side's final round entries.
 */
export function registerRealtime(io: Server) {
  const broadcast = (g: game.GameState) => {
    io.to(hostRoom(g.code)).emit("state", game.viewFor(g, "host"));
    io.to(screenRoom(g.code)).emit("state", game.viewFor(g, "screen"));
    // The room's member list is read synchronously so updates go out in order.
    const ids = io.sockets.adapter.rooms.get(playerRoom(g.code)) ?? new Set<string>();
    const views = new Map<string, ReturnType<typeof game.viewFor>>();
    for (const id of ids) {
      const socket = io.sockets.sockets.get(id);
      const playerId = (socket?.data as SocketData | undefined)?.playerId;
      if (!socket || !playerId) continue;
      let view = views.get(playerId);
      if (!view) {
        view = game.viewFor(g, "player", playerId);
        views.set(playerId, view);
      }
      socket.emit("state", view);
    }
  };

  /**
   * When a clue timer runs out, close the buzzers and tell everyone. Ignored if
   * the timer was stopped or restarted in the meantime (expireTimer checks).
   */
  const scheduleTimer = (g: game.GameState, endsAt: number) => {
    setTimeout(() => {
      if (game.expireTimer(g, endsAt)) broadcast(g);
    }, endsAt - Date.now());
  };

  io.on("connection", (socket: Socket) => {
    const data = socket.data as SocketData;

    /** Wrap a handler with validation and error-to-ack mapping. */
    const on = <T extends z.ZodTypeAny>(
      event: string,
      schema: T,
      handler: (input: z.infer<T>, ack: Ack) => Promise<void> | void,
    ) => {
      socket.on(event, async (...args: unknown[]) => {
        // emit(event, data, ack) puts the reply callback last; emit(event, ack)
        // with no data puts it first. Take the callback from wherever it is,
        // so a client that sends no data still gets an answer.
        const last = args[args.length - 1];
        const ack: Ack = typeof last === "function" ? (last as Ack) : () => {};
        const raw = typeof args[0] === "function" ? undefined : args[0];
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

    /** Host-only actions: require a verified host socket, then broadcast. */
    const onHost = <T extends z.ZodTypeAny>(
      event: string,
      schema: T,
      handler: (g: game.GameState, input: z.infer<T>) => Promise<void> | void,
    ) =>
      on(event, schema, async (input, ack) => {
        if (data.role !== "host" || !data.code) return ack({ ok: false, error: "Not the host" });
        const g = await game.getGame(data.code);
        if (!g) return ack({ ok: false, error: "Game not found" });
        await handler(g, input);
        broadcast(g);
        ack({ ok: true });
      });

    /** Player-only actions: require a joined player socket, then broadcast. */
    const onPlayer = <T extends z.ZodTypeAny>(
      event: string,
      schema: T,
      handler: (g: game.GameState, playerId: string, input: z.infer<T>) => Promise<void> | void,
    ) =>
      on(event, schema, async (input, ack) => {
        if (data.role !== "player" || !data.code || !data.playerId) return ack({ ok: false, error: "Join a game first" });
        const g = await game.getGame(data.code);
        if (!g) return ack({ ok: false, error: "Game not found" });
        await handler(g, data.playerId, input);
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

    // The big screen needs only the game code: it shows what players may see
    // (never an answer before it's revealed), plus the question text.
    on("screen:join", z.object({ code }), async ({ code }, ack) => {
      const g = await game.getGame(code);
      if (!g) return ack({ ok: false, error: "No game with that code" });
      Object.assign(data, { code, role: "screen" });
      await socket.join(screenRoom(code));
      ack({ ok: true });
      socket.emit("state", game.viewFor(g, "screen"));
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

    // ---- players
    on("player:buzz", z.object({}), async (_input, ack) => {
      if (data.role !== "player" || !data.code || !data.playerId) return ack({ ok: false, error: "Join a game first" });
      const g = await game.getGame(data.code);
      if (!g) return ack({ ok: false, error: "Game not found" });
      const accepted = game.buzz(g, data.playerId);
      if (accepted) broadcast(g);
      ack({ ok: true, accepted });
    });
    onPlayer("player:set-team", z.object({ teamId: z.string() }), (g, id, { teamId }) =>
      game.setPlayerTeam(g, id, teamId),
    );
    onPlayer("player:create-team", z.object({ name: teamName }), (g, id, { name }) =>
      game.createTeamAndJoin(g, id, name),
    );
    onPlayer("player:final-wager", z.object({ amount: z.number().int().min(0).max(10_000_000) }), (g, id, { amount }) =>
      game.submitWager(g, id, amount),
    );
    onPlayer("player:final-answer", z.object({ response: z.string().max(200) }), (g, id, { response }) =>
      game.submitFinalResponse(g, id, response),
    );

    // ---- host: lobby
    onHost("host:start-game", z.object({}), (g) => game.startGame(g));

    // ---- host: clues and scores
    onHost("host:open", z.object({ clueId: z.number().int() }), (g, { clueId }) => {
      const until = game.openClue(g, clueId);
      // Open the buzzers when the read-the-clue delay is over.
      if (until !== null) {
        setTimeout(() => {
          if (game.releaseBuzzLock(g, until)) broadcast(g);
        }, until - Date.now());
      }
    });
    onHost("host:open-buzzers", z.object({}), (g) => {
      game.releaseBuzzLock(g);
    });
    onHost("host:judge", z.object({ correct: z.boolean() }), (g, { correct }) => {
      const endsAt = game.judge(g, correct);
      if (endsAt !== null) scheduleTimer(g, endsAt);
    });
    onHost("host:reveal", z.object({}), (g) => game.revealAnswer(g));
    onHost("host:close", z.object({}), (g) => game.closeClue(g));
    onHost("host:reset", z.object({}), (g) => game.resetBoard(g));
    onHost(
      "host:adjust",
      z.object({ contestantId: z.string(), delta: z.number().int().min(-100_000).max(100_000) }),
      (g, { contestantId, delta }) => game.adjustScore(g, contestantId, delta),
    );

    // ---- host: clue timer and options
    onHost("host:timer-start", z.object({}), (g) => scheduleTimer(g, game.startTimer(g)));
    onHost("host:timer-stop", z.object({}), (g) => game.stopTimer(g));
    onHost(
      "host:set-options",
      z.object({
        hideQuestions: z.boolean().optional(),
        timerSeconds: z.number().int().optional(),
        buzzDelaySeconds: z.number().int().optional(),
        theme: z.string().max(40).optional(),
      }),
      (g, changes) => game.setOptions(g, changes),
    );

    // ---- host: mode and teams
    onHost("host:set-mode", z.object({ mode: z.enum(["single", "teams"]) }), (g, { mode }) => game.setMode(g, mode));
    onHost("host:team-add", z.object({ name: teamName.optional() }), (g, { name }) => game.createTeam(g, name));
    onHost("host:team-rename", z.object({ teamId: z.string(), name: teamName }), (g, { teamId, name }) =>
      game.renameTeam(g, teamId, name),
    );
    onHost("host:team-remove", z.object({ teamId: z.string() }), (g, { teamId }) => game.removeTeam(g, teamId));
    onHost("host:team-assign", z.object({ playerId: z.string(), teamId: z.string() }), (g, { playerId, teamId }) =>
      game.setPlayerTeam(g, playerId, teamId),
    );

    // ---- host: final round
    const contestant = z.object({ contestantId: z.string() });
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
    onHost("host:final-reveal", contestant, (g, { contestantId }) => game.revealFinalResponse(g, contestantId));
    onHost("host:final-judge", contestant.extend({ correct: z.boolean() }), (g, { contestantId, correct }) =>
      game.judgeFinal(g, contestantId, correct),
    );
    onHost("host:final-finish", z.object({}), (g) => game.finishFinal(g));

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
