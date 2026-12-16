import { assert, describe, it } from "@effect/vitest";
import { Cause, Context, Effect, Exit } from "effect";
import { type Address, Call, Transport } from "../../src/index.ts";
import { READER } from "../../src/call/key.ts";
import { echo, TOKEN } from "./reads.ts";

/** A reader that answers every read with `found`, and keeps the calls it was given. */
const recording = () => {
  const given: Array<unknown> = [];
  const reader = {
    read: (call: unknown) => {
      given.push(call);
      return Effect.succeed("found");
    },
    call: () => Effect.die("a lookup test reads with `read` alone"),
  } as unknown as Call.Reader;
  return { reader, given };
};

/** A transport that is never asked: the reader of these tests answers alone. */
const noNode = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.provideService(effect, Transport.Transport, {} as never);

/** Services of no meaning, to make a context as wide as a program's. */
const others = Array.from({ length: 24 }, (_, index) =>
  Context.Service<{ readonly index: number }>(`test/lookup/Other${index}`),
);

/** The read with every one of them provided around it, one `provideService` each. */
const amongOthers = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  others.reduce<Effect.Effect<A, E, any>>(
    (inner, service, index) => Effect.provideService(inner, service, { index }),
    effect,
  );

/** What a program died with, or `undefined` when it did not die. */
const diedWith = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit) && Cause.hasDies(exit.cause) ? Cause.squash(exit.cause) : undefined;

describe("a read finds its reader", () => {
  it.effect("in a context of the reader alone", () =>
    Effect.gen(function* () {
      const { reader, given } = recording();
      const read = echo(1n).at(TOKEN);
      const answer = yield* noNode(Effect.provideService(read, Call.Reader, reader));
      assert.strictEqual(answer as unknown, "found");
      // it is given the read itself: its address and data
      assert.deepStrictEqual(given, [read]);
    }),
  );

  it.effect("under many services, piped options and a span, read again and again", () =>
    Effect.gen(function* () {
      const { reader, given } = recording();
      const read = echo(1n).at(TOKEN);
      // more reads than services: a context Effect flattens after enough lookups is read too
      const program = Effect.forEach(Array.from({ length: 64 }), () =>
        read.pipe(
          Call.block(1n),
          Effect.withSpan("a read"),
          Call.from(`0x${"a1".repeat(20)}` as Address.Address),
          noNode,
        ),
      ).pipe(Effect.withSpan("the program"));
      const answers: ReadonlyArray<unknown> = yield* amongOthers(
        Effect.provideService(amongOthers(program), Call.Reader, reader),
      );
      assert.lengthOf(answers, 64);
      assert.isTrue(answers.every((answer) => answer === "found"));
      assert.lengthOf(given, 64);
    }),
  );

  it.effect("the innermost one, when several are given", () =>
    Effect.gen(function* () {
      const outer = recording();
      const inner = recording();
      yield* echo(1n)
        .at(TOKEN)
        .pipe(
          Effect.provideService(Call.Reader, inner.reader),
          Effect.withSpan("between"),
          Effect.provideService(Call.Reader, outer.reader),
          noNode,
        );
      assert.lengthOf(inner.given, 1);
      assert.lengthOf(outer.given, 0);
    }),
  );
});

describe("a read with no reader", () => {
  it.effect("dies with Effect's own error for a missing service, which names the key", () =>
    Effect.gen(function* () {
      // only a program that silenced its types gets here: the read asks for `Call.Reader`
      const read = echo(1n).at(TOKEN) as Effect.Effect<bigint, unknown, Transport.Transport>;
      const exit = yield* Effect.exit(amongOthers(noNode(read)));
      const died = diedWith(exit);
      assert.isTrue(Context.isServiceNotFoundError(died), "not Effect's ServiceNotFoundError");
      assert.strictEqual((died as Context.ServiceNotFoundError).key, READER);
      assert.include((died as Error).message, READER);
      // the same words Effect has for the service, asked for where it is missing
      const missing = diedWith(
        yield* Effect.exit(Effect.service(Call.Reader) as unknown as Effect.Effect<unknown>),
      );
      assert.strictEqual((died as Error).message, (missing as Error).message);
    }),
  );
});

describe("what a read relies on in Effect", () => {
  // A read looks its reader up with `Context.getOrUndefined`, and with none runs `Call.Reader`
  // itself, an effect that dies when its service is missing. If an upgrade of Effect changes
  // either, this says which: src/contract/internal/bound.ts relies on both.
  it("Context.getOrUndefined gives the service in a flat and a layered context, or undefined", () => {
    const { reader } = recording();
    const flat = Context.make(Call.Reader, reader);
    const layered = Context.add(
      Context.make(Transport.Transport, {} as never),
      Call.Reader,
      reader,
    );
    for (const context of [flat, layered]) {
      assert.strictEqual(
        Context.getOrUndefined(context, Call.Reader),
        reader,
        "Context.getOrUndefined no longer finds a service: src/contract/internal/bound.ts uses it",
      );
    }
    assert.isUndefined(
      Context.getOrUndefined(Context.make(Transport.Transport, {} as never), Call.Reader),
      "Context.getOrUndefined no longer gives undefined for a missing service",
    );
    assert.strictEqual(Call.Reader.key, READER, "Call.Reader is no longer keyed by READER");
  });

  it("a service run as an effect where it is missing dies with a ServiceNotFoundError", () => {
    const exit = Effect.runSyncExit(Call.Reader as unknown as Effect.Effect<unknown>);
    const died = diedWith(exit);
    assert.isTrue(
      Context.isServiceNotFoundError(died),
      "a missing service no longer dies with Effect's ServiceNotFoundError: src/contract/internal/bound.ts relies on it",
    );
    assert.strictEqual((died as Context.ServiceNotFoundError).key, READER);
  });
});
