/** The `txpool_` namespace: what waits in the node's transaction pool. */
import * as Address from "../../primitives/Address.ts";
import type { _ } from "../../internal/names.ts";
import * as Method from "../Method.ts";
import * as TransactionPool from "../shapes/node/TransactionPool.ts";

/** How many transactions are pending and how many are queued. */
export const status = Method.make()("txpool_status", [], TransactionPool.statusSchema);

/** Every transaction in the pool, by sender then by nonce. */
export const content = Method.make()("txpool_content", [], TransactionPool.schema);

/** The transactions of one sender in the pool, by nonce. */
export const contentFrom = Method.make<[address: _]>()(
  "txpool_contentFrom",
  [Address.wireSchema],
  TransactionPool.fromSchema,
);

/** Every transaction in the pool as a line of text, by sender then by nonce. */
export const inspect = Method.make()("txpool_inspect", [], TransactionPool.inspectSchema);
