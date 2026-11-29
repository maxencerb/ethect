/**
 * The `debug_` namespace: blocks, transactions and receipts in their encoded
 * form, and executions traced with geth's tracers.
 */
import { Schema } from "effect";
import * as Block from "../shapes/chain/Block.ts";
import * as BlockId from "../shapes/BlockId.ts";
import * as BlockOverride from "../shapes/execution/BlockOverride.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { Codec } from "../../internal/codec.ts";
import type { Overloaded } from "../../internal/overload.ts";
import type { _ } from "../../internal/names.ts";
import * as Method from "../Method.ts";
import * as Quantity from "../../primitives/Quantity.ts";
import * as StateOverride from "../shapes/execution/StateOverride.ts";
import * as Trace from "../shapes/tracing/Trace.ts";
import * as TransactionRequest from "../shapes/execution/TransactionRequest.ts";
import { optional } from "../../internal/schema.ts";

// --- raw data -------------------------------------------------------------

/** A block header, RLP-encoded. */
export const getRawHeader = Method.make<[block: _]>()(
  "debug_getRawHeader",
  [BlockId.schema],
  Hex.schema,
);

/** A block, RLP-encoded. */
export const getRawBlock = Method.make<[block: _]>()(
  "debug_getRawBlock",
  [BlockId.schema],
  Hex.schema,
);

/** A transaction in its signed, encoded form, by hash. */
export const getRawTransaction = Method.make<[hash: _]>()(
  "debug_getRawTransaction",
  [Hash.schema],
  Schema.NullOr(Hex.schema),
);

/** The transactions of a block, each in its signed, encoded form. Not served by every client. */
export const getRawTransactions = Method.make<[block: _]>()(
  "debug_getRawTransactions",
  [BlockId.schema],
  Schema.Array(Hex.schema),
);

/** The receipts of a block, each in its encoded form. */
export const getRawReceipts = Method.make<[block: _]>()(
  "debug_getRawReceipts",
  [BlockId.schema],
  Schema.Array(Hex.schema),
);

/** What a block read and wrote, RLP-encoded (EIP-7928). */
export const getRawBlockAccessList = Method.make<[block: _]>()(
  "debug_getRawBlockAccessList",
  [BlockId.schema],
  Hex.schema,
);

/** The invalid blocks the node saw on the network lately, decoded and RLP-encoded. */
export const getBadBlocks = Method.make()(
  "debug_getBadBlocks",
  [],
  Schema.Array(Schema.Struct({ block: Block.fullSchema, hash: Hash.schema, rlp: Hex.schema })),
);

// --- tracing --------------------------------------------------------------

/** What a tracing method traces: one execution, or every transaction of a block. */
type Subject = "execution" | "block";

/**
 * The definitions of a tracing method: one per tracer of {@link Trace.tracers},
 * in their order. Each takes the method's own `Params`, then the options of
 * its tracer with the fields of `Extra` among them, and returns what that
 * tracer returns for the subject. `Names` names those params, the options
 * last.
 */
export type Traces<
  Name extends string,
  Params extends ReadonlyArray<Codec>,
  Names extends ReadonlyArray<unknown>,
  Of extends Subject,
  Extra extends Trace.Tracer["options"] = {},
  Tracers extends ReadonlyArray<Trace.Tracer> = typeof Trace.tracers,
> = {
  readonly [Index in keyof Tracers]: Method.Method<
    Name,
    Schema.Tuple<
      readonly [...Params, Schema.optionalKey<Schema.Struct<Tracers[Index]["options"] & Extra>>]
    >,
    Tracers[Index][Of],
    Names
  >;
};

// Defines a tracing method once per tracer, so that the options of a call
// select the tracer and with it the type of the result. What `map` builds is
// what `Traces` describes, which TypeScript cannot follow through the loop.
const trace =
  <Names extends ReadonlyArray<unknown>>() =>
  <
    const Name extends string,
    const Params extends ReadonlyArray<Codec>,
    Of extends Subject,
    Extra extends Trace.Tracer["options"] = {},
  >(
    method: Name,
    params: Params,
    of: Of,
    extra?: Extra,
  ): Overloaded<Traces<Name, Params, Names, Of, Extra>, "method"> =>
    Method.overload(
      ...(Trace.tracers.map((tracer) =>
        Method.make()(
          method,
          [...params, optional(Schema.Struct({ ...tracer.options, ...extra }))] as never,
          tracer[of],
        ),
      ) as unknown as Traces<Name, Params, Names, Of, Extra>),
    );

/**
 * Runs a mined transaction again and traces it. The options name the tracer,
 * which decides the result: the struct logger when they name none, or one of
 * {@link Trace.tracers}.
 */
export const traceTransaction = trace<[hash: _, options?: _]>()(
  "debug_traceTransaction",
  [Hash.schema],
  "execution",
);

/**
 * Runs a call without sending a transaction and traces it. `stateOverrides`
 * and `blockOverrides` change the state and the block it runs on, and
 * `txIndex` runs it before that transaction of the block, not after the last.
 */
export const traceCall = trace<[request: _, block?: _, options?: _]>()(
  "debug_traceCall",
  [TransactionRequest.schema, optional(BlockId.schema)],
  "execution",
  {
    stateOverrides: optional(StateOverride.schema),
    blockOverrides: optional(BlockOverride.schema),
    txIndex: optional(Quantity.numberSchema),
  },
);

/** Runs a block again and traces each of its transactions, by block number or tag. */
export const traceBlockByNumber = trace<[block: _, options?: _]>()(
  "debug_traceBlockByNumber",
  [BlockId.numberOrTagSchema],
  "block",
);

/** Runs a block again and traces each of its transactions, by block hash. */
export const traceBlockByHash = trace<[blockHash: _, options?: _]>()(
  "debug_traceBlockByHash",
  [Hash.schema],
  "block",
);

/** Runs an RLP-encoded block and traces each of its transactions. */
export const traceBlock = trace<[block: _, options?: _]>()(
  "debug_traceBlock",
  [Hex.schema],
  "block",
);
