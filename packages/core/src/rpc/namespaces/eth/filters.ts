/** `eth_` methods that find logs, at once or through a filter the node keeps. */
import { Schema } from "effect";
import * as Filter from "../../shapes/chain/Filter.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Log from "../../shapes/chain/Log.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";

const FilterId = Hex.schema;

/** The logs matching a filter. */
export const getLogs = Method.make<[filter: _]>()(
  "eth_getLogs",
  [Filter.schema],
  Schema.Array(Log.schema),
);

/** Installs a log filter on the node, to poll with {@link getFilterChanges}. */
export const newFilter = Method.make<[filter: _]>()("eth_newFilter", [Filter.schema], FilterId);

/** Installs a filter that collects the hashes of new blocks. */
export const newBlockFilter = Method.make()("eth_newBlockFilter", [], FilterId);

/** Installs a filter that collects the hashes of new pending transactions. */
export const newPendingTransactionFilter = Method.make()(
  "eth_newPendingTransactionFilter",
  [],
  FilterId,
);

/** Removes a filter. `false` if the node did not know it. */
export const uninstallFilter = Method.make<[id: _]>()(
  "eth_uninstallFilter",
  [FilterId],
  Schema.Boolean,
);

/**
 * What a filter collected since it was last polled: logs for a log filter,
 * hashes for a block or pending transaction filter.
 */
export const getFilterChanges = Method.make<[id: _]>()(
  "eth_getFilterChanges",
  [FilterId],
  Schema.Union([Schema.Array(Hash.schema), Schema.Array(Log.schema)]),
);

/** Every log matching a log filter, whatever was polled before. */
export const getFilterLogs = Method.make<[id: _]>()(
  "eth_getFilterLogs",
  [FilterId],
  Schema.Array(Log.schema),
);
