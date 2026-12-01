import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Hex, Tx } from "../../../src/index.ts";
import { alice, gives, HASH, node, over, paramsOf, refuses, wallet } from "./scripted.ts";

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
        assert.deepStrictEqual(yield* standing(status), { _tag: "pending" });
      }).pipe(node()),
    );
  }

  for (const status of [200, 201, 299]) {
    it.effect(`${status} is included, with the hashes of its receipts`, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* standing(status, [receipt(HASH), receipt(OTHER)]), {
          _tag: "included",
          hashes: [HASH, OTHER],
        });
      }).pipe(node()),
    );
  }

  for (const status of [400, 401, 499]) {
    it.effect(`${status} is dropped`, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* standing(status), { _tag: "dropped" });
      }).pipe(node()),
    );
  }

  for (const status of [500, 599, 600, 699]) {
    it.effect(`${status} is reverted, with the hashes`, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* standing(status, [receipt(HASH, "0x0")]), {
          _tag: "reverted",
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
        assert.strictEqual(error.reason, "UnknownBatch");
        // what the wallet answered, and a sentence that does not say the batch is over
        assert.strictEqual(error.cause?.reason._tag, "UnknownBundleId");
        assert.include(error.message, "The wallet does not know the batch 0xfeed");
        assert.include(error.message, "may still be mined");
      }).pipe(node()),
  );

  it.effect("reads a status that has neither `version` nor `atomic`", () =>
    Effect.gen(function* () {
      // a wallet that leaves them out still says where its batch stands
      const sparse = { id: handle.id, chainId: "0x1", status: 200, receipts: [receipt(HASH)] };
      const signer = yield* over(wallet({ wallet_getCallsStatus: gives(sparse) }));
      assert.deepStrictEqual(yield* signer.status(handle), { _tag: "included", hashes: [HASH] });
    }).pipe(node()),
  );

  it.effect("passes on hashes and nothing else: no receipt means no hash", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* standing(200), { _tag: "included", hashes: [] });
    }).pipe(node()),
  );

  for (const status of [0, 99, 300, 700, 5730]) {
    it.effect(`${status} is no status of EIP-5792: a SignerError`, () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(standing(status));
        assert.strictEqual(error.reason, "Unknown");
        assert.include(error.message, String(status));
      }).pipe(node()),
    );
  }

  for (const [code, reason] of [
    [4100, "Unauthorized"],
    [4900, "Disconnected"],
    [4901, "Disconnected"],
    [-32601, "Unknown"],
    [4001, "Unknown"],
  ] as const) {
    it.effect(`${code} from the wallet is SignerError ${reason}`, () =>
      Effect.gen(function* () {
        const signer = yield* over(wallet({ wallet_getCallsStatus: refuses(code) }));
        const error = yield* Effect.flip(signer.status(handle));
        assert.strictEqual(error.reason, reason);
        assert.strictEqual(error.cause?.code, code);
      }).pipe(node()),
    );
  }

  it.effect("refuses a handle another kind of signer gave, and asks nothing", () =>
    Effect.gen(function* () {
      const provider = answering(200);
      const signer = yield* over(provider);
      const error = yield* Effect.flip(signer.status({ ...handle, kind: "batch" }));
      assert.strictEqual(error.reason, "Unknown");
      assert.include(error.message, '"batch"');
      assert.deepStrictEqual(provider.requests, []);
    }).pipe(node()),
  );
});
