/**
 * The node's transaction pool, as the `txpool_` methods show it. Its `pending`
 * transactions can be mined now; its `queued` ones wait for an earlier nonce
 * of their sender.
 */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Transaction from "../chain/Transaction.ts";
import { count, record } from "../../../internal/schema.ts";

const parts = <S extends Schema.Top>(part: S) => Schema.Struct({ pending: part, queued: part });
const bySender = <S extends Schema.Top>(value: S) => record(Address.wireSchema, value);
// Nonces are keys, written in decimal.
const byNonce = <S extends Schema.Top>(value: S) => Schema.Record(Schema.String, value);

/** How many transactions each part of the pool holds. */
export const statusSchema = parts(count);
/** How many transactions each part of the pool holds. */
export type Status = typeof statusSchema.Type;

/** The transactions of one sender, by nonce. */
export const fromSchema = parts(byNonce(Transaction.schema));
/** The transactions of one sender, by nonce. */
export type From = typeof fromSchema.Type;

/** Every transaction in the pool, by sender then by nonce. */
export const schema = parts(bySender(byNonce(Transaction.schema)));
/** Every transaction in the pool, by sender then by nonce. */
export type TransactionPool = typeof schema.Type;

/**
 * Every transaction in the pool as a line of text, by sender then by nonce:
 * `<to>: <value> wei + <gas> gas × <gas price> wei`.
 */
export const inspectSchema = parts(bySender(byNonce(Schema.String)));
/**
 * Every transaction in the pool as a line of text, by sender then by nonce: `<to>: <value> wei +
 * <gas> gas × <gas price> wei`.
 */
export type Inspect = typeof inspectSchema.Type;
