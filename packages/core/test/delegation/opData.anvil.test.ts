import { assert } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  type Address,
  Call,
  Delegation,
  Hash,
  Signer,
  SignOnly,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { basic } from "../fixtures/delegates.ts";
import * as SignedAccount from "../fixtures/contracts/SignedAccount.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice, ANVIL, bob, carol, keyOf, pay } from "../signer/local/kit.ts";

const Calls = Abi.array(Abi.struct({ to: Abi.address, value: Abi.uint256, data: Abi.bytes }));

/** What `SignedAccount` reads: a signature of the account over its batch number and the calls. */
const signed = (account: typeof bob, number: bigint, calls: ReadonlyArray<Call.Encoded>) =>
  Effect.gen(function* () {
    const bytes = yield* Abi.encode(
      [Abi.uint256, Abi.address, Abi.uint256, Calls],
      [BigInt(ANVIL), account.address, number, calls as ReadonlyArray<Delegation.Execution>],
    );
    return yield* Signer.signMessage({ raw: yield* Hash.keccak256Hex(bytes) });
  }).pipe(Effect.provide(SignOnly.privateKey(keyOf(account))));

/** Bob runs the contract, and somebody else pays. */
const account = Effect.gen(function* () {
  const delegate = Delegation.erc7821(yield* deploy(SignedAccount));
  yield* Anvil.setCode(bob.address, Delegation.toCode(delegate.address));
  return delegate;
});

const empty = `0x${"ee".repeat(20)}` as Address.Address;
const received = Eth.getBalance(empty, "latest");

/** The batch as Alice sends it to the account of Bob. */
const relayed = (data: Call.Encoded["data"]) => Tx.send({ to: bob.address, data });

/** What the account says that it reverted with. */
const reason = (data: Call.Encoded["data"]) =>
  Effect.map(Effect.flip(relayed(data)), (error) => {
    assert(error._tag === "TxReverted", error.message);
    assert(error.reason._tag === "RevertUnknown", error.message);
    return error.reason.data;
  });
const UNAUTHORIZED = "0x82b42900";

anvil("a batch that somebody else pays for", (it) => {
  it.effect("runs with the signature of the account beside its calls, once", () =>
    Effect.gen(function* () {
      const { encode } = yield* account;
      const calls = [pay(empty, 3n), pay(empty, 4n)];
      const data = yield* encode(calls, { opData: yield* signed(bob, 0n, calls) });
      const before = yield* Eth.getBalance(bob.address, "latest");
      yield* relayed(data);
      assert.strictEqual(yield* received, 7n);
      assert.strictEqual(yield* Eth.getBalance(bob.address, "latest"), before - 7n);
      // the account counts its batches: the same bytes are good once
      assert.strictEqual(yield* reason(data), UNAUTHORIZED);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("is refused with other calls, another signer, or no signature", () =>
    Effect.gen(function* () {
      const { encode } = yield* account;
      const calls = [pay(empty, 3n)];
      const opData = yield* signed(bob, 0n, calls);
      for (const data of [
        yield* encode([pay(empty, 4n)], { opData }),
        yield* encode(calls, { opData: yield* signed(carol, 0n, calls) }),
        yield* encode(calls),
        yield* encode(calls, { opData: "0x" }),
      ])
        assert.strictEqual(yield* reason(data), UNAUTHORIZED);
      assert.strictEqual(yield* received, 0n);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("several run in one transaction, each with its own signature, or none runs", () =>
    Effect.gen(function* () {
      const { encodeBatches } = yield* account;
      const first = [pay(empty, 1n)];
      const second = [pay(empty, 10n), pay(empty, 20n)];
      const batches = [
        { calls: first, opData: yield* signed(bob, 0n, first) },
        { calls: second, opData: yield* signed(bob, 1n, second) },
      ];
      const [one, two] = batches as [(typeof batches)[0], (typeof batches)[0]];
      // in another order, the numbers are wrong. And one with no signature stops them all
      const none = yield* encodeBatches([one, { calls: second }]);
      assert.strictEqual(yield* reason(yield* encodeBatches([two, one])), UNAUTHORIZED);
      assert.strictEqual(yield* reason(none), UNAUTHORIZED);
      assert.strictEqual(yield* received, 0n);
      yield* relayed(yield* encodeBatches(batches));
      assert.strictEqual(yield* received, 31n);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a contract that reads no bytes beside the calls runs none of them", () =>
    Effect.gen(function* () {
      yield* Anvil.setCode(basic.address, basic.code);
      yield* Anvil.setCode(bob.address, Delegation.toCode(basic.address));
      const { encode, encodeBatches } = Delegation.erc7821(basic.address);
      const batch = { calls: [pay(empty, 3n)], opData: "0x1234" as const };
      yield* reason(yield* encode(batch.calls, batch));
      yield* reason(yield* encodeBatches([batch]));
      assert.strictEqual(yield* received, 0n);
    }).pipe(Effect.provide(Alice)),
  );
});
