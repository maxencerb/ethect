import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Schema, Scope, Stream } from "effect";
import { type Address, Connection, Signer, Wallets } from "../../src/index.ts";

/** The provider of a wallet this test never asks: reaching it is a defect. */
const unused = Effect.die(new Error("The provider is not asked by this test"));

const wallet = (id: string): Wallets.Wallet => ({ id, name: id, provider: unused });
const metamask = wallet("io.metamask");
const rabby = wallet("io.rabby");

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const connecting: Connection.State = { _tag: "Connecting", wallet: "io.metamask" };
const connected: Connection.Connected = {
  _tag: "Connected",
  wallet: "io.metamask",
  accounts: [alice],
  chainId: 1,
};
const refused = new Signer.Rejected({ message: "The user refused to switch to chain 10" });
/** The connected wallet of a service a test writes: never asked, only told apart. */
const signing: Connection.Session = {
  provider: {
    request: () => Promise.reject(new Error("never asked")),
    on: () => undefined,
    removeListener: () => undefined,
  },
  scope: Scope.makeUnsafe(),
};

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

  it.effect("find is the wallet of an id, and none when the list lacks it", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* known(Wallets.find("io.rabby")), Option.some(rabby));
      assert.deepStrictEqual(yield* known(Wallets.find("injected")), Option.none());
    }),
  );

  it("info is plain data, which the Schema of the same name reads back", () => {
    const Text = Schema.fromJsonString(Wallets.Info);
    const drawn: Wallets.Wallet = { ...rabby, icon: "data:image/png;base64,AA==", host: true };
    for (const [wallet, plain] of [
      [metamask, { id: "io.metamask", name: "io.metamask" }],
      [drawn, { id: "io.rabby", name: "io.rabby", icon: "data:image/png;base64,AA==" }],
    ] as const) {
      assert.deepStrictEqual(Wallets.info(wallet), plain);
      assert.deepStrictEqual(Schema.decodeSync(Text)(Schema.encodeSync(Text)(plain)), plain);
      // a wallet given in its place is written as its plain data
      assert.deepStrictEqual(Schema.encodeSync(Wallets.Info)(wallet), plain);
    }
  });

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
      changes: Stream.make({ _tag: "Disconnected" }, connecting),
      connect: (wallet) =>
        Effect.as(
          Effect.sync(() => calls.push(wallet)),
          connected,
        ),
      prompt: (_, asks) => asks,
      cancel: Effect.sync(() => void calls.push("cancel")),
      reconnect: Effect.succeed(connected),
      disconnect: Effect.sync(() => void calls.push("disconnect")),
      switchChain: (chain) => (chain === 10 ? Effect.fail(refused) : Effect.void),
      session: Effect.succeed(signing),
      openSession: Effect.succeed(signing),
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
      assert.deepStrictEqual(states, [{ _tag: "Disconnected" }, connecting]);
    }),
  );

  it.effect("connect, cancel, reconnect, disconnect and switchChain are its own", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* state(Connection.connect(rabby)), connected);
      assert.strictEqual(yield* state(Connection.reconnect), connected);
      yield* state(Connection.cancel);
      yield* state(Connection.disconnect);
      assert.deepStrictEqual(calls, [rabby, "cancel", "disconnect"]);
      yield* state(Connection.switchChain(1));
      assert.strictEqual(yield* Effect.flip(state(Connection.switchChain(10))), refused);
    }),
  );

  it.effect("session is its own too: the wallet to sign with, or why there is none", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* state(Connection.session), signing);
      const none = new Signer.Error({
        reason: { _tag: "Disconnected" },
        message: "No wallet is connected",
      });
      const disconnected = Effect.updateService(Connection.Connection, (connection) => ({
        ...connection,
        session: Effect.fail(none),
      }));
      assert.strictEqual(yield* Effect.flip(Connection.session).pipe(disconnected, state), none);
    }),
  );
});
