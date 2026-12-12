import { identity, Predicate, Schema, SchemaTransformation } from "effect";
import { asUnknown } from "../contract/internal/error.ts";
import * as Known from "../contract/internal/known.ts";
import * as Revert from "../contract/Revert.ts";
import { RpcError } from "../errors/RpcError.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import { schema as pendingSchema } from "./json.ts";
import type { RevertedSchema, Transactions } from "./Tx.ts";

/** What a revert is called in a sentence: its own message when it has one, its tag otherwise. */
const named = (reason: unknown): string => {
  const message = Predicate.hasProperty(reason, "message") ? reason.message : undefined;
  if (Predicate.isString(message) && message !== "") return message;
  return Predicate.hasProperty(reason, "_tag") ? String(reason._tag) : "an unknown reason";
};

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

/**
 * A call reverted: on chain, or before anything was sent.
 *
 * The class is its Schema, which reads every reason as a plain revert: a custom error is
 * known by its class, so it has to be listed, with {@link TxReverted.schema}.
 */
export class TxReverted<out E = unknown> extends Schema.TaggedError<TxReverted>()("TxReverted", {
  reason: reasonOf([]),
  call: Schema.optionalKey(Schema.Number),
  receipts: Schema.Array(Receipt.schema),
  cause: Schema.optionalKey(RpcError),
}) {
  /** Why, as one of the errors given, or as a plain revert. */
  declare readonly reason: E | Revert.Revert;
  /** Which call, when it is known. */
  declare readonly call?: number;
  /** Empty when nothing was sent. */
  declare readonly receipts: ReadonlyArray<Receipt.Receipt>;
  /**
   * What the node said of a call that failed and did not revert, such as one
   * that ran out of gas. Only a simulation with `eth_simulateV1` has it.
   */
  declare readonly cause?: RpcError;

  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(
    fields: {
      readonly reason: E | Revert.Revert;
      readonly call?: number;
      readonly receipts: ReadonlyArray<Receipt.Receipt>;
      readonly cause?: RpcError;
    },
    options?: Schema.MakeOptions,
  ) {
    super(fields, { ...options, disableChecks: true });
  }

  override get message(): string {
    const call = this.call === undefined ? "A call" : `The call at index ${this.call}`;
    const said = this.cause === undefined ? "" : ` (the node said: ${this.cause.message})`;
    return `${call} reverted: ${named(this.reason)}${said}`;
  }

  /**
   * The Schema of a revert whose reason is one of these errors, or a plain revert: the errors
   * are given as Schemas, `Err.schema(EnforcedPause)`, so that sending ships none of the
   * machinery of custom errors. Read back, it is a `Tx.Reverted`, and its reason an instance of
   * its class. A reason the list does not name is written as `Revert.Unknown`, with its revert
   * data.
   */
  static schema<const Errors extends ReadonlyArray<Schema.Top>>(
    errors: Errors,
  ): RevertedSchema<Errors[number]["Type"]> {
    return TxReverted.extend<TxReverted>("TxReverted")({ reason: reasonOf(errors) }) as never;
  }
}

/**
 * A transaction left the mempool, another one took its nonce, or a wallet gave up on a batch.
 * The class is its Schema: the receipts are written as a node writes them.
 */
export class TxDropped extends Schema.TaggedError<TxDropped>()("TxDropped", {
  transaction: Schema.optionalKey(Hash.schema),
  replacedBy: Schema.optionalKey(Hash.schema),
  /** What was mined before it. */
  receipts: Schema.Array(Receipt.schema),
}) {
  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(
    fields: {
      readonly transaction?: Hash.Hash;
      readonly replacedBy?: Hash.Hash;
      readonly receipts: ReadonlyArray<Receipt.Receipt>;
    },
    options?: Schema.MakeOptions,
  ) {
    super(fields, { ...options, disableChecks: true });
  }

  override get message(): string {
    if (this.transaction === undefined) return "The wallet gave up on the batch";
    return this.replacedBy === undefined
      ? `The transaction ${this.transaction} left the mempool`
      : `The transaction ${this.transaction} was replaced by ${this.replacedBy}, which took its nonce`;
  }
}

/**
 * Whether a failure of a wait says how it ended: reverted in a block (`TxReverted`), or never
 * to be in one (`TxDropped`). Anything else means nobody could tell: a node or a wallet that
 * did not answer, or a wallet that does not know the batch. What was sent may still be mined,
 * and waiting again can see it.
 */
export const isOutcome = (error: unknown): error is TxReverted<unknown> | TxDropped =>
  Predicate.isTagged(error, "TxReverted") || Predicate.isTagged(error, "TxDropped");

/** The signer cannot do what was asked. The class is its Schema. */
export class TxUnsupported extends Schema.TaggedError<TxUnsupported>()("TxUnsupported", {
  reason: Schema.Literals([
    "atomic",
    "upgradeRejected",
    "capability",
    "gas",
    "signing",
    "simulation",
  ]),
  message: Schema.String,
}) {
  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(
    fields: {
      readonly reason:
        | "atomic"
        | "upgradeRejected"
        | "capability"
        | "gas"
        | "signing"
        | "simulation";
      readonly message: string;
    },
    options?: Schema.MakeOptions,
  ) {
    super(fields, { ...options, disableChecks: true });
  }
}

/**
 * Some of the calls went out before one was refused. The class is its Schema: what went out
 * is written as `Tx.pendingSchema` writes a pending.
 */
export class TxPartial extends Schema.TaggedError<TxPartial>()("TxPartial", {
  sent: pendingSchema.pipe(
    Schema.refine((pending): pending is Transactions => pending._tag === "Transactions"),
  ),
  failedAt: Schema.Number,
  message: Schema.String,
}) {
  /** What did go out: it can be waited for. */
  declare readonly sent: Transactions;
  /** The first call that did not. */
  declare readonly failedAt: number;

  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(
    fields: { readonly sent: Transactions; readonly failedAt: number; readonly message: string },
    options?: Schema.MakeOptions,
  ) {
    super(fields, { ...options, disableChecks: true });
  }
}
