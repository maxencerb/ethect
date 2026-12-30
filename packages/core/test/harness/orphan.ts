// Run as its own process by `anvilNode.anvil.test.ts`: starts an anvil, says where it
// is, and then does nothing, so that the test can kill it without warning.
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { AnvilNode } from "../../src/testing.ts";

const program = Effect.gen(function* () {
  const node = yield* AnvilNode.AnvilNode;
  console.log(JSON.stringify(node));
  return yield* Effect.never;
});

void Effect.runPromise(
  program.pipe(Effect.provide(AnvilNode.layer().pipe(Layer.provide(NodeServices.layer)))),
);

// Its own safeguard, since nothing stops this process otherwise: it goes when
// the test that started it does, which closes its stdin.
process.stdin.resume().on("end", () => process.exit());
