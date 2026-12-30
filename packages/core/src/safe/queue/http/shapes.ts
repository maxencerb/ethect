/**
 * What Safe's queue service writes and reads: a transaction, as its API describes it, and an entry of the
 * queue in its place.
 */
import { DateTime, Effect, Option, Schema } from "effect";
import { SafeQueueError } from "../../../internal/safeError.ts";
import { nullish } from "../../../internal/schema.ts";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { operationOf } from "../../hash.ts";
import type * as Safe from "../../Safe.ts";
import type { Entry, Origin } from "../../SafeQueue.ts";
import { pack, read as readSignature } from "../../signatures.ts";

// --- what it answers --------------------------------------------------------------

const count = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
/** A number it writes as text or as JSON's own. */
const countOf = Schema.Union([count, Schema.NumberFromString.pipe(Schema.check(Schema.isInt()))]);

export const transactionSchema = Schema.Struct({
  safeTxHash: Hash.schema,
  chainId: countOf,
  safe: Address.wireSchema,
  to: nullish(Address.wireSchema),
  value: Schema.BigIntFromString,
  data: nullish(Hex.schema),
  operation: Schema.Literals([0, 1]),
  safeTxGas: Schema.BigIntFromString,
  baseGas: Schema.BigIntFromString,
  gasPrice: Schema.BigIntFromString,
  gasToken: nullish(Address.wireSchema),
  refundReceiver: nullish(Address.wireSchema),
  nonce: countOf,
  proposer: nullish(Address.wireSchema),
  created: nullish(Schema.String),
  notes: nullish(Schema.String),
  originName: nullish(Schema.String),
  originUrl: nullish(Schema.String),
  confirmations: Schema.Array(Schema.Struct({ owner: Address.wireSchema, signature: Hex.schema })),
});
export const pageSchema = Schema.Struct({
  next: nullish(Schema.String),
  results: Schema.Array(transactionSchema),
});

/** What it says of a transaction, as an entry of the queue. */
export const entryOf = (told: typeof transactionSchema.Type): Entry => {
  const { created, data = "0x", notes, operation, originName, originUrl, proposer } = told;
  const proposedAt = Option.getOrUndefined(DateTime.make(created ?? ""));
  return {
    safe: told.safe,
    chainId: told.chainId,
    safeTxHash: told.safeTxHash,
    fields: {
      // what it writes as null is zero in what the owners sign
      to: told.to ?? Address.zero,
      value: told.value,
      data,
      operation: operation === 1 ? "delegatecall" : "call",
      safeTxGas: told.safeTxGas,
      baseGas: told.baseGas,
      gasPrice: told.gasPrice,
      gasToken: told.gasToken ?? Address.zero,
      refundReceiver: told.refundReceiver ?? Address.zero,
      nonce: told.nonce,
    },
    confirmations: told.confirmations.flatMap(
      ({ owner, signature }) => readSignature(owner, signature) ?? [],
    ),
    ...(notes && { note: notes }),
    ...(originName && { origin: { name: originName, ...(originUrl && { url: originUrl }) } }),
    ...(proposer && { proposedBy: proposer }),
    ...(proposedAt && { proposedAt: DateTime.toUtc(proposedAt) }),
  };
};

// --- what it is told ----------------------------------------------------------------

/** The signature of an owner as the contract reads it: that of a contract says whose it is. */
export const signatureOf = (confirmation: Safe.Confirmation) =>
  confirmation.contract === true
    ? Effect.mapError(
        Effect.fromResult(pack([confirmation])),
        ({ message }) => new SafeQueueError({ reason: { _tag: "Refused" }, message }),
      )
    : Effect.succeed(confirmation.signature);

/** A transaction as it is proposed. `app` is who asks, when the transaction does not say it. */
export const bodyOf = (
  { chainId, fields, note, origin: own, safe }: Entry,
  signatures: ReadonlyArray<Hex.Hex>,
  app: Origin | undefined,
) => {
  const origin = own ?? app;
  return {
    chainId,
    safe: Address.checksum(safe),
    to: Address.checksum(fields.to),
    value: String(fields.value),
    data: fields.data,
    operation: operationOf(fields.operation),
    safeTxGas: String(fields.safeTxGas),
    baseGas: String(fields.baseGas),
    gasPrice: String(fields.gasPrice),
    gasToken: Address.checksum(fields.gasToken),
    refundReceiver: Address.checksum(fields.refundReceiver),
    nonce: String(fields.nonce),
    signatures,
    ...(note !== undefined && { notes: note }),
    ...(origin !== undefined && {
      originName: origin.name,
      ...(origin.url !== undefined && { originUrl: origin.url }),
    }),
  };
};
