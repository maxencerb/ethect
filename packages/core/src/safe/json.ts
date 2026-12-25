/**
 * A transaction of a Safe as text, to pass from one owner to the next by any means.
 *
 * ```text
 * {"safe":"0x…","chainId":1,"safeTxHash":"0x…","fields":{"to":"0x…","value":"0x0","data":"0x…",
 *  "operation":"call","safeTxGas":"0x0","baseGas":"0x0","gasPrice":"0x0","gasToken":"0x…",
 *  "refundReceiver":"0x…","nonce":42},"confirmations":[{"owner":"0x…","signature":"0x…"}],
 *  "since":{"block":"0x1480f20","nonce":40},"note":"Invoice 1207"}
 * ```
 *
 * Its calls are not in it: whoever reads it reads them from its fields. A text comes from anywhere,
 * so its hash is computed again, and the signatures of keys are checked.
 */
import { Effect, Option, Result, Schema } from "effect";
import { asItIs, Count } from "../internal/json.ts";
import { SafeError } from "../internal/safeError.ts";
import { optional } from "../internal/schema.ts";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import * as Quantity from "../primitives/Quantity.ts";
import { bytesOf } from "./hash.ts";
import type * as Safe from "./Safe.ts";
import { byKey } from "./signatures.ts";
import { of } from "./transaction.ts";

/** What a queue holds of a transaction, as JSON. */
export const Row = Schema.Struct({
  safe: Address.wireSchema,
  chainId: Count,
  safeTxHash: Hash.schema,
  fields: Schema.Struct({
    to: Address.wireSchema,
    value: Quantity.schema,
    data: Hex.schema,
    operation: Schema.Literals(["call", "delegatecall"]),
    safeTxGas: Quantity.schema,
    baseGas: Quantity.schema,
    gasPrice: Quantity.schema,
    gasToken: Address.wireSchema,
    refundReceiver: Address.wireSchema,
    nonce: Count,
  }),
  confirmations: Schema.Array(
    Schema.Struct({
      owner: Address.wireSchema,
      signature: Hex.schema,
      contract: optional(Schema.Boolean),
    }),
  ),
  note: optional(Schema.String),
  origin: optional(Schema.Struct({ name: Schema.String, url: optional(Schema.String) })),
});

const Stored = Schema.Struct({
  ...Row.fields,
  since: Schema.Struct({ block: Quantity.schema, nonce: Count }),
});

const Text = Schema.fromJsonString(Stored);
const read = Schema.decodeUnknownEffect(Text);
const write = Schema.encodeOption(Text);

/**
 * A transaction as text, with its signatures. It cannot fail: what the schema refuses is written
 * as it is, and refused when it is read.
 */
export const toJson = (transaction: Safe.Transaction): string =>
  Option.getOrElse(write(transaction), () => asItIs(transaction));

const refused = (reason: SafeError["reason"], message: string) =>
  new SafeError({ reason, message });

/** The transaction of a text, once its hash and the signatures of keys are found to be right. */
export const fromJson = (text: string): Effect.Effect<Safe.Transaction, SafeError> =>
  read(text).pipe(
    Effect.mapError(({ message }) =>
      refused({ _tag: "Unreadable" }, `This is no text of a Safe transaction: ${message}`),
    ),
    Effect.flatMap(({ safe, chainId, safeTxHash, fields, ...said }) =>
      Effect.fromResult(
        Result.gen(function* () {
          const transaction = yield* of({ safe, chainId, fields }, said);
          if (transaction.safeTxHash !== safeTxHash) {
            return yield* Result.fail(
              refused(
                { _tag: "Mismatch" },
                `The hash of this transaction is ${transaction.safeTxHash}, and the text says ${safeTxHash}: it was changed on its way`,
              ),
            );
          }
          const bytes = yield* bytesOf(transaction);
          const wrong = transaction.confirmations.find(
            (one) => one.contract !== true && byKey(bytes, one) === undefined,
          );
          if (wrong === undefined) return transaction;
          return yield* Result.fail(
            refused(
              { _tag: "Signature" },
              `The signature of ${wrong.owner} is not one of ${safeTxHash}`,
            ),
          );
        }),
      ),
    ),
  );
