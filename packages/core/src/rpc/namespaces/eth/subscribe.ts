/** The kinds of `eth_subscribe`, exported as `Eth.subscribe`. */
import { Schema } from "effect";
import * as Block from "../../shapes/chain/Block.ts";
import * as Filter from "../../shapes/chain/Filter.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Log from "../../shapes/chain/Log.ts";
import * as Receipt from "../../shapes/chain/Receipt.ts";
import type { _ } from "../../../internal/names.ts";
import * as Subscription from "../../Subscription.ts";
import * as SyncStatus from "../../shapes/node/SyncStatus.ts";
import * as Transaction from "../../shapes/chain/Transaction.ts";
import { bigCount, nullish, optional } from "../../../internal/schema.ts";

/** The header of each block added to the chain. A reorg pushes the new headers at the same heights. */
export const newHeads = Subscription.make()("newHeads", [], Block.headerSchema);

/** The logs matching a filter, as blocks are added. A reorg pushes the dropped logs again with `removed`. */
export const logs = Subscription.make<[filter?: _]>()(
  "logs",
  [optional(Filter.schema.mapFields(({ address, topics }) => ({ address, topics })))],
  Log.schema,
);

/**
 * The transactions entering the pending pool: their hashes, or the
 * transactions in full with `true` where the node supports it.
 */
export const newPendingTransactions = Subscription.overload(
  Subscription.make<[full: _]>()(
    "newPendingTransactions",
    [Schema.Literal(true)],
    Transaction.schema,
  ),
  Subscription.make<[full?: _]>()(
    "newPendingTransactions",
    [optional(Schema.Literal(false))],
    Hash.schema,
  ),
);

/**
 * The receipts of each block added to the chain, all of them or those of the
 * transactions named. Served by geth and anvil.
 */
export const transactionReceipts = Subscription.make<[filter?: _]>()(
  "transactionReceipts",
  [optional(Schema.Struct({ transactionHashes: optional(Schema.Array(Hash.schema)) }))],
  Schema.Array(Receipt.schema),
);

// What geth pushes is a struct with no names for JSON: the keys are Go's, and the numbers JSON
// numbers. Its documentation shows them in camelCase.
const blocks = {
  startingBlock: nullish(bigCount),
  currentBlock: nullish(bigCount),
  highestBlock: nullish(bigCount),
};
const inGo = Schema.Struct(blocks).pipe(
  Schema.encodeKeys({
    startingBlock: "StartingBlock",
    currentBlock: "CurrentBlock",
    highestBlock: "HighestBlock",
  }),
);
const pushedProgress = Schema.Union(
  [Schema.Struct(blocks), inGo].map((form) =>
    form.pipe(Schema.decodeTo(Schema.toType(SyncStatus.progressSchema))),
  ),
);

/** The sync status, each time the node starts or stops syncing. */
export const syncing = Subscription.make()(
  "syncing",
  [],
  Schema.Union([
    // geth's form while it syncs. Once done it pushes `false`
    Schema.Struct({ syncing: Schema.Literal(true), status: pushedProgress }),
    SyncStatus.schema,
  ]),
);
