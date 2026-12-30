/** Starts the program on Cloudflare Workers, for each request. */
import { Effect, Redacted } from "effect";
import type { Address } from "@ethect/core";
import { program } from "./program.ts";

interface Env {
  readonly HTTP: string;
  readonly WEB_SOCKET: string;
  readonly TOKEN: Address.Address;
  readonly PRIVATE_KEY: string;
}

export default {
  fetch: async (_request: Request, env: Env) =>
    Response.json(
      await Effect.runPromise(
        program({
          http: env.HTTP,
          webSocket: env.WEB_SOCKET,
          token: env.TOKEN,
          key: Redacted.make(env.PRIVATE_KEY),
        }),
      ),
    ),
};
