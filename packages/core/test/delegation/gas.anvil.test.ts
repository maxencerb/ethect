/**
 * The gas limit of a transaction in which the account delegates, against the gas it uses. Nobody
 * signed the authorization when the gas is measured: the limit has to be enough all the same, and
 * no more than it is for any other transaction.
 */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Delegation, type Hash, Signer, Transaction, Tx } from "../../src/index.ts";
import { recover } from "../../src/crypto/authorization.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { ok } from "../crypto/keys.ts";
import { basic, simple7702 } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { creating, glamsterdam } from "../harness/glamsterdam.ts";
import { Alice, alice, bob, carol, keyOf } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";
import { Batching, deployed, oneByOne } from "./kit.ts";

const pay = [bob, carol].map(({ address: to }) => ({ to, value: 1n }));

/**
 * Who signs with `r` 1 and `s` 1, for the nonce 0. Nobody has the key, and anybody can send that
 * authorization: the account is then there, at the nonce 1.
 */
const anybodys = [0n, 31337n].map((chainId) =>
  ok(recover({ chainId, address: simple7702.address, nonce: 0n, yParity: 0, r: "0x1", s: "0x1" })),
);

/** What a transaction asked for, and what it used. */
const spent = Effect.fnUntraced(function* (receipt: {
  readonly status?: string;
  readonly gasUsed: bigint;
  readonly transactionHash: Hash.Hash;
}) {
  assert.strictEqual(receipt.status, "success");
  const { gas } = (yield* Eth.getTransactionByHash(receipt.transactionHash))!;
  return [gas, receipt.gasUsed] as const;
});

const set = Delegation.set(simple7702.address);
const batch = Effect.flatMap(Tx.submit(pay, { batch: "atomic" }), Tx.wait);
const delegates = Tx.delegate(simple7702.address);

const first = <A>(all: ReadonlyArray<A>) => all[0]!;

/** How a transaction in which an account delegates is sent, and the limit each goes out with. */
const sends = [
  ["Delegation.set", Alice, set, 55_200n, 69_607n],
  ["a first batch", Batching, Effect.map(batch, first), 84_934n, 105_822n],
  ["Tx.delegate around a call", Alice, Tx.send(pay[0]!).pipe(delegates), 55_200n, 76_807n],
  [
    "Tx.delegate around two",
    Alice,
    Effect.map(Tx.send(pay).pipe(delegates, oneByOne), first),
    69_000n,
    85_452n,
  ],
  [
    "Signer.signTransaction",
    Alice,
    Signer.signTransaction(pay[0]!).pipe(
      delegates,
      Effect.flatMap(({ raw }) => Effect.orDie(Eth.sendRawTransactionSync(raw))),
    ),
    55_200n,
    76_807n,
  ],
] as const;

for (const [when, options, isGlamsterdam] of [
  ["before Glamsterdam", {}, false],
  ["since Glamsterdam", glamsterdam, true],
] as const) {
  anvil(
    `the gas of an account that delegates, ${when}`,
    (it) => {
      for (const [name, as, send, before, since] of sends) {
        for (const isUsed of [false, true]) {
          it.effect(`${name}${isUsed ? ", once anybody used the account of nobody" : ""}`, () =>
            Effect.gen(function* () {
              yield* deployed;
              if (isUsed) yield* Effect.forEach(anybodys, (one) => Anvil.setNonce(one, 1));
              const [gas, used] = yield* Effect.flatMap(send, spent);
              assert.strictEqual(gas, isGlamsterdam ? since : before);
              assert.isBelow(Number(gas), 1.9 * Number(used));
              yield* Delegation.revoke;
              // no margin: a limit that leaves anything out runs out of gas
              yield* Effect.flatMap(send, spent).pipe(Effect.provideService(Tx.GasMargin, 0));
            }).pipe(Effect.provide(as), quickly),
          );
        }
      }

      it.effect("an account that delegates already has the same limit, one that stops less", () =>
        Effect.gen(function* () {
          yield* deployed;
          yield* set;
          const counter = Counting.make();
          const again = Delegation.set(basic.address).pipe(counter.provide);
          const [gas, used] = yield* Effect.flatMap(again, spent);
          // it pays for no code, but its own may be gone by then: a revoke may be on its way
          assert.strictEqual(gas, isGlamsterdam ? 69_607n : 55_200n);
          assert.strictEqual(used, isGlamsterdam ? 22_816n : 36_800n);
          // so nobody looks at what it has now
          const looks = counter.requests.filter(
            ({ method, params }) =>
              method === "eth_getCode" &&
              String((params as ReadonlyArray<unknown>)[0]).toLowerCase() === alice.address,
          );
          assert.deepStrictEqual(looks, []);
          // what the transaction and one authorization cost, and a fifth more
          const [stops] = yield* Effect.flatMap(Delegation.revoke, spent);
          assert.strictEqual(stops, isGlamsterdam ? 27_379n : 55_200n);
        }).pipe(Effect.provide(Alice), quickly),
      );

      it.effect("one signed by hand has the same limit, behind a revoke that is not mined", () =>
        Effect.gen(function* () {
          yield* deployed;
          yield* set;
          yield* Anvil.setAutomine(false);
          yield* Tx.submit({ to: Address.zero }).pipe(Tx.delegate(Address.zero));
          // each of the two took a nonce for the transaction, and one for the authorization
          const nonce = 4;
          const mine = yield* Signer.signAuthorization(simple7702.address, { nonce: nonce + 1 });
          const fields = { nonce, authorizationList: [mine] };
          const { raw } = yield* Signer.signTransaction(pay[0]!, { fields });
          const { hashes = [] } = yield* Tx.submit(pay[0]!, { fields });
          const limit = isGlamsterdam ? 76_807n : 55_200n;
          assert.strictEqual(ok(Transaction.parseResult(raw)).transaction.gas, limit);
          assert.strictEqual((yield* Eth.getTransactionByHash(hashes[0]!))!.gas, limit);
        }).pipe(Effect.provide(Alice), quickly),
      );

      it.effect("the calls before one signed by hand run the code the account has", () =>
        Effect.gen(function* () {
          yield* deployed;
          yield* set;
          const batched = {
            to: alice.address,
            data: yield* Delegation.simple7702.encode([
              { to: bob.address, value: 1n, data: "0x" },
              { to: carol.address, value: 1n, data: "0x" },
            ]),
          };
          const { fields: without } = yield* Tx.estimate([batched, pay[0]!]);
          const mine = yield* Signer.signAuthorization(basic.address, { nonce: 4 });
          const fields = [{ nonce: 2 }, { nonce: 3, authorizationList: [mine] }];
          const [receipt] = yield* Tx.send([batched, pay[0]!], { fields });
          const [gas] = yield* spent(receipt!);
          assert.strictEqual(gas, without[0]!.gas);
        }).pipe(Effect.provide(Alice), quickly),
      );

      it.effect.each([
        ["one that has no code", Effect.void],
        ["one that delegates already", set],
      ] as const)("Tx.estimate and Tx.simulate say what a send then costs (%s)", ([, start]) =>
        Effect.gen(function* () {
          yield* deployed;
          yield* start;
          const one = yield* Tx.estimate(pay[0]!).pipe(delegates);
          const two = yield* Tx.estimate(pay).pipe(delegates);
          const { gas } = yield* Tx.simulate(pay, { method: "simulateV1" }).pipe(delegates);
          const limits = isGlamsterdam ? [76_807n, 85_452n] : [55_200n, 69_000n];
          assert.deepStrictEqual([one.fields[0].gas, two.fields[0]!.gas], limits);
          assert.strictEqual(gas![0], limits[1]);

          const { maxFeePerGas, maxPriorityFeePerGas } = one.fields[0];
          const { baseFeePerGas } = (yield* Eth.getBlockByNumber("latest", false))!;
          const price = [maxFeePerGas!, baseFeePerGas! + maxPriorityFeePerGas!];
          const paid = price[0]! < price[1]! ? price[0]! : price[1]!;
          const fields = { ...one.fields[0] };
          const [, used] = yield* Effect.flatMap(
            Tx.send(pay[0]!, { fields }).pipe(delegates),
            spent,
          );
          // before Glamsterdam a node measures 25,000 for an authorization, and gives half back
          assert.strictEqual(one.fee / paid, used + (isGlamsterdam ? 0n : 9_200n));
        }).pipe(Effect.provide(Alice), quickly),
      );

      it.effect("a call with much data is measured with its authorization too", () =>
        Effect.gen(function* () {
          yield* deployed;
          const stops = yield* deploy(creating("00"));
          // it pays by the byte, and the authorization comes on top
          const call = { to: alice.address, data: `0x${"ff".repeat(4_000)}` } as const;
          const [gas, used] = yield* Effect.flatMap(Tx.send(call).pipe(Tx.delegate(stops)), spent);
          // the code it takes is in the limit since the fork, and not before
          if (isGlamsterdam) assert.isAbove(Number(gas), 1.2 * Number(used));
          else assert.strictEqual(gas, (used * 6n) / 5n);
        }).pipe(Effect.provide(Alice), quickly),
      );
    },
    options,
  );
}

anvil(
  "a test node that starts on the fork, above block 0",
  (it) => {
    it.effect("does not say so in its first block: the price of an authorization does", () =>
      Effect.gen(function* () {
        yield* deployed;
        const header = (yield* Eth.getBlockByNumber("latest", false))!;
        assert.deepStrictEqual(
          [header.number, header.blockAccessListHash],
          [25_000_000n, undefined],
        );
        const { fee, fields } = yield* Tx.estimate({ to: Address.zero }).pipe(delegates);
        assert.strictEqual(fields[0].gas, 69_607n);
        const price = header.baseFeePerGas! + fields[0].maxPriorityFeePerGas!;
        assert.strictEqual(fee / price, 58_006n);
        assert.deepStrictEqual(yield* Effect.flatMap(set, spent), [69_607n, 58_006n]);
      }).pipe(Effect.provide(Alice), quickly),
    );

    it.effect("nor is it what the authorizations of others cost together", () =>
      Effect.gen(function* () {
        yield* deployed;
        const signedBy = (account: typeof bob) =>
          Signer.signAuthorization(simple7702.address).pipe(
            Effect.provide(Signer.privateKey(keyOf(account))),
          );
        const authorizationList = yield* Effect.forEach([bob, carol], signedBy);
        const fields = { authorizationList };
        const call = { to: alice.address };
        const { fee, fields: found } = yield* Tx.estimate(call, { fields }).pipe(delegates);
        const header = (yield* Eth.getBlockByNumber("latest", false))!;
        const price = header.baseFeePerGas! + found[0].maxPriorityFeePerGas!;
        const [gas, used] = yield* Effect.flatMap(Tx.send(call, { fields }).pipe(delegates), spent);
        assert.strictEqual(found[0].gas, gas);
        assert.strictEqual(fee / price, used);
        assert.strictEqual(gas, (used * 6n) / 5n);
      }).pipe(Effect.provide(Alice), quickly),
    );
  },
  { args: [...glamsterdam.args!, "--number", "25000000"] },
);
