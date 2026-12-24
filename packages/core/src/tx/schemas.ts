/**
 * The Schemas of the failures of a send, each built the first time it is asked for. Written, a
 * failure is its tag and its fields; read back, it is an instance of its class.
 */
import { identity, Schema, SchemaTransformation } from "effect";
import { asUnknown } from "../contract/internal/error.ts";
import * as Known from "../contract/internal/known.ts";
import * as Revert from "../contract/Revert.ts";
import { rpcError, transportError } from "../errors/schemas.ts";
import { ofClass, once } from "../internal/errorSchema.ts";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import { TxDropped, TxLost, TxNoContract, TxPartial, TxReverted, TxUnsupported } from "./errors.ts";
import { schema as pendingSchema } from "./json.ts";
import type { Transactions } from "./Tx.ts";

/**
 * The reason of a revert, read as one of the errors listed or a plain revert. An error the
 * list does not name is written as a plain revert, `Revert.Unknown`, with the revert data it
 * was read from: its selector, then its fields.
 */
const reasonOf = (schemas: ReadonlyArray<Schema.Top>) => {
  const listed = schemas.map((schema) => Schema.is(schema));
  const isListed = (reason: unknown) =>
    reason instanceof Revert.Reason ||
    reason instanceof Revert.Panic ||
    reason instanceof Revert.Unknown ||
    listed.some((is) => is(reason));
  return Schema.Union([
    ...schemas,
    Known.revertReason(),
    Known.revertPanic(),
    Known.revertUnknown(),
  ]).pipe(
    Schema.decodeTo(
      Schema.Unknown,
      SchemaTransformation.transform<unknown, unknown>({
        decode: identity,
        encode: (reason) => (isListed(reason) ? reason : asUnknown(reason)),
      }),
    ),
  );
};

/** The Schema of a revert whose reason is one of these errors, or a plain revert. */
export const txRevertedOf = (errors: ReadonlyArray<Schema.Top>): Schema.Top =>
  ofClass(TxReverted, "TxReverted", {
    reason: reasonOf(errors),
    call: Schema.optionalKey(Schema.Number),
    receipts: Schema.Array(Receipt.schema),
    cause: Schema.optionalKey(rpcError()),
  });

/** The Schema of a revert that lists no error: every custom error is a plain revert. */
export const txReverted = once<typeof TxReverted>(() => txRevertedOf([]));

export const txDropped = once<typeof TxDropped>(() =>
  ofClass(TxDropped, "TxDropped", {
    reason: Schema.Literals(["replaced", "cancelled"]),
    transaction: Schema.optionalKey(Hash.schema),
    replacedBy: Schema.optionalKey(Hash.schema),
    receipts: Schema.Array(Receipt.schema),
  }),
);

export const txLost = once<typeof TxLost>(() =>
  ofClass(TxLost, "TxLost", {
    reason: Schema.Literals(["unanswered", "unknownTransaction", "nonceTaken", "unknownBatch"]),
    pending: Schema.optionalKey(pendingSchema),
    transaction: Schema.optionalKey(Hash.schema),
    replacedBy: Schema.optionalKey(Hash.schema),
    nonce: Schema.optionalKey(Schema.Number),
    receipts: Schema.Array(Receipt.schema),
    cause: Schema.optionalKey(Schema.Union([rpcError(), transportError(), Known.signerError()])),
  }),
);

export const txUnsupported = once<typeof TxUnsupported>(() =>
  ofClass(TxUnsupported, "TxUnsupported", {
    reason: Schema.Literals([
      "atomic",
      "upgradeRejected",
      "capability",
      "gas",
      "signing",
      "simulation",
    ]),
    message: Schema.String,
  }),
);

export const txNoContract = once<typeof TxNoContract>(() =>
  ofClass(TxNoContract, "TxNoContract", {
    to: Address.wireSchema,
    chainId: Schema.Number,
    message: Schema.String,
  }),
);

export const txPartial = once<typeof TxPartial>(() =>
  ofClass(TxPartial, "TxPartial", {
    sent: pendingSchema.pipe(
      Schema.refine((pending): pending is Transactions => pending._tag === "Transactions"),
    ),
    receipts: Schema.Array(Receipt.schema),
    failedAt: Schema.Number,
    cause: Schema.Union([
      Known.signerRejected(),
      Known.signerError(),
      txUnsupported(),
      txNoContract(),
      txReverted(),
      Known.abiError(),
      rpcError(),
      transportError(),
    ]),
  }),
);
