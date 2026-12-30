/** Starts the program on Node, Bun and Deno: `node main.ts`, `bun main.ts`, `deno run main.ts`. */
import { Config, Effect } from "effect";
import type { Address } from "@ethect/core";
import { program } from "./program.ts";

const setup = Config.all({
  http: Config.String("HTTP"),
  webSocket: Config.String("WEB_SOCKET"),
  token: Config.String("TOKEN").pipe(Config.map((token) => token as Address.Address)),
  key: Config.Redacted("PRIVATE_KEY"),
});

console.log(JSON.stringify(await Effect.runPromise(Effect.flatMap(setup, program))));
