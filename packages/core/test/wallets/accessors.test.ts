import { assert, describe, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { Connection, Wallets } from "../../src/index.ts";
import { todo } from "../../src/internal/todo.ts";

const wallet = (id: string): Wallets.Wallet => ({ id, name: id, provider: todo("provider") });
const metamask = wallet("io.metamask");
const rabby = wallet("io.rabby");

const connected: Connection.State = { status: "connecting", wallet: "io.metamask" };

describe("Wallets", () => {
  const known = Effect.provideService(
    Wallets.Wallets,
    Wallets.Wallets.of({
      get: Effect.succeed([metamask, rabby]),
      changes: Stream.make([metamask], [metamask, rabby]),
    }),
  );

  it.effect("get is the list of the service in context", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* known(Wallets.get), [metamask, rabby]);
    }),
  );

  it.effect("changes is its stream", () =>
    Effect.gen(function* () {
      const lists = yield* known(Stream.runCollect(Wallets.changes));
      assert.deepStrictEqual(lists, [[metamask], [metamask, rabby]]);
    }),
  );
});

describe("Connection", () => {
  const state = Effect.provideService(
    Connection.Connection,
    Connection.Connection.of({
      get: Effect.succeed(connected),
      changes: Stream.make({ status: "disconnected" }, connected),
    }),
  );

  it.effect("get is the state of the service in context", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* state(Connection.get), connected);
    }),
  );

  it.effect("changes is its stream", () =>
    Effect.gen(function* () {
      const states = yield* state(Stream.runCollect(Connection.changes));
      assert.deepStrictEqual(states, [{ status: "disconnected" }, connected]);
    }),
  );
});
