import { assert, describe, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { type Address, Connection, Signer, Wallets } from "../../src/index.ts";
import { todo } from "../../src/internal/todo.ts";

const wallet = (id: string): Wallets.Wallet => ({ id, name: id, provider: todo("provider") });
const metamask = wallet("io.metamask");
const rabby = wallet("io.rabby");

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const connecting: Connection.State = { status: "connecting", wallet: "io.metamask" };
const connected: Connection.Connected = {
  status: "connected",
  wallet: "io.metamask",
  accounts: [alice],
  chainId: 1,
};
const refused = new Signer.Rejected({ message: "The user refused to switch to chain 10" });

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
  // A connection of your own is a service: every function of the module goes to it.
  const calls: Array<unknown> = [];
  const state = Effect.provideService(
    Connection.Connection,
    Connection.Connection.of({
      get: Effect.succeed(connecting),
      changes: Stream.make({ status: "disconnected" }, connecting),
      connect: (wallet) =>
        Effect.as(
          Effect.sync(() => calls.push(wallet)),
          connected,
        ),
      reconnect: Effect.succeed(connected),
      disconnect: Effect.sync(() => void calls.push("disconnect")),
      switchChain: (chain) => (chain === 10 ? Effect.fail(refused) : Effect.void),
      session: todo("session"),
    }),
  );

  it.effect("get is the state of the service in context", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* state(Connection.get), connecting);
    }),
  );

  it.effect("changes is its stream", () =>
    Effect.gen(function* () {
      const states = yield* state(Stream.runCollect(Connection.changes));
      assert.deepStrictEqual(states, [{ status: "disconnected" }, connecting]);
    }),
  );

  it.effect("connect, reconnect, disconnect and switchChain are its own", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* state(Connection.connect(rabby)), connected);
      assert.strictEqual(yield* state(Connection.reconnect), connected);
      yield* state(Connection.disconnect);
      assert.deepStrictEqual(calls, [rabby, "disconnect"]);
      yield* state(Connection.switchChain(1));
      assert.strictEqual(yield* Effect.flip(state(Connection.switchChain(10))), refused);
    }),
  );
});
