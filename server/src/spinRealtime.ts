import type { Server, Socket } from "socket.io";
import { z } from "zod";
import { GameError } from "./game.js";
import * as spin from "./spin.js";
import type { Ack } from "./types.js";

/**
 * Socket events for Spin & Solve. Same server as the trivia game, separate
 * rooms and "spin:" event names. Host, big screen and players each get their
 * own view; only the host sees the answer before it's solved.
 */

type SpinSocketData = { spinCode?: string; spinRole?: spin.SpinRole; spinPlayerId?: string };

const code = z.string().trim().toUpperCase().length(4);
const room = (c: string, role: spin.SpinRole) => `spin:${c}:${role}`;

export function registerSpinRealtime(io: Server) {
  const broadcast = (g: spin.SpinGame) => {
    io.to(room(g.code, "host")).emit("spin:state", spin.spinView(g, "host"));
    io.to(room(g.code, "screen")).emit("spin:state", spin.spinView(g, "screen"));
    // Read the member list synchronously so updates go out in order.
    for (const id of io.sockets.adapter.rooms.get(room(g.code, "player")) ?? []) {
      const s = io.sockets.sockets.get(id);
      const playerId = (s?.data as SpinSocketData | undefined)?.spinPlayerId;
      if (s && playerId) s.emit("spin:state", spin.spinView(g, "player", playerId));
    }
  };

  /** When the wheel stops, apply the result and tell everyone. */
  const scheduleSpin = (g: spin.SpinGame, { seq, endsAt }: { seq: number; endsAt: number }) => {
    setTimeout(() => {
      if (spin.finishSpin(g, seq)) broadcast(g);
    }, endsAt - Date.now());
  };

  io.on("connection", (socket: Socket) => {
    const data = socket.data as SpinSocketData;

    const on = <T extends z.ZodTypeAny>(event: string, schema: T, handler: (input: z.infer<T>, ack: Ack) => Promise<void> | void) => {
      socket.on(event, async (...args: unknown[]) => {
        // The reply callback is last; with no data it's also first.
        const last = args[args.length - 1];
        const ack: Ack = typeof last === "function" ? (last as Ack) : () => {};
        const raw = typeof args[0] === "function" ? undefined : args[0];
        const parsed = schema.safeParse(raw ?? {});
        if (!parsed.success) return ack({ ok: false, error: "Invalid request" });
        try {
          await handler(parsed.data, ack);
        } catch (err) {
          if (err instanceof GameError) return ack({ ok: false, error: err.message });
          console.error(`[socket] ${event}`, err);
          ack({ ok: false, error: "Server error" });
        }
      });
    };

    const withGame = async (ack: Ack) => {
      const g = data.spinCode ? await spin.getSpinGame(data.spinCode) : null;
      if (!g) ack({ ok: false, error: "Join a game first" });
      return g;
    };

    const onHost = <T extends z.ZodTypeAny>(event: string, schema: T, handler: (g: spin.SpinGame, input: z.infer<T>) => Promise<void> | void) =>
      on(event, schema, async (input, ack) => {
        if (data.spinRole !== "host") return ack({ ok: false, error: "Not the host" });
        const g = await withGame(ack);
        if (!g) return;
        await handler(g, input);
        broadcast(g);
        ack({ ok: true });
      });

    const onPlayer = <T extends z.ZodTypeAny>(
      event: string,
      schema: T,
      handler: (g: spin.SpinGame, playerId: string, input: z.infer<T>) => unknown,
    ) =>
      on(event, schema, async (input, ack) => {
        if (data.spinRole !== "player" || !data.spinPlayerId) return ack({ ok: false, error: "Join a game first" });
        const g = await withGame(ack);
        if (!g) return;
        const result = await handler(g, data.spinPlayerId, input);
        broadcast(g);
        ack({ ok: true, result: result ?? null });
      });

    // ---- joining
    on("spin:host:join", z.object({ code, hostKey: z.string().min(1) }), async ({ code, hostKey }, ack) => {
      const g = await spin.getSpinGame(code);
      if (!g || !spin.verifySpinHost(g, hostKey)) return ack({ ok: false, error: "Invalid game code or host key" });
      Object.assign(data, { spinCode: code, spinRole: "host" });
      await socket.join(room(code, "host"));
      ack({ ok: true });
      socket.emit("spin:state", spin.spinView(g, "host"));
    });

    on("spin:screen:join", z.object({ code }), async ({ code }, ack) => {
      const g = await spin.getSpinGame(code);
      if (!g) return ack({ ok: false, error: "No game with that code" });
      Object.assign(data, { spinCode: code, spinRole: "screen" });
      await socket.join(room(code, "screen"));
      ack({ ok: true });
      socket.emit("spin:state", spin.spinView(g, "screen"));
    });

    on(
      "spin:player:join",
      z.object({ code, name: z.string().trim().min(1).max(24), playerId: z.string().uuid().optional() }),
      async ({ code, name, playerId }, ack) => {
        const g = await spin.getSpinGame(code);
        if (!g) return ack({ ok: false, error: "No game with that code" });
        const player = await spin.joinSpinPlayer(g, name, playerId);
        Object.assign(data, { spinCode: code, spinRole: "player", spinPlayerId: player.id });
        await socket.join(room(code, "player"));
        ack({ ok: true, playerId: player.id, name: player.name });
        broadcast(g);
      },
    );

    // ---- players
    // Players only choose an action; letters and answers are said out loud and entered by the host.
    onPlayer("spin:spin", z.object({}), (g, id) => scheduleSpin(g, spin.spinWheel(g, id)));
    onPlayer("spin:buy-vowel", z.object({}), (g, id) => spin.requestVowel(g, id));
    onPlayer("spin:solve", z.object({}), (g, id) => spin.requestSolve(g, id));
    onPlayer("spin:set-team", z.object({ teamId: z.string() }), (g, id, { teamId }) => spin.spinSetPlayerTeam(g, id, teamId));
    onPlayer("spin:create-team", z.object({ name: z.string().trim().min(1).max(30) }), (g, id, { name }) =>
      spin.spinCreateTeamAndJoin(g, id, name),
    );

    // ---- host
    onHost("spin:start", z.object({}), (g) => spin.startSpinGame(g));
    onHost("spin:next", z.object({}), (g) => spin.nextRound(g));
    onHost("spin:reveal", z.object({}), (g) => spin.revealPuzzle(g));
    onHost("spin:skip-turn", z.object({}), (g) => spin.skipTurn(g));
    onHost("spin:accept-solve", z.object({}), (g) => spin.hostAcceptSolve(g));
    onHost("spin:letter", z.object({ letter: z.string().length(1) }), (g, { letter }) => spin.hostLetter(g, letter));
    onHost("spin:solve-result", z.object({ correct: z.boolean() }), (g, { correct }) => spin.hostSolveResult(g, correct));
    onHost("spin:cancel", z.object({}), (g) => spin.hostCancel(g));
    onHost("spin:adjust", z.object({ contestantId: z.string(), delta: z.number().int().min(-100_000).max(100_000) }), (g, { contestantId, delta }) =>
      spin.adjustTotal(g, contestantId, delta),
    );
    // Teams (same rules as Trivia Grid: mode and teams lock when the game starts)
    onHost("spin:mode", z.object({ mode: z.enum(["single", "teams"]) }), (g, { mode }) => spin.setSpinMode(g, mode));
    onHost("spin:team-add", z.object({ name: z.string().trim().min(1).max(30).optional() }), (g, { name }) => spin.spinCreateTeam(g, name));
    onHost("spin:team-rename", z.object({ teamId: z.string(), name: z.string().trim().min(1).max(30) }), (g, { teamId, name }) =>
      spin.spinRenameTeam(g, teamId, name),
    );
    onHost("spin:team-remove", z.object({ teamId: z.string() }), (g, { teamId }) => spin.spinRemoveTeam(g, teamId));
    onHost("spin:team-assign", z.object({ playerId: z.string(), teamId: z.string() }), (g, { playerId, teamId }) =>
      spin.spinSetPlayerTeam(g, playerId, teamId),
    );
    onHost("spin:theme", z.object({ theme: z.string().max(40) }), (g, { theme }) => spin.setSpinTheme(g, theme));

    socket.on("disconnect", async () => {
      if (data.spinRole !== "player" || !data.spinCode || !data.spinPlayerId) return;
      const g = await spin.getSpinGame(data.spinCode);
      if (!g) return;
      const sockets = await io.in(room(data.spinCode, "player")).fetchSockets();
      if (!sockets.some((s) => (s.data as SpinSocketData).spinPlayerId === data.spinPlayerId)) {
        spin.setSpinConnected(g, data.spinPlayerId, false);
        broadcast(g);
      }
    });
  });
}
