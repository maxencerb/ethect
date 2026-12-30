import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { CodecError, type Hex, type Tx } from "../../../src/index.ts";
import { alice, ambire, gives, HASH, node, over, paramsOf, refuses, wallet } from "./scripted.ts";

const handle: Tx.Handle = {
  _tag: "Handle",
  kind: "eip5792",
  id: "0xfeed",
  from: alice,
  chainId: 1,
};

const OTHER: Hex.Hex = `0x${"0d".repeat(32)}`;

/** A receipt of a batch, as the wire carries it. */
const receipt = (transactionHash: string, status = "0x1") => ({
  logs: [],
  status,
  blockHash: `0x${"b1".repeat(32)}`,
  blockNumber: "0x10",
  gasUsed: "0x5208",
  transactionHash,
});

/** What the wallet says of the batch, with `status` and those receipts. */
const answering = (status: number, receipts?: ReadonlyArray<unknown>) =>
  wallet({
    wallet_getCallsStatus: gives({
      version: "2.0.0",
      id: handle.id,
      chainId: "0x1",
      status,
      atomic: true,
      ...(receipts === undefined ? {} : { receipts }),
    }),
  });

const standing = (status: number, receipts?: ReadonlyArray<unknown>) =>
  Effect.flatMap(over(answering(status, receipts)), (signer) => signer.status(handle));

describe("Signer.wallet: where a batch stands", () => {
  it.effect("asks the wallet with the id of the handle", () =>
    Effect.gen(function* () {
      const provider = answering(100);
      const signer = yield* over(provider);
      yield* signer.status(handle);
      assert.deepStrictEqual(paramsOf(provider, "wallet_getCallsStatus"), [["0xfeed"]]);
    }).pipe(node()),
  );

  for (const status of [100, 101, 199]) {
    it.effect(`${status} is pending`, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* standing(status), { _tag: "Pending" });
      }).pipe(node()),
    );
  }

  for (const status of [200, 201, 299]) {
    it.effect(`${status} is included, with the hashes of its receipts`, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* standing(status, [receipt(HASH), receipt(OTHER)]), {
          _tag: "Included",
          hashes: [HASH, OTHER],
        });
      }).pipe(node()),
    );
  }

  it.effect("a transaction is given once, by a wallet that repeats its receipt for each call", () =>
    Effect.gen(function* () {
      const repeated = [receipt(HASH), receipt(HASH), receipt(OTHER), receipt(HASH)];
      const given = yield* standing(200, repeated);
      assert.deepStrictEqual(given, { _tag: "Included", hashes: [HASH, OTHER] });
    }).pipe(node()),
  );

  for (const status of [400, 401, 499, 500, 600]) {
    it.effect(`${status} with no receipt is no status: the batch may still be on its way`, () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(standing(status));
        assert.strictEqual(error._tag, "SignerError");
        assert.strictEqual(error.reason._tag, "UnknownBatch");
        assert.strictEqual(
          error.message,
          `The wallet says it gave up on the batch 0xfeed (status ${status}). Some wallets say so of one that is still on its way`,
        );
      }).pipe(node()),
    );
  }

  it.effect("-32602 for an id the wallet gave: it does not know it", () =>
    Effect.gen(function* () {
      const signer = yield* over(wallet({ wallet_getCallsStatus: refuses(-32602) }));
      const error = yield* Effect.flip(signer.status(handle));
      assert.strictEqual(error.reason._tag, "UnknownBatch");
      assert.include(error.message, "The wallet does not know the batch 0xfeed");
    }).pipe(node()),
  );

  // Uniswap says 400 of a batch that was mined and reverted, where EIP-5792 has 500
  for (const status of [400, 499, 500, 599, 600, 699]) {
    it.effect(`${status} with a receipt is reverted, with the hashes`, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* standing(status, [receipt(HASH, "0x0")]), {
          _tag: "Reverted",
          hashes: [HASH],
        });
      }).pipe(node()),
    );
  }

  it.effect(
    "5730, an id the wallet does not know, is no status: the batch may still be mined",
    () =>
      Effect.gen(function* () {
        const signer = yield* over(wallet({ wallet_getCallsStatus: refuses(5730) }));
        const error = yield* Effect.flip(signer.status(handle));
        assert.strictEqual(error._tag, "SignerError");
        assert.strictEqual(error.reason._tag, "UnknownBatch");
        // what the wallet answered, and a sentence that does not say the batch is over
        assert.strictEqual(
          error.cause?._tag === "RpcError" && error.cause.reason._tag,
          "UnknownBundleId",
        );
        assert.include(error.message, "The wallet does not know the batch 0xfeed");
        assert.include(error.message, "may still be mined");
      }).pipe(node()),
  );

  it.effect("reads a status that has neither `version` nor `atomic`", () =>
    Effect.gen(function* () {
      // a wallet that leaves them out still says where its batch stands
      const sparse = { id: handle.id, chainId: "0x1", status: 200, receipts: [receipt(HASH)] };
      const signer = yield* over(wallet({ wallet_getCallsStatus: gives(sparse) }));
      assert.deepStrictEqual(yield* signer.status(handle), { _tag: "Included", hashes: [HASH] });
    }).pipe(node()),
  );

  it.effect("passes on hashes and nothing else: no receipt means no hash", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* standing(200), { _tag: "Included", hashes: [] });
    }).pipe(node()),
  );

  for (const status of [0, 99, 300, 700, 5730]) {
    it.effect(`${status} is no status of EIP-5792: a SignerError`, () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(standing(status));
        assert.strictEqual(error.reason._tag, "Unknown");
        assert.include(error.message, String(status));
      }).pipe(node()),
    );
  }

  for (const [code, reason] of [
    [4100, "Unauthorized"],
    [4900, "Disconnected"],
    [4901, "Disconnected"],
    [-32601, "UnknownBatch"],
    [-32004, "UnknownBatch"],
    [4200, "UnknownBatch"],
    [4001, "Unknown"],
  ] as const) {
    it.effect(`${code} from the wallet is SignerError ${reason}`, () =>
      Effect.gen(function* () {
        const signer = yield* over(wallet({ wallet_getCallsStatus: refuses(code) }));
        const error = yield* Effect.flip(signer.status(handle));
        assert.strictEqual(error.reason._tag, reason);
        assert.strictEqual(error.cause?._tag === "RpcError" && error.cause.code, code);
      }).pipe(node()),
    );
  }

  it.effect("refuses a handle another kind of signer gave, and asks nothing", () =>
    Effect.gen(function* () {
      const provider = answering(200);
      const signer = yield* over(provider);
      const error = yield* Effect.flip(signer.status({ ...handle, kind: "batch" }));
      assert.strictEqual(error.reason._tag, "UnknownBatch");
      assert.include(error.message, '"batch"');
      assert.deepStrictEqual(provider.requests, []);
    }).pipe(node()),
  );
});

/** Where the batch stands, by what the wallet answers: the answer as it is, `undefined`s kept. */
const reading = (answer: unknown) =>
  Effect.flatMap(over(wallet({ wallet_getCallsStatus: gives(answer) })), (signer) =>
    signer.status(handle),
  );

describe("Signer.wallet: a status as wallets answer it", () => {
  it.effect("Ambire's: a bare status while pending, then an id that is an object", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* reading(ambire.pending), { _tag: "Pending" });
      const included = ambire.included({
        transactionHash: HASH,
        blockHash: `0x${"b1".repeat(32)}`,
        blockNumber: 39_000_000,
      });
      assert.deepStrictEqual(yield* reading(included), { _tag: "Included", hashes: [HASH] });
    }).pipe(node()),
  );

  it.effect("a key set to `undefined` is an absent key", () =>
    Effect.gen(function* () {
      const absent = {
        version: undefined,
        id: undefined,
        chainId: undefined,
        atomic: undefined,
        capabilities: undefined,
      };
      assert.deepStrictEqual(yield* reading({ ...absent, status: 100, receipts: undefined }), {
        _tag: "Pending",
      });
      assert.deepStrictEqual(
        yield* reading({ ...absent, status: 200, receipts: [receipt(HASH)] }),
        {
          _tag: "Included",
          hashes: [HASH],
        },
      );
    }).pipe(node()),
  );

  // The batch is on its way or mined: nothing beside where it stands costs the answer.
  for (const other of [null, 1, "2", [], { list: [1] }]) {
    it.effect(`${JSON.stringify(other)} in place of what is not needed is left out`, () =>
      Effect.gen(function* () {
        const beside = {
          version: other,
          id: other,
          chainId: other,
          atomic: other,
          capabilities: other,
        };
        const answer = { ...beside, status: 200, receipts: [receipt(HASH)] };
        assert.deepStrictEqual(yield* reading(answer), { _tag: "Included", hashes: [HASH] });
      }).pipe(node()),
    );
  }

  it.effect("EIP-5792 v1's words: PENDING is 100, CONFIRMED is 200", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* reading({ status: "PENDING" }), { _tag: "Pending" });
      assert.deepStrictEqual(yield* reading({ status: "CONFIRMED", receipts: [receipt(HASH)] }), {
        _tag: "Included",
        hashes: [HASH],
      });
    }).pipe(node()),
  );

  for (const [what, answer, where] of [
    ["no status", { id: handle.id, chainId: "0x1", receipts: [] }, '["status"]'],
    ["a status no EIP-5792 had", { status: "DONE" }, '["status"]'],
    [
      "a receipt whose hash is not 32 bytes",
      { status: 200, receipts: [receipt("0x7e7e")] },
      '["receipts"][0]["transactionHash"]',
    ],
  ] as const) {
    it.effect(`refuses ${what}, and the failure holds the answer as it was sent`, () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(reading(answer));
        assert.strictEqual(error.reason._tag, "Unknown");
        assert.match(
          error.message,
          /^The wallet answered wallet_getCallsStatus in a shape EIP-5792 does not allow: /,
        );
        assert.include(error.message, where);
        const cause = error.cause;
        assert.instanceOf(cause, CodecError.CodecError);
        assert.strictEqual(cause.method, "wallet_getCallsStatus");
        assert.strictEqual(cause.on, "result");
        assert.deepStrictEqual(cause.value, answer);
        // the answer is on the failure, not in its message
        assert.notInclude(cause.message, JSON.stringify(answer));
      }).pipe(node()),
    );
  }
});
