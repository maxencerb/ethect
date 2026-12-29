import { assert, describe, it } from "@effect/vitest";
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Redacted,
  Schema,
  Scope,
  Stream,
} from "effect";
import {
  Address,
  Connection,
  Eip1193,
  RpcError,
  Signature,
  Signer,
  SignOnly,
  TransportError,
  Wallets,
} from "../../src/index.ts";
import { Eth, Wallet } from "../../src/rpc.ts";

/** What a provider rejects a request with, as a page catches it. */
const refusal = (provider: Eip1193.Provider, method: string) =>
  Effect.flip(
    Effect.tryPromise({
      try: () => provider.request({ method }),
      catch: (error) => error as Error & { readonly code: number; readonly data?: unknown },
    }),
  );

const answer = (provider: Eip1193.Provider, args: { method: string; params?: unknown }) =>
  Effect.promise(() => provider.request(args));

const account = Address.makeUnsafe("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");

describe("Eip1193.make", () => {
  it.effect("answers with what the effect gives, and null for nothing", () =>
    Effect.gen(function* () {
      const { provider } = yield* Eip1193.make((method, params) =>
        method === "nothing" ? Effect.void : Effect.succeed([method, params]),
      );
      assert.deepStrictEqual(yield* answer(provider, { method: "eth_call", params: [1, "a"] }), [
        "eth_call",
        [1, "a"],
      ]);
      assert.deepStrictEqual(yield* answer(provider, { method: "eth_accounts" }), [
        "eth_accounts",
        [],
      ]);
      assert.isNull(yield* answer(provider, { method: "nothing" }));
    }),
  );

  it.effect("gives the effects what they need", () =>
    Effect.gen(function* () {
      class Accounts extends Context.Service<Accounts, ReadonlyArray<string>>()("Accounts") {}
      const { provider } = yield* Eip1193.make(() => Accounts).pipe(
        Effect.provideService(Accounts, [account]),
      );
      assert.deepStrictEqual(yield* answer(provider, { method: "eth_accounts" }), [account]);
    }),
  );

  it.effect("tells the effects when the program that asks gives up", () =>
    Effect.gen(function* () {
      const { provider } = yield* Eip1193.make(() => Eip1193.Deadline);
      const asked = answer(provider, { method: "personal_sign" });
      assert.isNull(yield* asked);
      assert.strictEqual(yield* Effect.provideService(asked, Eip1193.Deadline, 1_000), 1_000);
      // a script asks with no program around it
      const script = new Promise((resolve) => {
        setTimeout(() => resolve(provider.request({ method: "personal_sign" })), 0);
      });
      assert.isNull(yield* Effect.promise(() => script));
    }).pipe(Effect.provideService(Eip1193.Deadline, undefined)),
  );

  it.effect("rejects with an Error that has the code, the message and the data", () =>
    Effect.gen(function* () {
      const reverted = RpcError.fromWire({ code: 3, message: "execution reverted", data: "0x01" });
      const { provider } = yield* Eip1193.make((method) =>
        method === "eth_call"
          ? Effect.fail(reverted)
          : Effect.fail({ code: 4200, message: "This wallet cannot do that" }),
      );
      const unsupported = yield* refusal(provider, "wallet_watchAsset");
      assert.instanceOf(unsupported, Error);
      assert.strictEqual(unsupported.code, 4200);
      assert.strictEqual(unsupported.message, "This wallet cannot do that");
      assert.notProperty(unsupported, "data");
      const read = yield* refusal(provider, "eth_call");
      assert.instanceOf(read, Error);
      assert.notInstanceOf(read, RpcError.RpcError);
      assert.deepStrictEqual(
        [read.code, read.message, read.data],
        [3, "execution reverted", "0x01"],
      );
      // the program that calls it reads the refusal as the one of any wallet
      const seen = yield* Effect.flip(Eth.blockNumber()).pipe(
        Effect.provide(Eip1193.bare(provider)),
      );
      assert.strictEqual(seen._tag === "RpcError" && seen.reason._tag, "UnsupportedMethod");
    }),
  );

  it.effect("rejects with -32603 and the message of a TransportError", () =>
    Effect.gen(function* () {
      const secret = "https://node.example.com/a-key";
      const away = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node did not answer",
        cause: new Error(secret),
      });
      const { provider } = yield* Eip1193.make(() => Effect.fail(away));
      const error = yield* refusal(provider, "eth_call");
      assert.instanceOf(error, Error);
      assert.deepStrictEqual([error.code, error.message], [-32603, "The node did not answer"]);
      // what caused it may hold more than its message says: the app is not told
      assert.notProperty(error, "data");
      assert.isUndefined(error.cause);
    }),
  );

  it.effect("says of a defect its kind alone", () =>
    Effect.gen(function* () {
      const secret = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
      const { provider } = yield* Eip1193.make((method) => {
        switch (method) {
          case "throws":
            throw new TypeError(`cannot read ${secret}`);
          case "dies":
            return Effect.die(new RangeError(secret, { cause: secret }));
          case "dies of a text":
            return Effect.die(secret);
          default:
            return Effect.interrupt;
        }
      });
      for (const [method, kind] of [
        ["throws", "TypeError"],
        ["dies", "RangeError"],
        ["dies of a text", "string"],
      ] as const) {
        const error = yield* refusal(provider, method);
        assert.strictEqual(error.code, -32603);
        assert.strictEqual(error.message, `The wallet failed at ${method}: ${kind}`);
        assert.notProperty(error, "data");
        assert.isUndefined(error.cause);
        assert.notInclude(error.stack, secret);
      }
      // an effect that gives itself up closes nothing
      assert.strictEqual((yield* refusal(provider, "gives up")).code, -32603);
    }),
  );

  it.effect("refuses all that waits and all that comes once its scope is closed", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const asked = yield* Deferred.make<void>();
      const ran: Array<string> = [];
      const { provider } = yield* Eip1193.make((method) =>
        Effect.gen(function* () {
          ran.push(method);
          yield* Deferred.succeed(asked, undefined);
          return yield* Effect.never;
        }).pipe(Effect.onInterrupt(() => Effect.sync(() => ran.push("interrupted")))),
      ).pipe(Scope.provide(scope));
      const waiting = yield* Effect.forkChild(refusal(provider, "personal_sign"), {
        startImmediately: true,
      });
      yield* Deferred.await(asked);
      yield* Scope.close(scope, Exit.void);
      const [cut, late] = [yield* Fiber.join(waiting), yield* refusal(provider, "eth_accounts")];
      for (const error of [cut, late]) {
        assert.instanceOf(error, Error);
        assert.strictEqual(error.code, 4900);
        assert.strictEqual(error.message, "The wallet is closed");
      }
      // what an effect that was cut had done is not known. For the other one, none ran
      assert.isFalse("data" in cut);
      assert.deepStrictEqual(late.data, { sent: false });
      assert.deepStrictEqual(ran, ["personal_sign", "interrupted"]);
    }),
  );

  it.effect("tells the app what happened", () =>
    Effect.gen(function* () {
      const { emit, provider } = yield* Eip1193.make(() => Effect.void);
      const chains = yield* Eip1193.chainChanged(provider).pipe(
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild({ startImmediately: true }),
      );
      emit("chainChanged", "0x1");
      emit("accountsChanged", []);
      emit("chainChanged", "0xa");
      assert.deepStrictEqual(yield* Fiber.join(chains), [1, 10]);
    }),
  );
});

describe("a wallet made with Eip1193.make", () => {
  const key = SignOnly.privateKey(
    Redacted.make("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"),
  );

  /** The wallet of a key, as an app that has one would write it. */
  const Mine = Layer.unwrap(
    Effect.gen(function* () {
      const accounts = yield* Signer.accounts;
      const { provider } = yield* Eip1193.make((method, params) => {
        switch (method) {
          case "eth_accounts":
          case "eth_requestAccounts":
            return Effect.succeed(accounts);
          case "eth_chainId":
            return Effect.succeed("0x1");
          case "personal_sign":
            return Schema.decodeUnknownEffect(Wallet.personalSign.params)(params).pipe(
              Effect.flatMap(([raw, from]) => Signer.signMessage({ raw }, { from })),
              Effect.mapError(({ message }) => ({ code: -32602, message })),
            );
          default:
            return Effect.fail({ code: 4200, message: "This wallet cannot do that" });
        }
      });
      return Wallets.of([
        { id: "com.example.mine", name: "Mine", provider: Effect.succeed(provider) },
      ]);
    }),
  ).pipe(Layer.provide(key));

  it.effect("is connected and signs as any other", () =>
    Effect.gen(function* () {
      const [mine] = yield* Wallets.get;
      const state = yield* Connection.connect(mine!);
      assert.deepStrictEqual(state.accounts, [
        Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"),
      ]);
      assert.strictEqual(state.chainId, 1);
      const signature = yield* Signer.signMessage("hello");
      assert.strictEqual(yield* Signature.recoverMessage("hello", signature), state.accounts[0]);
      const refused = yield* Effect.flip(
        Signer.signTypedData({ domain: {}, types: { A: [] }, primaryType: "A", message: {} }),
      );
      assert.include(refused.message, "This wallet cannot do that");
    }).pipe(
      Effect.provide(
        SignOnly.connected().pipe(Layer.provideMerge(Connection.layer()), Layer.provideMerge(Mine)),
      ),
    ),
  );
});
