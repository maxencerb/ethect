/** The account of a key that runs a contract somebody wrote: `contracts/test/GaslessAccount.sol`. */
import { assert } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { SmartAccount } from "../../src/erc4337.ts";
import { type _, Abi, Delegation, Fn, Signature, Signer, Tx } from "../../src/index.ts";
import { TestBundler } from "../../src/testing.ts";
import { InsufficientBalance, Token } from "../contract/definitions.ts";
import { accounts } from "../crypto/keys.ts";
import * as GaslessCode from "../fixtures/contracts/GaslessAccount.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { initCode } from "../harness/entryPoints.ts";
import { chain, usual } from "./delegated.ts";
import { bob, giving, key, recorded } from "./kit.ts";

const alice = accounts[0]!.address;
const { entryPoint } = usual["0.9"];

/** The contract, and the account of a key that runs it. */
const deployed = Effect.gen(function* () {
  const { token } = yield* chain("0.9");
  const delegate = Delegation.erc7821(yield* deploy(GaslessCode));
  return { token, delegate };
});

const running = (delegate: Delegation.Delegate, on = entryPoint) =>
  SmartAccount.signer(SmartAccount.eip7702(delegate, { entryPoint: on })).pipe(
    Layer.provide(Signer.privateKey(key(0))),
  );

anvil("The account of a key that runs a contract of its own", (it) => {
  it.effect("delegates in its first operation, and is the account of the key", () =>
    Effect.gen(function* () {
      const { token, delegate } = yield* deployed;
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const me = yield* Signer.address;
        assert.strictEqual(me, alice);
        yield* Tx.send(giving(token, me));
        assert.deepStrictEqual(yield* Delegation.get(me), Option.some(delegate.address));
        yield* Tx.send(Token(token).transfer(bob, 1n));
        const signature = yield* Signer.signMessage("hello");
        assert.isTrue(yield* Signature.verifyMessage({ address: me, message: "hello", signature }));
      }).pipe(Effect.provide(running(delegate)), provide, Effect.provide(TestBundler.layer()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
      assert.deepStrictEqual(
        operations.map(({ eip7702Auth }) => eip7702Auth !== undefined),
        [true, false],
      );
    }),
  );

  it.effect("has the reason of a call that reverts, and which one when the contract says it", () =>
    Effect.gen(function* () {
      const { token, delegate } = yield* deployed;
      const error = yield* Effect.flip(Tx.send(giving(token, alice, 11n))).pipe(
        Effect.provide(running(delegate)),
        Effect.provide(TestBundler.layer()),
      );
      assert(error._tag === "TxReverted");
      // ERC-7821 gives the error of the call as it is, and not its place
      assert.strictEqual(error.call, undefined);

      // a contract with a batch function of its own, that says ExecuteError(index, error)
      const executeBatch = Fn.payable<[calls: _]>()("executeBatch", {
        inputs: [Abi.array(Abi.struct({ to: Abi.address, value: Abi.uint256, data: Abi.bytes }))],
      });
      const own = yield* SmartAccount.eip7702(
        {
          address: usual["0.9"].delegate,
          encode: (calls) => Fn.encodeCall(executeBatch(calls)),
        },
        { entryPoint },
      ).pipe(Effect.provide(Signer.privateKey(key(0))));
      const signer = SmartAccount.signer(Effect.succeed(own)).pipe(
        Layer.provide(TestBundler.layer()),
      );
      const which = yield* Effect.flip(
        Tx.send([Token(token).mint(alice, 10n), Token(token).transfer(bob, 11n)]).pipe(
          Effect.provide(signer),
        ),
      );
      assert(which._tag === "TxReverted");
      assert.deepStrictEqual(
        [which.call, which.reason],
        [1, new InsufficientBalance({ sender: alice, balance: 10n, needed: 11n })],
      );
    }),
  );

  it.effect("sends nothing through an entry point that its contract does not obey", () =>
    Effect.gen(function* () {
      const { token, delegate } = yield* deployed;
      const other = yield* TestBundler.deployEntryPoint("0.8", initCode("0.8"));
      const error = yield* Effect.flip(Tx.send(giving(token, alice))).pipe(
        Effect.provide(running(delegate, other)),
        Effect.provide(TestBundler.layer()),
      );
      assert.strictEqual(error._tag, "SignerError");
      assert.include(error.message, `The account ${alice} reverted while it checked the operation`);
      assert.deepStrictEqual(yield* Delegation.get(alice), Option.none());
    }),
  );

  it.effect("sends nothing when `encode` of the contract names no function", () =>
    Effect.gen(function* () {
      const { token, delegate } = yield* deployed;
      const { operations, provide } = recorded();
      const short = { address: delegate.address, encode: () => Effect.succeed("0x12" as const) };
      const error = yield* Effect.flip(Tx.send(giving(token, alice))).pipe(
        Effect.provide(running(short)),
        provide,
        Effect.provide(TestBundler.layer()),
      );
      assert.strictEqual(error._tag, "SignerError");
      assert.include(error.message, `${delegate.address} gave 0x12, which calls no function`);
      assert.deepStrictEqual(operations, []);
      assert.deepStrictEqual(yield* Delegation.get(alice), Option.none());
    }),
  );

  it.effect("is the account of the signer it is told", () =>
    Effect.gen(function* () {
      const { delegate } = yield* deployed;
      const Two = Signer.all([Signer.privateKey(key(0)), Signer.privateKey(key(1))]);
      const second = accounts[1]!.address;
      const account = yield* SmartAccount.eip7702(delegate, { entryPoint, owner: second }).pipe(
        Effect.provide(Two),
      );
      assert.strictEqual(account.address, second);
    }),
  );
});
