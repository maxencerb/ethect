import { assert } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { SmartAccount, UserOperation } from "../../src/erc4337.ts";
import {
  type Address,
  Blob,
  Revert,
  RpcError,
  Signer,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { Anvil } from "../../src/rpc.ts";
import type { StateOverride } from "../../src/rpc/shapes/execution/StateOverride.ts";
import { TestBundler } from "../../src/testing.ts";
import { InsufficientBalance, Token } from "../contract/definitions.ts";
import { accounts } from "../crypto/keys.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { mined } from "../harness/chain.ts";
import { deploy } from "../harness/deploy.ts";
import { onceReplaced } from "../tx/kit.ts";
import {
  between,
  betweenNode,
  bob,
  ether,
  funded,
  giving,
  key,
  Mine,
  Owned,
  recorded,
  setup,
} from "./kit.ts";
import { deploySimple, simple } from "./simple.ts";

/** A bundler that keeps the operations until a test has it send them. */
const Manual = TestBundler.layer({ manual: true });

/** Why an operation was refused, out of what `Tx.send` fails with. */
const refused = <A, E, R>(sending: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Effect.flip(sending), (error) =>
    error instanceof Signer.Error
      ? Effect.succeed({ error, refusal: Option.getOrThrow(UserOperation.reasonOf(error)) })
      : Effect.die(error),
  );

const ascending = (a: bigint, b: bigint) => Number(a - b);

/** An account with no code yet, and code that reverts with no data: PUSH0 PUSH0 REVERT. */
const fickle = "0x00000000000000000000000000000000000f1c1e" as Address.Address;
const REVERTS = "0x5f5ffd";

/** The selector of `getNonce(address,uint192)`. */
const GET_NONCE = "0x35567e1a";

/** The lane of a nonce: its key. */
const laneOf = ({ nonce }: { readonly nonce: string }) => BigInt(nonce) >> 64n;

anvil("A smart account: what a program is given", (it) => {
  it.effect("its receipt, asked for once with its block: the signer reads both for the wait", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const asked: Array<string> = [];
      const counting = betweenNode((request) => (method, params) => {
        asked.push(method);
        return request(method, params);
      });
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(giving(token, yield* funded));
        yield* mined(yield* TestBundler.bundle);
        const before = asked.length;
        const [receipt] = yield* Tx.wait(pending);
        assert.strictEqual(receipt!.status, "success");
        assert.deepStrictEqual(asked.slice(before), [
          "eth_getTransactionReceipt",
          "eth_getBlockByNumber",
        ]);
      }).pipe(Effect.provide(Mine()), counting);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("the logs of its own operation, and none of those beside it in the bundle", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      // two accounts of two people, one bundler
      const send = Effect.gen(function* () {
        const me = yield* funded;
        return yield* Tx.submit(giving(token, me));
      });
      const alice = Mine(0);
      const carol = Mine(1);
      const ofAlice = yield* Effect.provide(send, alice);
      const ofCarol = yield* Effect.provide(send, carol);
      const hash = yield* TestBundler.bundle;
      const all = yield* mined(hash);
      const [one, two] = yield* Effect.all([
        Effect.provide(Tx.wait(ofAlice), alice),
        Effect.provide(Tx.wait(ofCarol), carol),
      ]);
      const from = (receipts: typeof one) =>
        receipts[0]!.logs
          .filter(({ address }) => address === token)
          .map(({ topics }) => `0x${topics[2]!.slice(26)}`);
      assert.deepStrictEqual(
        [from(one), from(two)],
        [
          [ofAlice.from, bob],
          [ofCarol.from, bob],
        ],
      );
      assert.deepStrictEqual([one[0]!.transactionHash, two[0]!.transactionHash], [hash, hash]);
      // what is left of the bundle: the deployments, the deposits and the end of the checks
      assert.isTrue(all.logs.length > one[0]!.logs.length + two[0]!.logs.length);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect(
    "an operation under the limit on its fee, and none while the base fee is above it",
    () =>
      Effect.gen(function* () {
        yield* setup;
        const { operations, provide } = recorded();
        yield* Effect.gen(function* () {
          yield* funded;
          const gwei = 10n ** 9n;
          yield* Anvil.setNextBlockBaseFeePerGas(10n * gwei);
          yield* Anvil.mine(1);
          const send = Tx.send({ to: bob, data: "0x", value: 1n });
          const error = yield* Effect.flip(send.pipe(Tx.maxGasPrice(9n * gwei)));
          assert(error._tag === "SignerError");
          assert.deepStrictEqual(error.reason, {
            _tag: "GasPriceTooHigh",
            gasPrice: 10n * gwei,
            maxGasPrice: 9n * gwei,
          });
          assert.deepStrictEqual(operations, []);
          yield* send.pipe(Tx.maxGasPrice(12n * gwei));
          assert.deepStrictEqual(
            operations.map(({ maxFeePerGas }) => BigInt(maxFeePerGas!)),
            [12n * gwei],
          );
        }).pipe(Effect.provide(Mine()), provide, Effect.provide(TestBundler.layer()));
      }),
  );

  it.effect("a revert found before anybody signs, with the error of the contract", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const me = yield* funded;
      const error = yield* Effect.flip(Token(token).transfer(bob, 1n).pipe(Tx.send));
      assert.isTrue(error._tag === "TxReverted" && error.reason instanceof InsufficientBalance);
      assert.deepStrictEqual(error._tag === "TxReverted" && [error.reason, error.receipts], [
        new InsufficientBalance({ sender: me, balance: 0n, needed: 1n }),
        [],
      ]);
    }).pipe(Effect.provide(Owned())),
  );

  it.effect("the same revert, for a program that prepares its operation itself", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const me = yield* funded;
      const account = yield* Effect.provide(SmartAccount.coinbase(), Signer.privateKey(key(0)));
      const calls = [Token(token).approve(bob, 1n), Token(token).transfer(bob, 1n)];
      const sent = yield* Effect.flip(Tx.send(calls));
      const prepared = yield* Effect.flip(UserOperation.prepare(account, calls));
      assert(prepared._tag === "TxReverted");
      assert.deepStrictEqual(
        prepared.reason,
        new InsufficientBalance({ sender: me, balance: 0n, needed: 1n }),
      );
      assert.deepStrictEqual([prepared.message, prepared.receipts], [sent.message, []]);
    }).pipe(Effect.provide(Mine()), Effect.provide(TestBundler.layer())),
  );

  it.effect("a handle of another signer is one it does not know: the wait is over at once", () =>
    Effect.gen(function* () {
      yield* setup;
      const from = yield* funded;
      const handle = { _tag: "Handle", kind: "eip5792", id: "0x01", from, chainId: 31337 } as const;
      const error = yield* Effect.flip(Tx.wait(handle));
      assert(error._tag === "TxLost" && error.cause?._tag === "SignerError");
      assert.deepStrictEqual(
        [error.reason._tag, error.cause.reason._tag],
        ["UnknownBatch", "UnknownBatch"],
      );
    }).pipe(Effect.provide(Owned())),
  );

  it.effect("which call reverted, for an account that says it", () =>
    Effect.gen(function* () {
      const deployed = yield* deploySimple("0.8");
      const token = yield* deploy(TokenCode);
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const error = yield* Effect.flip(
          Tx.send([Token(token).mint(me, 1n), Token(token).transfer(bob, 2n)]),
        );
        assert.deepStrictEqual(error._tag === "TxReverted" && [error.call, error.reason], [
          1,
          new InsufficientBalance({ sender: me, balance: 1n, needed: 2n }),
        ]);
      }).pipe(
        Effect.provide(
          SmartAccount.signer(simple(deployed)).pipe(
            Layer.provide([TestBundler.layer(), Signer.privateKey(key(0))]),
          ),
        ),
      );
    }),
  );

  it.effect("a revert in the block, that no estimate could see", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const first = yield* Tx.submit(giving(token, me, 0n));
        yield* TestBundler.bundle;
        yield* Tx.wait(first);
        // each could be done alone
        const all = Token(token).transfer(bob, 10n);
        const [one, two] = [yield* Tx.submit(all), yield* Tx.submit(all)];
        const hash = yield* TestBundler.bundle;
        const [receipt] = yield* Tx.wait(one);
        assert.strictEqual(receipt!.transactionHash, hash);
        const error = yield* Effect.flip(Tx.wait(two, { errors: [InsufficientBalance] }));
        assert.deepStrictEqual(
          error._tag === "TxReverted" && [
            error.reason,
            error.receipts.map(({ transactionHash }) => transactionHash),
          ],
          [new InsufficientBalance({ sender: me, balance: 0n, needed: 10n }), [hash]],
        );
      }).pipe(Effect.provide(Mine()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 10n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("a revert with nothing, said as one: the transaction of the bundle is a success", () =>
    Effect.gen(function* () {
      yield* setup;
      yield* Effect.gen(function* () {
        yield* funded;
        const pending = yield* Tx.submit([{ to: fickle }, { to: fickle }]);
        yield* Anvil.setCode(fickle, REVERTS);
        const hash = yield* TestBundler.bundle;
        assert.strictEqual((yield* mined(hash)).status, "success");
        assert(pending._tag === "Handle");
        const { status } = yield* Signer.Sender;
        const said = yield* status(pending);
        assert(said._tag === "Reverted");
        // without `data`, nothing would tell it from calls that succeeded
        assert.deepStrictEqual([said.hashes, said.data], [[hash], "0x"]);
        const error = yield* Effect.flip(Tx.wait(pending));
        assert(error._tag === "TxReverted");
        assert.deepStrictEqual(error.reason, new Revert.Unknown({ selector: "0x", data: "0x" }));
        assert.deepStrictEqual(
          error.receipts.map(({ transactionHash }) => transactionHash),
          [hash],
        );
      }).pipe(Effect.provide(Mine()));
    }).pipe(Effect.provide(Manual)),
  );
});

anvil("A smart account: operations at the same time", (it) => {
  it.effect("each has a lane, and the first one is used again once they are over", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const me = yield* funded;
        yield* Tx.send(giving(token, me, 1n));
        const one = Tx.send(Token(token).transfer(bob, 1n));
        yield* Effect.all([one, one, one], { concurrency: "unbounded" });
        yield* one;
      }).pipe(Effect.provide(Mine()), provide, Effect.provide(TestBundler.layer()));
      const [first, ...rest] = operations.map(laneOf);
      assert.strictEqual(first, 0n);
      assert.deepStrictEqual(rest.slice(0, 3).toSorted(ascending), [0n, 1n, 2n]);
      assert.isTrue(rest[3]! < 3n);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
    }),
  );

  it.effect("start where they are told to, and pass the key that is not for them", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      const From = SmartAccount.signer(SmartAccount.coinbase(), { firstNonceKey: 8_452n }).pipe(
        Layer.provide(Signer.privateKey(key(0))),
      );
      yield* Effect.gen(function* () {
        const me = yield* funded;
        yield* Tx.send(giving(token, me, 1n));
        const one = Tx.send(Token(token).transfer(bob, 1n));
        yield* Effect.all([one, one], { concurrency: "unbounded" });
      }).pipe(Effect.provide(From), provide, Effect.provide(TestBundler.layer()));
      assert.deepStrictEqual(operations.map(laneOf).toSorted(ascending), [8_452n, 8_452n, 8_454n]);
    }),
  );

  it.effect("of two programs: the one whose nonce was used is signed again on another lane", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      let stale: unknown;
      // a machine of the node that is a block behind, asked once
      const lagging = betweenNode((request) => (method, params) => {
        const [{ data = "" } = {}] = params as ReadonlyArray<{ data?: string }>;
        if (stale === undefined || !data.startsWith(GET_NONCE)) return request(method, params);
        const answer = stale;
        stale = undefined;
        return Effect.succeed(answer);
      });
      yield* Effect.gen(function* () {
        // the same account, in two programs that know nothing of each other
        const [here, there] = [Mine(), Mine()];
        const me = yield* Effect.provide(funded, here);
        const give = (amount: bigint) => Tx.send(Token(token).transfer(bob, amount));
        yield* Effect.provide(Tx.send(giving(token, me, 0n)), here);
        yield* Effect.gen(function* () {
          yield* give(1n);
          const used = BigInt(operations.at(-1)!.nonce) + 1n;
          yield* Effect.provide(give(2n), here);
          stale = `0x${used.toString(16).padStart(64, "0")}`;
          yield* give(3n);
        }).pipe(Effect.provide(there));
      }).pipe(lagging, provide);
      // the last one was refused, and signed again
      assert.deepStrictEqual(operations.map(laneOf), [0n, 0n, 0n, 0n, 1n]);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 6n);
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("of two programs: the one whose nonce is only taken waits, and is told", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        // built once each: what a program knows of its operations is in its signer
        const [here, there] = [yield* Layer.build(Mine()), yield* Layer.build(Mine())];
        const me = yield* Effect.provide(funded, here);
        const first = yield* Effect.provide(Tx.submit(giving(token, me, 0n)), here);
        yield* TestBundler.bundle;
        yield* Effect.provide(Tx.wait(first), here);
        const give = (amount: bigint) => Tx.submit(Token(token).transfer(bob, amount));
        const one = yield* Effect.provide(give(1n), here);
        // refused, since another operation is waiting with its nonce. Which one may run is not
        // known yet, and nothing is signed again
        const two = yield* Effect.provide(give(2n), there);
        yield* TestBundler.bundle;
        yield* Effect.provide(Tx.wait(one), here);
        const error = yield* Effect.provide(onceReplaced(Effect.flip(Tx.wait(two))), there);
        assert.strictEqual(error._tag, "TxDropped");
      }).pipe(provide);
      assert.deepStrictEqual(operations.map(laneOf), [0n, 0n, 0n]);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
    }).pipe(Effect.provide(Manual)),
  );
});

anvil("A smart account: a bundler that does not answer", (it) => {
  it.effect("is given the same operation again, and the calls run once", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      let lost = 0;
      // the bundler has the operation, and its answer does not come back
      const losing = between(
        (request) => (method, params) =>
          method === "eth_sendUserOperation" && lost++ === 0
            ? Effect.andThen(
                request(method, params),
                Effect.fail(
                  new TransportError.TransportError({
                    reason: { _tag: "Timeout" } as never,
                    message: "The bundler did not answer",
                  }),
                ),
              )
            : request(method, params),
      );
      yield* Effect.gen(function* () {
        yield* Tx.send(giving(token, yield* funded));
      }).pipe(Effect.provide(Mine()), losing, provide, Effect.provide(TestBundler.layer()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      assert.strictEqual(operations.length, 2);
      assert.deepStrictEqual(operations[0], operations[1]);
    }),
  );

  it.effect("or that forgot: the node says what became of the operation", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const forgetting = between(
        (request) => (method, params) =>
          method === "eth_getUserOperationReceipt" ? Effect.succeed(null) : request(method, params),
      );
      const [receipt] = yield* Effect.gen(function* () {
        return yield* Tx.send(giving(token, yield* funded));
      }).pipe(Effect.provide(Mine()), forgetting, Effect.provide(TestBundler.layer()));
      assert.strictEqual(receipt!.logs.length, 3);
    }),
  );

  it.effect("an operation is dropped, when the next one has its lane before anybody asks", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const pending = yield* Tx.submit(giving(token, me));
        assert(pending._tag === "Handle");
        const { status } = yield* Signer.Sender;
        yield* Tx.send(giving(token, me, 1n)).pipe(Effect.provide(Owned()));
        const next = yield* Tx.submit(Token(token).transfer(bob, 1n));
        assert.deepStrictEqual(operations.map(laneOf), [0n, 0n]);
        assert.strictEqual((yield* status(pending))._tag, "Dropped");
        // the operation that has the lane now is on its way: the next one is signed once, beside it
        yield* Tx.submit(Token(token).transfer(bob, 1n));
        assert.deepStrictEqual(operations.map(laneOf), [0n, 0n, 1n]);
        yield* TestBundler.bundle;
        yield* Tx.wait(next);
      }).pipe(Effect.provide(Mine()), provide);
    }).pipe(Effect.provide(Manual)),
  );
});

anvil("A smart account: what is refused", (it) => {
  it.effect("an account with nothing to pay with: what it has, and what it needs", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const me = yield* Signer.address;
      const { error, refusal } = yield* refused(Tx.send(giving(token, me)));
      assert.deepStrictEqual([refusal.reason._tag, refusal.code], ["CannotPay", "AA21"]);
      assert.match(
        error.message,
        new RegExp(
          `^The account ${me} has 0 ETH on Anvil, and this operation needs up to 0\\.00\\d+ ETH `,
        ),
      );
    }).pipe(Effect.provide(Owned())),
  );

  it.effect("the same, by a bundler that estimates nothing for an account with no ether", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      /** What Alto answers. Asked as if the account had ether, it estimates, or does not either. */
      const strict = (estimates: boolean) =>
        between((request) => (method, params) => {
          const [{ sender }, , override] = params as readonly [
            { readonly sender: Address.Address },
            unknown,
            StateOverride?,
          ];
          // it looks at the balance it is told, as it does at the one of the chain
          const rich = BigInt(override?.[sender]?.balance ?? 0) > ether;
          return method === "eth_estimateUserOperationGas" && !(estimates && rich)
            ? Effect.fail(RpcError.fromWire({ code: -32500, message: "AA21 didn't pay prefund" }))
            : request(method, params);
        });
      const sent = (estimates: boolean) =>
        Effect.gen(function* () {
          const me = yield* Signer.address;
          const { error, refusal } = yield* refused(Tx.send(giving(token, me)));
          assert.strictEqual(refusal.reason._tag, "CannotPay");
          return error.message.replace(me, "A").split(" (the")[0]!;
        }).pipe(Effect.provide(Mine()), strict(estimates));
      assert.match(
        yield* sent(true),
        /^The account A has 0 ETH on Anvil, and this operation needs up to 0\.00\d+ ETH$/,
      );
      // no amount that nobody knows
      assert.strictEqual(
        yield* sent(false),
        "The account A cannot pay for this operation on Anvil, with the 0 ETH it has",
      );
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("calls for another chain, and a key that no nonce has", () =>
    Effect.gen(function* () {
      const call = { to: bob, value: 0n, data: "0x" } as const;
      const elsewhere = Effect.flatMap(Signer.address, (from) =>
        Effect.flatMap(Signer.Sender, ({ submit }) =>
          submit({ calls: [call], atomic: false, from, chainId: 1 }),
        ),
      );
      const error = yield* Effect.flip(Effect.provide(elsewhere, Owned()));
      assert.deepStrictEqual(error._tag === "SignerError" && [error.reason._tag, error.message], [
        "ChainMismatch",
        "The calls are for chain 1, and the bundler is on chain 31337",
      ]);
      yield* setup;
      for (const firstNonceKey of [-1n, 1n << 192n]) {
        const Wrong = SmartAccount.signer(SmartAccount.coinbase(), { firstNonceKey }).pipe(
          Layer.provide([Signer.privateKey(key(0)), TestBundler.layer()]),
        );
        assert.include(
          (yield* Effect.flip(Effect.provide(Tx.send(call), Wrong))).message,
          "is no key of a nonce: a key is from 0 to 2^192 - 1",
        );
      }
    }),
  );

  it.effect("a signature of somebody who is no owner", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const me = yield* Effect.provide(
        Effect.gen(function* () {
          const me = yield* funded;
          yield* Tx.send(giving(token, me));
          return me;
        }),
        Owned(),
      );
      const { refusal } = yield* refused(Tx.send(Token(token).transfer(bob, 1n))).pipe(
        Effect.provide(Owned(1, { existing: { address: me, ownerIndex: 0 } })),
      );
      assert.deepStrictEqual([refusal.reason._tag, refusal.code], ["Signature", "AA24"]);
      // said before anything is asked: this key is not in the address
      const error = yield* Effect.flip(
        Effect.provide(Signer.address, Owned(1, { owners: [accounts[0]!.address] })),
      );
      assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "Unauthorized");
    }),
  );

  it.effect("what an operation has no place for, before anything is asked", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const one = Token(token).transfer(bob, 1n);
      const reasons = [
        yield* Effect.flip(Tx.send({ data: "0x00" })),
        yield* Effect.flip(Tx.send(one, { fields: { nonce: 4 } })),
        yield* Effect.flip(
          Tx.send(one, {
            fields: { sidecar: new Blob.Sidecar({ blobs: [], commitments: [], proofs: [] }) },
          }),
        ),
        yield* Effect.flip(
          Tx.send(one, { capabilities: { paymasterService: { url: "https://example.com" } } }),
        ),
        yield* Effect.flip(Signer.signTransaction(one)),
      ];
      assert.deepStrictEqual(
        reasons.map((error) => error._tag === "TxUnsupported" && error.reason._tag),
        ["Creation", "Signing", "Signing", "Capability", "Signing"],
      );
    }).pipe(Effect.provide(Owned())),
  );

  it.effect("a list with one of those as a whole: no call of it goes out", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const calls = giving(token, me);
        const paid = { paymasterService: { url: "https://example.com" } };
        const refused = [
          yield* Effect.flip(Tx.send([...calls, { data: "0x00" }])),
          yield* Effect.flip(Tx.send(calls, { fields: { nonce: 4 } })),
          yield* Effect.flip(Tx.send(calls, { fields: [{}, { nonce: 4 }] as never })),
          yield* Effect.flip(Tx.send(calls, { capabilities: paid })),
        ];
        assert.deepStrictEqual(
          refused.map((error) => error._tag === "TxUnsupported" && error.reason._tag),
          ["Creation", "Signing", "Signing", "Capability"],
        );
      }).pipe(Effect.provide(Mine()), provide);
      assert.strictEqual(operations.length, 0);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 0n);
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("fields for each call: the calls go one by one, each with its own", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const calls = giving(token, yield* funded);
        const fields = [{ gas: 111_111n }, { gas: 222_222n }];
        yield* Tx.send(calls, { fields });
        const error = yield* Effect.flip(Tx.send(calls, { fields, batch: "atomic" }));
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Atomic");
      }).pipe(Effect.provide(Mine()), provide);
      assert.deepStrictEqual(
        operations.map(({ callGasLimit }) => Number(callGasLimit)),
        [111_111, 222_222],
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(TestBundler.layer())),
  );
});
