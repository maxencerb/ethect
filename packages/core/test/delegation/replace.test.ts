/**
 * What takes the place of a transaction in which its account delegates: two nonces are its own. And
 * of one that carries blobs, whose nonce only blobs can take.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { parseTransaction } from "viem";
import { type Hash, type Hex, Signer, type Transport, Tx } from "../../src/index.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { Alice, alice, bob, keyOf } from "../signer/local/kit.ts";
import { nonceOf, pool, send, set } from "../signer/local/pool.ts";

/** Fees high enough that nothing is asked of the node. */
const fees = { maxFeePerGas: 10n ** 12n, maxPriorityFeePerGas: 10n ** 11n };

/** Runs an effect on a node a test writes, with alice's key. */
const on = <A, E>(body: (node: ReturnType<typeof pool>) => Effect.Effect<A, E, any>) => {
  const node = pool();
  return body(node).pipe(Effect.provide(Alice), node.provide) as Effect.Effect<A, E>;
};

const pays = (fields: Tx.Fields = {}) =>
  Tx.submit({ to: bob.address, value: 7n }, { fields: { ...set, ...fields } });
const delegates = pays().pipe(Tx.delegate(simple7702.address));

/** The nonces of what the node was sent, in order. */
const nonces = (sends: ReadonlyArray<Hex.Hex>) => sends.map(nonceOf);

/** Neither is sent, and why. */
const refused = Effect.fnUntraced(function* (
  replace: Effect.Effect<Tx.Pending, Tx.Failure<unknown>, Signer.Sender | Transport.Transport>,
) {
  const failure = yield* Effect.flip(replace);
  assert(failure._tag === "TxUnsupported");
  assert.strictEqual(failure.reason._tag, "Replacement");
  return failure.message;
});

describe("a transaction in which its account delegates", () => {
  it.effect("is sped up with its authorization, and the next one goes after both nonces", () =>
    on((node) =>
      Effect.gen(function* () {
        const pending = yield* delegates;
        const raised = yield* Tx.speedUp(pending, { fees });
        yield* send();
        assert.deepStrictEqual(nonces(node.sends), [0, 0, 2]);
        const [was, is] = node.sends.map((raw) => parseTransaction(raw));
        assert.deepStrictEqual(is!.authorizationList, was!.authorizationList);
        assert.strictEqual(is!.value, 7n);
        assert.isTrue(is!.maxFeePerGas! > was!.maxFeePerGas!);
        assert.deepStrictEqual(raised.contents, (pending as Tx.Transactions).contents);
        assert.deepStrictEqual(raised.others, [(pending as Tx.Transactions).hashes]);
      }),
    ),
  );

  it.effect("is sped up after a reload too", () =>
    on((node) =>
      Effect.gen(function* () {
        const pending = Option.getOrThrow(yield* Tx.fromJson(Tx.toJson(yield* delegates)));
        yield* Signer.Nonces.reset(alice.address);
        yield* Tx.speedUp(pending, { fees });
        yield* send();
        assert.deepStrictEqual(nonces(node.sends), [0, 0, 2]);
      }),
    ),
  );

  it.effect("keeps both nonces when the node refuses the raise", () =>
    on((node) =>
      Effect.gen(function* () {
        const pending = yield* delegates;
        node.state.refuses = () => "insufficient funds for gas * price + value";
        yield* Effect.flip(Tx.speedUp(pending, { fees }));
        node.state.refuses = () => undefined;
        yield* send();
        assert.deepStrictEqual(nonces(node.sends), [0, 0, 2]);
      }),
    ),
  );

  it.effect("is not cancelled: an empty transaction would leave the second nonce", () =>
    on((node) =>
      Effect.gen(function* () {
        const pending = yield* delegates;
        assert.include(yield* refused(Tx.cancel(pending)), "takes two nonces");
        assert.strictEqual(node.sends.length, 1);
      }),
    ),
  );

  it.effect("is cancelled when the authorization is of another account", () =>
    on((node) =>
      Effect.gen(function* () {
        const authorization = yield* Signer.signAuthorization(simple7702.address, {
          nonce: 0,
        }).pipe(Effect.provide(Signer.privateKey(keyOf(bob))));
        yield* Tx.cancel(yield* pays({ authorizationList: [authorization] }), { fees });
        yield* send();
        assert.deepStrictEqual(nonces(node.sends), [0, 0, 1]);
        assert.isUndefined(parseTransaction(node.sends[1]!).authorizationList);
      }),
    ),
  );
});

describe("a transaction that carries blobs", () => {
  it.effect("is neither sped up nor cancelled: the pending does not hold them", () =>
    on((node) =>
      Effect.gen(function* () {
        const sent = (yield* pays()) as Tx.Transactions;
        // as `Tx.submit` writes one: the names of the blobs, and not the blobs
        const blobVersionedHashes = [`0x01${"00".repeat(31)}` as Hash.Hash];
        const pending = { ...sent, fields: [{ ...sent.fields![0], blobVersionedHashes }] };
        for (const replace of [Tx.speedUp, Tx.cancel]) {
          assert.include(yield* refused(replace(pending)), "`sidecar`");
        }
        assert.strictEqual(node.sends.length, 1);
      }),
    ),
  );
});
