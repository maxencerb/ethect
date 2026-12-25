/**
 * A frame transaction, as a node knows it. Its shape is that of the clients that run EIP-8141
 * (geth, reth and ethrex, `hegota-devnet-1`): what they leave out is absent, whether they say
 * `null` or nothing.
 */
import { Effect, Option, Result, Schema } from "effect";
import { ask } from "../../internal/ask.ts";
import type { _ } from "../../internal/names.ts";
import { nullish } from "../../internal/schema.ts";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Quantity from "../../primitives/Quantity.ts";
import * as Method from "../../rpc/Method.ts";
import * as Log from "../../rpc/shapes/chain/Log.ts";
import * as CoreReceipt from "../../rpc/shapes/chain/Receipt.ts";
import type * as Transport from "../../transport/service.ts";
import type { Outcome, Receipt, Signed } from "../FrameTx.ts";
import { FrameTxInvalid } from "./errors.ts";
import { spec, TYPE } from "./protocol.ts";
import { isAtomic, proofsOf, separated } from "./read.ts";

/** Anything else a node knows by a hash: a transaction of another type, and its receipt. */
const otherSchema = Schema.Struct({ type: nullish(Schema.String) });

const transactionSchema = Schema.Struct({
  chainId: Quantity.numberSchema,
  nonce: Quantity.schema,
  // empty in the text, and left out by two clients of the three
  nonceKeys: nullish(Schema.Array(Quantity.schema)),
  from: Address.wireSchema,
  frames: Schema.Array(
    Schema.Struct({
      mode: Quantity.schema,
      flags: Quantity.schema,
      target: nullish(Address.wireSchema),
      executionGas: Quantity.schema,
      stateGas: Quantity.schema,
      value: Quantity.schema,
      data: Hex.schema,
    }),
  ),
  maxFee: Quantity.schema,
  maxPriorityFeePerGas: Quantity.schema,
  blobVersionedHashes: nullish(Schema.Array(Hash.schema)),
});

const frameReceiptSchema = Schema.Struct({
  status: Quantity.schema,
  executionGasUsed: Quantity.schema,
  stateGasUsed: Quantity.schema,
  logs: Schema.Array(Log.schema),
});

const receiptSchema = Schema.Struct({
  ...CoreReceipt.schema.fields,
  payer: Address.wireSchema,
  frameReceipts: Schema.Array(frameReceiptSchema),
});

const getTransaction = Method.make<[hash: _]>()(
  "eth_getTransactionByHash",
  [Hash.schema],
  Schema.NullOr(Schema.Union([transactionSchema, otherSchema])),
);

const getReceipt = Method.make<[hash: _]>()(
  "eth_getTransactionReceipt",
  [Hash.schema],
  Schema.NullOr(Schema.Union([receiptSchema, otherSchema])),
);

/** What has none of the fields a frame transaction has here. */
const another = (hash: Hash.Hash, { type = "0x0" }: typeof otherSchema.Type) =>
  Result.fail(
    new FrameTxInvalid({
      message:
        Number(type) === TYPE
          ? `${hash} is a frame transaction, and the node writes it in a shape that is not understood: it follows another text than the one of ${spec.date}`
          : `${hash} is of type ${type}: it is no frame transaction`,
    }),
  );

const read = (
  hash: Hash.Hash,
  found: typeof transactionSchema.Type | typeof otherSchema.Type,
): Result.Result<Signed, FrameTxInvalid> => {
  if (!("frames" in found)) return another(hash, found);
  const { chainId, nonce, from, maxFee, maxPriorityFeePerGas } = found;
  const { nonceKeys = [], blobVersionedHashes = [] } = found;
  const written = found.frames.map(({ executionGas, stateGas, ...frame }) => ({
    ...frame,
    gas: { execution: executionGas, state: stateGas },
  }));
  return Result.map(separated(written), (separated) => ({
    chainId,
    nonce,
    sender: from,
    ...separated,
    maxFee,
    maxPriorityFeePerGas,
    ...(nonceKeys.length > 0 && { nonceKeys }),
    ...(blobVersionedHashes.length > 0 && { blobVersionedHashes }),
  }));
};

/** Whether the node has a transaction, whatever its shape. */
export const has = (
  hash: Hash.Hash,
): Effect.Effect<boolean, Transport.Error, Transport.Transport> =>
  Effect.map(ask(getTransaction(hash)), (found) => found !== null);

/** Whether a transaction is in a block, whatever its shape. */
export const isMined = (
  hash: Hash.Hash,
): Effect.Effect<boolean, Transport.Error, Transport.Transport> =>
  Effect.map(ask(getReceipt(hash)), (found) => found !== null);

/** The transaction of a hash: none when the node does not know it. */
export const transaction = (
  hash: Hash.Hash,
): Effect.Effect<Option.Option<Signed>, FrameTxInvalid | Transport.Error, Transport.Transport> =>
  Effect.flatMap(ask(getTransaction(hash)), (found) =>
    found === null
      ? Effect.succeedNone
      : Effect.fromResult(Result.map(read(hash, found), Option.some)),
  );

/** The statuses of a frame. Any other is of a later text. */
const [FAILED, SUCCEEDED, SKIPPED] = [0n, 1n, 2n];

/**
 * What became of each frame. A frame that succeeded in a batch that did not keeps the status of
 * a success: the statuses of the whole batch say that it was undone.
 */
const outcomes = (
  atomic: ReadonlyArray<boolean>,
  receipts: ReadonlyArray<typeof frameReceiptSchema.Type>,
): ReadonlyArray<Outcome> => {
  let batch = 0;
  // a batch goes on for as long as its frames say so: the last one does not
  const batches = atomic.map((goesOn) => (goesOn ? batch : batch++));
  const undone = new Set(batches.filter((_, index) => receipts[index]?.status === FAILED));
  const outcomeOf = (status: bigint, index: number): Outcome["outcome"] => {
    if (status === FAILED) return "failed";
    if (status === SKIPPED) return "skipped";
    if (status !== SUCCEEDED) return `0x${status.toString(16)}`;
    return undone.has(batches[index]!) ? "rolledBack" : "succeeded";
  };
  return receipts.map(({ status, executionGasUsed, stateGasUsed, logs }, index) => ({
    outcome: outcomeOf(status, index),
    gasUsed: { execution: executionGasUsed, state: stateGasUsed },
    logs,
  }));
};

/**
 * A transaction as the node gives it, and its receipt. `null` when it is in no block. The frames
 * are read as they are written: a receipt is there whatever a later text puts in them.
 */
const inBlock = Effect.fnUntraced(function* (hash: Hash.Hash) {
  const { sent, found } = yield* Effect.all(
    { sent: ask(getTransaction(hash)), found: ask(getReceipt(hash)) },
    { concurrency: "unbounded" },
  );
  if (sent === null || found === null) return null;
  if (!("frames" in sent)) return yield* Effect.fromResult(another(hash, sent));
  if (!("frameReceipts" in found)) return yield* Effect.fromResult(another(hash, found));
  const { frameReceipts, ...rest } = found;
  if (frameReceipts.length !== sent.frames.length) {
    return yield* new FrameTxInvalid({
      message: `${hash} has ${sent.frames.length} frames, and the node gives ${frameReceipts.length} receipts for them`,
    });
  }
  const proofs = proofsOf(sent.frames);
  const all = outcomes(
    // the flags of a proof are its own: no proof goes with another
    sent.frames.map(({ flags }, index) => index >= proofs && isAtomic(flags)),
    frameReceipts,
  );
  const receipt: Receipt = { ...rest, proofs: all.slice(0, proofs), frames: all.slice(proofs) };
  return { sent, receipt };
});

/** The receipt of a hash: none when it is in no block. */
export const receipt = (
  hash: Hash.Hash,
): Effect.Effect<Option.Option<Receipt>, FrameTxInvalid | Transport.Error, Transport.Transport> =>
  Effect.map(inBlock(hash), (found) => Option.fromNullishOr(found?.receipt));

/** A transaction that is in a block, and its receipt. `null` when it is in none. */
export const mined = (
  hash: Hash.Hash,
): Effect.Effect<
  { readonly transaction: Signed; readonly receipt: Receipt } | null,
  FrameTxInvalid | Transport.Error,
  Transport.Transport
> =>
  Effect.flatMap(inBlock(hash), (found) =>
    found === null
      ? Effect.succeed(null)
      : Effect.fromResult(
          Result.map(read(hash, found.sent), (transaction) => ({
            transaction,
            receipt: found.receipt,
          })),
        ),
  );
