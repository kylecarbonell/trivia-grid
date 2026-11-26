import { io, type Socket } from "socket.io-client";
import type { GameView } from "./types";

export type AckResult = { ok: true; [k: string]: unknown } | { ok: false; error: string };

export type GameSocket = {
  socket: Socket;
  call: (event: string, payload?: object) => Promise<AckResult>;
  close: () => void;
};

/**
 * Open a connection to the game server. `onConnect` runs on the first
 * connect and on every reconnect, so callers re-join there.
 */
export function connectGame(opts: {
  onConnect: (call: GameSocket["call"]) => void;
  onState: (view: GameView) => void;
  onDisconnect?: () => void;
}): GameSocket {
  const socket = io();

  const call: GameSocket["call"] = async (event, payload = {}) => {
    try {
      return (await socket.timeout(5000).emitWithAck(event, payload)) as AckResult;
    } catch {
      return { ok: false, error: "The server didn't respond. Check your connection." };
    }
  };

  socket.on("connect", () => opts.onConnect(call));
  socket.on("state", opts.onState);
  socket.on("disconnect", () => opts.onDisconnect?.());

  return { socket, call, close: () => socket.disconnect() };
}
