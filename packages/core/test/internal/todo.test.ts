import { assert, describe, it } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Stream } from "effect";
import { todo, todoLayer, todoStream, todoSync } from "../../src/internal/todo.ts";

const message = "ethect: Tx.simulate is not implemented yet";

/** The message of the defect an exit died with. */
const defect = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "no defect";

describe("todo", () => {
  it.effect("dies with the name it was given", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(todo("Tx.simulate"));
      assert.isTrue(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
      assert.strictEqual(defect(exit), `Error: ${message}`);
    }),
  );

  it.effect("as a stream, dies when it is run", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(Stream.runDrain(todoStream("Tx.simulate")));
      assert.strictEqual(defect(exit), `Error: ${message}`);
    }),
  );

  it.effect("as a layer, dies when it is built", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(Layer.build(todoLayer("Tx.simulate")));
      assert.strictEqual(defect(exit), `Error: ${message}`);
    }),
  );

  it("as a plain function, throws", () => {
    assert.throws(() => todoSync("Tx.simulate"), message);
  });
});
