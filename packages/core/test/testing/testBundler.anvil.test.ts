/**
 * What `TestBundler` holds: an operation is in its hands until its transaction is in a block. Given
 * again meanwhile, it is not sent a second time, as with a real bundler.
 */
import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Bundler, EntryPoint, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { type Address, type Hash, Signer, Tx } from "../../src/index.ts";
import { Evm, Txpool } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import { between, bob, funded, giving, key, Mine, setup } from "../erc4337/kit.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";

/** What the bundler answers to the request of a program. */
const asked = (method: string, params: ReadonlyArray<unknown>) =>
  Effect.flatMap(Bundler.Bundler, ({ transport }) => transport.request(method, params));

const wordsOf = (params: ReadonlyArray<unknown>) =>
  Effect.map(Effect.flip(asked("eth_sendUserOperation", params)), ({ message }) => message);

/** The transactions that wait for a block. */
const pending = Effect.map(Txpool.status(), ({ pending }) => Number(pending));

/** Whether an operation ran, by its receipt. None: there is no receipt. */
const ran = (hash: Hash.Hash) =>
  Effect.map(
    asked("eth_getUserOperationReceipt", [hash]),
    (receipt) => (receipt as { readonly success: boolean } | null)?.success,
  );

/** An account that is there, on a node that mines no block by itself. */
const ready = Effect.gen(function* () {
  const { token } = yield* setup;
  const account = yield* SmartAccount.coinbase();
  yield* Effect.flatMap(funded, (me) => Tx.send(giving(token, me, 0n))).pipe(
    Effect.provide(Mine()),
  );
  yield* Chain.automine(false);
  /** A payment of the account, signed. Two in a row have the same nonce. */
  const paying = (amount: bigint, to: Address.Address = bob) =>
    Effect.flatMap(UserOperation.prepare(account, [Token(token).transfer(to, amount)]), (made) =>
      UserOperation.sign(account, made),
    );
  return { paying, held: Token(token).balanceOf(bob) };
});

const provided = Effect.provide(Layer.merge(TestBundler.layer(), Signer.privateKey(key(0))));

/** Keeps the last operation the bundler was given, as it is on the wire. */
const recording = () => {
  let last: ReadonlyArray<unknown> = [];
  return {
    last: () => last,
    provide: between((request) => (method, params) => {
      if (method === "eth_sendUserOperation") last = params as ReadonlyArray<unknown>;
      return request(method, params);
    }),
  };
};

anvil("TestBundler, before the block of an operation", (it) => {
  it.effect("the same one again is already known: one transaction, one hash, one receipt", () =>
    Effect.gen(function* () {
      const wire = recording();
      const { paying, held } = yield* ready;
      const operation = yield* paying(4n);
      const send = UserOperation.send(EntryPoint.v06, operation).pipe(wire.provide);
      const hash = yield* send;
      assert.strictEqual(yield* wordsOf(wire.last()), "Already known");
      // what sends operations reads it as "it has it"
      assert.strictEqual(yield* send, hash);
      assert.strictEqual(yield* pending, 1);
      assert.isUndefined(yield* ran(hash));

      yield* Chain.mine();
      assert.strictEqual(yield* ran(hash), true);
      assert.strictEqual(yield* held, 4n);
      // it ran: the entry point says the rest
      assert.match(yield* wordsOf(wire.last()), /^AA25 invalid account nonce$/);
    }).pipe(provided),
  );

  it.effect("two at the same time are one transaction as well", () =>
    Effect.gen(function* () {
      const wire = recording();
      const { paying } = yield* ready;
      const operation = yield* paying(4n);
      const snapshot = yield* Evm.snapshot();
      yield* UserOperation.send(EntryPoint.v06, operation).pipe(wire.provide);
      yield* Evm.revert(snapshot);
      assert.strictEqual(yield* pending, 0);
      const once = Effect.exit(asked("eth_sendUserOperation", wire.last()));
      const answers = yield* Effect.all([once, once], { concurrency: "unbounded" });
      assert.deepStrictEqual(
        answers.map(({ _tag }) => _tag),
        ["Success", "Failure"],
      );
      assert.strictEqual(yield* pending, 1);
    }).pipe(provided),
  );

  it.effect("another one with its nonce is refused", () =>
    Effect.gen(function* () {
      const wire = recording();
      const { paying, held } = yield* ready;
      const [first, second] = [yield* paying(4n), yield* paying(5n)];
      assert.strictEqual(second.nonce, first.nonce);
      yield* UserOperation.send(EntryPoint.v06, first);
      // who used the nonce is not on the chain yet: the hash is given in doubt, and nothing left
      const other = yield* UserOperation.send(EntryPoint.v06, second).pipe(wire.provide);
      assert.strictEqual(yield* pending, 1);
      assert.strictEqual(
        yield* wordsOf(wire.last()),
        "AA25 invalid account nonce: another operation is waiting with it",
      );
      yield* Chain.mine();
      assert.strictEqual(yield* held, 4n);
      assert.isUndefined(yield* ran(other));
    }).pipe(provided),
  );

  for (const [name, isMined] of [
    ["its block was taken back", true],
    ["its transaction was dropped", false],
  ] as const) {
    it.effect(`the same one is taken again once ${name}`, () =>
      Effect.gen(function* () {
        const { paying, held } = yield* ready;
        const operation = yield* paying(4n);
        const snapshot = yield* Evm.snapshot();
        const send = UserOperation.send(EntryPoint.v06, operation);
        const hash = yield* send;
        if (isMined) {
          yield* Chain.mine();
          assert.strictEqual(yield* ran(hash), true);
        }
        yield* Evm.revert(snapshot);
        assert.strictEqual(yield* pending, 0);
        assert.isUndefined(yield* ran(hash));

        assert.strictEqual(yield* send, hash);
        assert.strictEqual(yield* pending, 1);
        yield* Chain.mine();
        assert.strictEqual(yield* ran(hash), true);
        assert.strictEqual(yield* held, 4n);
      }).pipe(provided),
    );
  }
});
