/** `anvil_` methods that remove transactions from the pool. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";

const Null = Schema.Null;
const NullOr = Schema.NullOr;

/**
 * Removes a transaction from the pool, and with it those its sender queued
 * behind it; returns its hash, or `null` if it was not there.
 */
export const dropTransaction = Method.make<[hash: _]>()(
  "anvil_dropTransaction",
  [Hash.schema],
  NullOr(Hash.schema),
);

/** Removes every transaction from the pool. */
export const dropAllTransactions = Method.make()("anvil_dropAllTransactions", [], Null);

/** Removes the transactions of one sender from the pool. */
export const removePoolTransactions = Method.make<[address: _]>()(
  "anvil_removePoolTransactions",
  [Address.wireSchema],
  Null,
);
