import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Connection, Eip1193, Hex, Transport, Wallets } from "../../src/index.ts";
import { Eth, type Method, Wallet } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { programs } from "../harness/page.ts";
import { asked, reasonOf, user } from "./ethect.ts";

// The files of `rpc/guides/wallets`, taken from the page. The provider is the one of a `TestWallet`
// over the anvil of the harness, in place of `window.ethereum`.

interface Guide {
  readonly allowed: Effect.Effect<ReadonlyArray<string>, Method.Error, Transport.Transport>;
  readonly allowedHere: Effect.Effect<
    ReadonlyArray<string>,
    { readonly _tag: string },
    Connection.Connection
  >;
  readonly share: Effect.Effect<boolean, Method.Error, Transport.Transport>;
}

const guide = programs<Guide>("rpc/guides/wallets", ["permissions.ts", "connected.ts", "share.ts"]);

const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

anvil("rpc/guides/wallets", (it) => {
  it.effect("permissions.ts, share.ts: nothing, then the accounts, one request each", () =>
    Effect.gen(function* () {
      const { allowed, share } = yield* guide;
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: false });
      const over = Effect.provide(Eip1193.bare(wallet.provider));
      assert.deepStrictEqual(yield* over(allowed), []);
      assert.isTrue(yield* over(share));
      assert.deepStrictEqual(yield* over(allowed), ["eth_accounts"]);
      assert.deepStrictEqual(yield* asked(wallet), [
        "wallet_getPermissions",
        "wallet_requestPermissions",
        "wallet_getPermissions",
      ]);
    }),
  );

  it.effect("share.ts: a visitor who says no is an answer, and shares nothing", () =>
    Effect.gen(function* () {
      const { allowed, share } = yield* guide;
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: false,
        approve: user("wallet_requestPermissions").approve,
      });
      const over = Effect.provide(Eip1193.bare(wallet.provider));
      assert.isFalse(yield* over(share));
      assert.deepStrictEqual(yield* over(allowed), []);
    }),
  );

  it.effect("connected.ts: the wallet of the connection is the one that is asked", () =>
    Effect.gen(function* () {
      const { allowedHere } = yield* guide;
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const other = yield* TestWallet.make({ accounts: [bob] });
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* reasonOf(allowedHere), "Disconnected");
        yield* Connection.connect(wallet.wallet);
        assert.deepStrictEqual(yield* allowedHere, ["eth_accounts"]);
        assert.deepStrictEqual(yield* asked(other), []);
      }).pipe(
        Effect.provide(
          Connection.layer().pipe(
            Layer.provideMerge(Wallets.of([wallet.wallet, { ...other.wallet, id: "com.other" }])),
          ),
        ),
      );
    }),
  );

  it.effect("when it fails: each reason of the table", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        approve: ({ method }) => Effect.succeed(method !== "personal_sign"),
      });
      const over = Effect.provide(Eip1193.bare(wallet.provider));
      const message = Hex.fromUtf8("Sign in to Example");
      const unknown = Transport.Transport.use((node) => node.request("eth_unknown", []));
      assert.deepStrictEqual(
        yield* Effect.all([
          reasonOf(Wallet.personalSign(message, alice)).pipe(over), // 4001
          reasonOf(Wallet.personalSign(message, bob)).pipe(over), // 4100
          reasonOf(Wallet.switchEthereumChain({ chainId: 10 })).pipe(over), // 4902
          reasonOf(unknown).pipe(over), // -32601, from the node behind the wallet
        ]),
        ["UserRejectedRequest", "Unauthorized", "UnrecognizedChain", "MethodNotFound"],
      );
    }),
  );
});
