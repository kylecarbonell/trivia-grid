import type { Server, Socket } from "socket.io";
import { z } from "zod";
import { GameError } from "./game.js";
import * as survey from "./survey.js";
import type { Ack } from "./types.js";

/**
 * Socket events for Top Answers ("survey:" names, own rooms). Host, big screen
 * and players each get their own view; only the host sees hidden answers.
 */

type SurveySocketData = { surveyCode?: string; surveyRole?: survey.SurveyRole; surveyPlayerId?: string };

const code = z.string().trim().toUpperCase().length(4);
const room = (c: string, role: survey.SurveyRole) => `survey:${c}:${role}`;

export function registerSurveyRealtime(io: Server) {
  const broadcast = (g: survey.SurveyGame) => {
    io.to(room(g.code, "host")).emit("survey:state", survey.surveyView(g, "host"));
    io.to(room(g.code, "screen")).emit("survey:state", survey.surveyView(g, "screen"));
    for (const id of io.sockets.adapter.rooms.get(room(g.code, "player")) ?? []) {
      const s = io.sockets.sockets.get(id);
      const playerId = (s?.data as SurveySocketData | undefined)?.surveyPlayerId;
      if (s && playerId) s.emit("survey:state", survey.surveyView(g, "player", playerId));
    }
  };

  /** Open the buzzers when the read-the-question lock ends. */
  const scheduleLock = (g: survey.SurveyGame, until: number | null) => {
    if (until === null) return;
    setTimeout(() => {
      if (survey.releaseSurveyLock(g, until)) broadcast(g);
    }, until - Date.now());
  };
  /** Show "time's up" when the answer timer runs out. */
  const scheduleTimer = (g: survey.SurveyGame, endsAt: number | null) => {
    if (endsAt === null) return;
    setTimeout(() => {
      if (survey.expireSurveyTimer(g, endsAt)) broadcast(g);
    }, endsAt - Date.now());
  };

  io.on("connection", (socket: Socket) => {
    const data = socket.data as SurveySocketData;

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
      const g = data.surveyCode ? await survey.getSurveyGame(data.surveyCode) : null;
      if (!g) ack({ ok: false, error: "Join a game first" });
      return g;
    };

    const onHost = <T extends z.ZodTypeAny>(event: string, schema: T, handler: (g: survey.SurveyGame, input: z.infer<T>) => Promise<void> | void) =>
      on(event, schema, async (input, ack) => {
        if (data.surveyRole !== "host") return ack({ ok: false, error: "Not the host" });
        const g = await withGame(ack);
        if (!g) return;
        await handler(g, input);
        broadcast(g);
        ack({ ok: true });
      });

    const onPlayer = <T extends z.ZodTypeAny>(
      event: string,
      schema: T,
      handler: (g: survey.SurveyGame, playerId: string, input: z.infer<T>) => unknown,
    ) =>
      on(event, schema, async (input, ack) => {
        if (data.surveyRole !== "player" || !data.surveyPlayerId) return ack({ ok: false, error: "Join a game first" });
        const g = await withGame(ack);
        if (!g) return;
        const result = await handler(g, data.surveyPlayerId, input);
        broadcast(g);
        ack({ ok: true, result: result ?? null });
      });

    // ---- joining
    on("survey:host:join", z.object({ code, hostKey: z.string().min(1) }), async ({ code, hostKey }, ack) => {
      const g = await survey.getSurveyGame(code);
      if (!g || !survey.verifySurveyHost(g, hostKey)) return ack({ ok: false, error: "Invalid game code or host key" });
      Object.assign(data, { surveyCode: code, surveyRole: "host" });
      await socket.join(room(code, "host"));
      ack({ ok: true });
      socket.emit("survey:state", survey.surveyView(g, "host"));
    });

    on("survey:screen:join", z.object({ code }), async ({ code }, ack) => {
      const g = await survey.getSurveyGame(code);
      if (!g) return ack({ ok: false, error: "No game with that code" });
      Object.assign(data, { surveyCode: code, surveyRole: "screen" });
      await socket.join(room(code, "screen"));
      ack({ ok: true });
      socket.emit("survey:state", survey.surveyView(g, "screen"));
    });

    on(
      "survey:player:join",
      z.object({ code, name: z.string().trim().min(1).max(24), playerId: z.string().uuid().optional() }),
      async ({ code, name, playerId }, ack) => {
        const g = await survey.getSurveyGame(code);
        if (!g) return ack({ ok: false, error: "No game with that code" });
        const player = await survey.joinSurveyPlayer(g, name, playerId);
        Object.assign(data, { surveyCode: code, surveyRole: "player", surveyPlayerId: player.id });
        await socket.join(room(code, "player"));
        ack({ ok: true, playerId: player.id, name: player.name });
        broadcast(g);
      },
    );

    // ---- players: buzz, and play or pass after winning the face-off
    onPlayer("survey:buzz", z.object({}), (g, id) => survey.surveyBuzz(g, id));
    onPlayer("survey:decide", z.object({ play: z.boolean() }), (g, id, { play }) => scheduleTimer(g, survey.playerDecide(g, id, play)));
    onPlayer("survey:set-team", z.object({ teamId: z.string() }), (g, id, { teamId }) => survey.surveySetPlayerTeam(g, id, teamId));
    onPlayer("survey:create-team", z.object({ name: z.string().trim().min(1).max(30) }), (g, id, { name }) =>
      survey.surveyCreateTeamAndJoin(g, id, name),
    );

    // ---- host: flow
    onHost("survey:start", z.object({}), async (g) => scheduleLock(g, await survey.startSurveyGame(g)));
    onHost("survey:next", z.object({}), (g) => scheduleLock(g, survey.nextQuestion(g)));
    onHost("survey:open-buzzers", z.object({}), (g) => void survey.releaseSurveyLock(g));
    onHost("survey:answer", z.object({ index: z.number().int().min(0).max(20) }), (g, { index }) => scheduleTimer(g, survey.hostAnswer(g, index)));
    onHost("survey:strike", z.object({}), (g) => scheduleTimer(g, survey.hostStrike(g)));
    onHost("survey:decide", z.object({ play: z.boolean() }), (g, { play }) => scheduleTimer(g, survey.hostDecide(g, play)));
    onHost("survey:control", z.object({ contestantId: z.string() }), (g, { contestantId }) => survey.hostGiveControl(g, contestantId));
    onHost("survey:end", z.object({}), (g) => survey.endQuestion(g));
    onHost("survey:reveal-rest", z.object({}), (g) => survey.revealRest(g));
    onHost("survey:timer-start", z.object({}), (g) => scheduleTimer(g, survey.startSurveyTimer(g)));
    onHost("survey:timer-stop", z.object({}), (g) => survey.stopSurveyTimer(g));
    onHost("survey:adjust", z.object({ contestantId: z.string(), delta: z.number().int().min(-10_000).max(10_000) }), (g, { contestantId, delta }) =>
      survey.adjustSurveyScore(g, contestantId, delta),
    );
    onHost(
      "survey:options",
      z.object({
        theme: z.string().max(40).optional(),
        hideQuestions: z.boolean().optional(),
        timerSeconds: z.number().int().optional(),
        buzzDelaySeconds: z.number().int().optional(),
        rampUp: z.boolean().optional(),
      }),
      (g, changes) => survey.setSurveyOptions(g, changes),
    );
    // ---- host: bonus round
    const scheduleBonus = (g: survey.SurveyGame, endsAt: number | null) => {
      if (endsAt === null) return;
      setTimeout(() => {
        if (survey.expireBonusTimer(g, endsAt)) broadcast(g);
      }, endsAt - Date.now());
    };
    onHost("survey:bonus-start", z.object({}), (g) => survey.startBonus(g));
    onHost(
      "survey:bonus-setup",
      z.object({ contestantId: z.string().optional(), playerIds: z.tuple([z.string(), z.string()]).optional() }),
      (g, { contestantId, playerIds }) => survey.setupBonus(g, contestantId, playerIds),
    );
    onHost("survey:bonus-turn", z.object({}), (g) => scheduleBonus(g, survey.startBonusTurn(g)));
    onHost("survey:bonus-answer", z.object({ index: z.number().int().min(0).max(20).nullable() }), (g, { index }) => survey.bonusAnswer(g, index));
    onHost("survey:bonus-pass", z.object({}), (g) => survey.bonusPass(g));
    onHost("survey:bonus-end-turn", z.object({}), (g) => survey.bonusEndTurn(g));
    onHost("survey:bonus-reveal", z.object({}), (g) => survey.bonusReveal(g));
    onHost("survey:bonus-next-player", z.object({}), (g) => survey.bonusNextPlayer(g));
    // ---- host: teams (mode and the team list lock when the game starts)
    onHost("survey:mode", z.object({ mode: z.enum(["single", "teams"]) }), (g, { mode }) => survey.setSurveyMode(g, mode));
    onHost("survey:team-add", z.object({ name: z.string().trim().min(1).max(30).optional() }), (g, { name }) => survey.surveyCreateTeam(g, name));
    onHost("survey:team-rename", z.object({ teamId: z.string(), name: z.string().trim().min(1).max(30) }), (g, { teamId, name }) =>
      survey.surveyRenameTeam(g, teamId, name),
    );
    onHost("survey:team-remove", z.object({ teamId: z.string() }), (g, { teamId }) => survey.surveyRemoveTeam(g, teamId));
    onHost("survey:team-assign", z.object({ playerId: z.string(), teamId: z.string() }), (g, { playerId, teamId }) =>
      survey.surveySetPlayerTeam(g, playerId, teamId),
    );

    socket.on("disconnect", async () => {
      if (data.surveyRole !== "player" || !data.surveyCode || !data.surveyPlayerId) return;
      const g = await survey.getSurveyGame(data.surveyCode);
      if (!g) return;
      const sockets = await io.in(room(data.surveyCode, "player")).fetchSockets();
      if (!sockets.some((s) => (s.data as SurveySocketData).surveyPlayerId === data.surveyPlayerId)) {
        survey.setSurveyConnected(g, data.surveyPlayerId, false);
        broadcast(g);
      }
    });
  });
}
