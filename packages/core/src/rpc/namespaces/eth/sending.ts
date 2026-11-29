/** `eth_` methods that sign and send transactions. */
import { Schema, SchemaGetter } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { optional } from "../../../internal/schema.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Receipt from "../../shapes/chain/Receipt.ts";
import * as Transaction from "../../shapes/chain/Transaction.ts";
import * as TransactionRequest from "../../shapes/execution/TransactionRequest.ts";

/** Signs and sends a transaction from an account the node or wallet holds; returns its hash. */
export const sendTransaction = Method.make<[request: _]>()(
  "eth_sendTransaction",
  [TransactionRequest.schema],
  Hash.schema,
);

/** Signs and sends a transaction, and waits for its receipt. Not served by every client. */
export const sendTransactionSync = Method.make<[request: _]>()(
  "eth_sendTransactionSync",
  [TransactionRequest.schema],
  Receipt.schema,
);

/** Sends a signed, encoded transaction; returns its hash. */
export const sendRawTransaction = Method.make<[transaction: _]>()(
  "eth_sendRawTransaction",
  [Hex.schema],
  Hash.schema,
);

/**
 * Sends a signed, encoded transaction and waits for its receipt (EIP-7966),
 * for at most the given number of milliseconds where the node takes one. Not
 * served by every client.
 */
export const sendRawTransactionSync = Method.make<[transaction: _, timeout?: _]>()(
  "eth_sendRawTransactionSync",
  [Hex.schema, optional(Schema.Number)],
  Receipt.schema,
);

/** Fills in what a transaction request leaves out (nonce, gas, fees) without sending it. */
export const fillTransaction = Method.make<[request: _]>()(
  "eth_fillTransaction",
  [TransactionRequest.schema],
  Schema.Struct({ raw: Hex.schema, tx: Transaction.unsignedSchema }),
);

/** Signs a transaction without sending it; returns it signed and encoded. */
export const signTransaction = Method.make<[request: _]>()(
  "eth_signTransaction",
  [TransactionRequest.schema],
  // geth wraps the encoded transaction as `{ raw, tx }`
  Schema.Union([Hex.schema, Schema.Struct({ raw: Hex.schema })]).pipe(
    Schema.decodeTo(Hex.schema, {
      decode: SchemaGetter.transform((signed) =>
        typeof signed === "string" ? signed : signed.raw,
      ),
      encode: SchemaGetter.passthrough({ strict: false }),
    }),
  ),
);

/** Signs a message with an account's key, as an EIP-191 `personal_sign` message. */
export const sign = Method.make<[address: _, message: _]>()(
  "eth_sign",
  [Address.wireSchema, Hex.schema],
  Hex.schema,
);

/** Signs EIP-712 typed data, given as its JSON text. */
export const signTypedDataV4 = Method.make<[address: _, typedData: _]>()(
  "eth_signTypedData_v4",
  [Address.wireSchema, Schema.String],
  Hex.schema,
);
