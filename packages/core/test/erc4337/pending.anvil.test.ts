/**
 * A signed operation as text: a page stores it, a reload reads it back, and it is sent again. It
 * runs once, however often that is.
 */
import { assert } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { anvil as anvilChain } from "../../src/chains.ts";
import { EntryPoint, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { type Address, type Hash, RpcError, Signer, Tx } from "../../src/index.ts";
import { Evm } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import { building } from "../harness/building.ts";
import { onceReplaced } from "../tx/kit.ts";
import {
  arrived,
  between,
  bob,
  bundled,
  funded,
  giving,
  key,
  lookAt,
  Mine,
  Owned,
  recorded,
  setup,
} from "./kit.ts";

const Manual = TestBundler.layer({ manual: true });

/** What a page that is opened again reads of what it stored: text, and nothing else. */
const reloaded = (pending: Tx.Pending): Tx.Pending =>
  Option.getOrThrow(Effect.runSync(Tx.fromJson(Tx.toJson(pending))));

/** Signs calls with the functions, one at a time. */
const signed = Effect.fnUntraced(
  function* (calls: Parameters<typeof UserOperation.prepare>[1]) {
    const account = yield* SmartAccount.coinbase();
    const operation = yield* UserOperation.sign(
      account,
      yield* UserOperation.prepare(account, calls),
    );
    const { entryPoint } = account;
    return yield* UserOperation.pending(operation, { entryPoint, chainId: anvilChain.id });
  },
  Effect.provide(Signer.privateKey(key(0))),
);

anvil("An operation that was stored", (it) => {
  it.effect("before it was sent: each page sends the same one, and it runs once", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      const pending = yield* Effect.gen(function* () {
        return yield* signed(giving(token, yield* funded));
      }).pipe(Effect.provide(Mine()));
      assert.isEmpty(operations);
      const receipts = [];
      for (const _ of [1, 2, 3]) {
        const [receipt] = yield* UserOperation.send(reloaded(pending)).pipe(
          Effect.flatMap(Tx.wait),
          Effect.provide(Mine()),
          provide,
        );
        receipts.push(receipt!.transactionHash);
      }
      assert.lengthOf(operations, 3);
      assert.deepStrictEqual(operations[1], operations[0]);
      assert.deepStrictEqual(operations[2], operations[0]);
      assert.strictEqual(new Set(receipts).size, 1);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("a refusal after a reload leaves the first send on its way", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const pending = yield* Tx.submit(giving(token, yield* funded));
      const refused = yield* Effect.flip(
        UserOperation.send(reloaded(pending)).pipe(
          between(
            (request) => (method, params) =>
              method === "eth_sendUserOperation"
                ? Effect.fail(
                    RpcError.fromWire({ code: -32500, message: "AA21 didn't pay prefund" }),
                  )
                : request(method, params),
          ),
        ),
      );
      assert.strictEqual(refused._tag, "UserOperationRefused");
      yield* bundled;
      yield* Tx.wait(pending);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(Mine()), Effect.provide(Manual)),
  );

  it.effect("and that the bundler lost: what Tx.submit gave is sent again", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const pending = yield* Effect.gen(function* () {
        const before = yield* Evm.snapshot();
        const pending = yield* Tx.submit(giving(token, yield* funded));
        yield* Evm.revert(before);
        return pending;
      }).pipe(Effect.provide(Owned()));
      // this one was never told of it
      yield* Effect.gen(function* () {
        yield* funded;
        assert.strictEqual((yield* lookAt(pending))._tag, "Pending");
        yield* UserOperation.send(reloaded(pending));
        yield* bundled;
        yield* Tx.wait(reloaded(pending));
      }).pipe(Effect.provide(Mine()), Effect.provide(Manual));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }),
  );

  // The nonce is in what was stored. By its hash alone, nobody can say that it never runs.
  for (const [name, isThere] of [
    ["another one used its nonce", true],
    ["another one deployed its account", false],
  ] as const) {
    it.effect(`will never run once ${name}: that is known after a reload`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const { me, pending } = yield* Effect.gen(function* () {
          const me = yield* funded;
          if (isThere) yield* Tx.send(giving(token, me, 0n)).pipe(Effect.provide(Owned()));
          return { me, pending: yield* Tx.submit(giving(token, me)) };
        }).pipe(Effect.provide(Mine()));
        const Other = isThere
          ? Owned()
          : SmartAccount.signer(SmartAccount.coinbase(), { firstNonceKey: 1_000n }).pipe(
              Layer.provide([Signer.privateKey(key(0)), TestBundler.layer()]),
            );
        const [other] = yield* Tx.send(giving(token, me, 1n)).pipe(Effect.provide(Other));
        yield* Effect.gen(function* () {
          const error = yield* onceReplaced(Effect.flip(Tx.wait(reloaded(pending))));
          assert.instanceOf(error, Tx.Dropped);
          assert.strictEqual(error.replacedBy, other!.transactionHash);
          // a bundler that never had it refuses it, and that is no doubt
          const again = yield* Effect.flip(UserOperation.send(reloaded(pending))).pipe(
            Effect.provide(TestBundler.layer()),
          );
          assert.strictEqual(again._tag, "UserOperationRefused");
          assert(pending._tag === "Handle");
          const { signed: _, ...byHash } = pending;
          assert.strictEqual((yield* lookAt(byHash))._tag, "Pending");
        }).pipe(Effect.provide(Mine()));
        assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
      }).pipe(Effect.provide(Manual)),
    );
  }

  it.effect(
    "is not said to be replaced by the signer of another account, whose nonce is used",
    () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const pending = yield* Effect.gen(function* () {
          const me = yield* funded;
          yield* Tx.send(giving(token, me, 0n)).pipe(Effect.provide(Owned()));
          return yield* Tx.submit(giving(token, me));
        }).pipe(Effect.provide(Mine()));
        yield* Effect.gen(function* () {
          const me = yield* funded;
          for (const amount of [0n, 1n]) {
            yield* Tx.send(giving(token, me, amount)).pipe(Effect.provide(Owned(1)));
          }
          assert.strictEqual((yield* lookAt(reloaded(pending)))._tag, "Pending");
        }).pipe(Effect.provide(Mine(1)));
        yield* bundled;
        yield* Effect.provide(Tx.wait(reloaded(pending)), Mine());
        assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
      }).pipe(Effect.provide(Manual)),
  );

  it.effect("is in no block while the node builds the one of its receipt", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = building();
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(giving(token, yield* funded));
        yield* arrived(token);
        const look = node.provide(lookAt(reloaded(pending)));
        // the bundler names its transaction, and that block may be made again without it
        assert.strictEqual((yield* look)._tag, "Pending");
        node.sealed = true;
        assert.strictEqual((yield* look)._tag, "Included");
      }).pipe(Effect.provide(Mine()));
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("is not sent when the text is not that of its hash, or of its chain", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      const mint = (to: Address.Address) => [Token(token).mint(to, 4n)];
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const [pending, other] = [yield* signed(mint(bob)), yield* signed(mint(me))];
        const text = pending.signed!;
        const { signed: _, ...byHash } = pending;
        for (const wrong of [
          byHash,
          { ...pending, signed: other.signed! },
          { ...pending, signed: "" },
          { ...pending, signed: "{" },
          { ...pending, signed: text.replace(/^6/, "7") },
          // the nonce comes after the version and the entry point
          { ...pending, signed: text.replace(/^(6\.[^.]+)\.[^.]+/, "$1.AQ") },
          { ...pending, kind: "erc5792" },
          // another chain gives another hash
          { ...pending, chainId: 1 },
          {
            _tag: "Transactions",
            hashes: [pending.id as Hash.Hash],
            from: me,
            chainId: anvilChain.id,
          } as const,
        ] satisfies ReadonlyArray<Tx.Pending>) {
          const error = yield* Effect.flip(UserOperation.send(wrong));
          assert.strictEqual(error._tag, "AbiError", JSON.stringify(wrong));
        }
        const { address, ...account } = yield* SmartAccount.coinbase().pipe(
          Effect.provide(Signer.privateKey(key(0))),
        );
        const operation = yield* UserOperation.sign(
          { address, ...account },
          yield* UserOperation.prepare({ address, ...account }, mint(bob)),
        );
        const elsewhere = yield* UserOperation.pending(operation, {
          entryPoint: EntryPoint.v06,
          chainId: 1,
        });
        const error = yield* Effect.flip(UserOperation.send(elsewhere));
        assert(error._tag === "SignerError");
        assert.strictEqual(error.reason._tag, "ChainMismatch");
        assert.isEmpty(operations);
        // and the one that all of these were made of is a good one
        yield* UserOperation.send(pending);
        yield* arrived(token);
      }).pipe(Effect.provide(Mine()), provide);
    }).pipe(Effect.provide(TestBundler.layer())),
  );
});
