/**
 * What a signer answered, as JSON data, and as text: for local storage, a row of a database, a
 * field of data a framework keeps, or a cookie when it is short.
 *
 * ```text
 * {"_tag":"Transactions","hashes":["0x…"],"nonces":[7],"fields":[{"nonce":7,"gas":"0x5208",
 *  "maxFeePerGas":"0x4a817c800","maxPriorityFeePerGas":"0x3b9aca00"}],
 *  "contents":["0x…"],"calls":[{"to":"0x…","data":"0x","value":"0x1"}],"from":"0x…","chainId":1}
 * {"_tag":"Handle","kind":"eip5792","id":"0x…","hashes":["0x…"],"from":"0x…","chainId":1}
 * ```
 *
 * It is the pending as it is, each `bigint` written as the hex quantity a node writes
 * (`JSON.stringify` alone throws on one), and each address in its EIP-55 form, as every
 * address is written. Reading takes an address in any case: what was stored lowercase
 * before still reads.
 */
import { Effect, Option, Schema, SchemaTransformation } from "effect";
import { Count, textOf } from "../internal/json.ts";
import { quoted } from "../internal/quoted.ts";
import { absent } from "../internal/schema.ts";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import * as Quantity from "../primitives/Quantity.ts";
import * as AccessList from "../rpc/shapes/chain/AccessList.ts";
import * as Authorization from "../rpc/shapes/chain/Authorization.ts";
import { TxLost } from "./errors.ts";
import type { Pending } from "./Tx.ts";

/** What one transaction went out with. What its signer did not say is absent. */
const Fields = Schema.Struct({
  nonce: absent(Count),
  gas: absent(Quantity.schema),
  maxFeePerGas: absent(Quantity.schema),
  maxPriorityFeePerGas: absent(Quantity.schema),
  gasPrice: absent(Quantity.schema),
  accessList: absent(AccessList.schema),
  authorizationList: absent(Authorization.listSchema),
  blobVersionedHashes: absent(Schema.Array(Hash.schema)),
  maxFeePerBlobGas: absent(Quantity.schema),
  type: absent(Schema.String),
});

/**
 * A call as it was signed. One that deploys has no target: `null`, as the target of its transaction
 * is.
 */
const Signed = Schema.Struct({
  to: Schema.NullOr(Address.wireSchema).pipe(
    Schema.decodeTo(
      Schema.UndefinedOr(Schema.toType(Address.wireSchema)),
      SchemaTransformation.transform({
        decode: (to) => to ?? undefined,
        encode: (to) => to ?? null,
      }),
    ),
  ),
  data: Hex.schema,
  value: Quantity.schema,
});

const Stored = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("Transactions"),
    hashes: Schema.Array(Hash.schema),
    others: absent(Schema.Array(Schema.Array(Hash.schema))),
    nonces: absent(Schema.Array(Count)),
    fields: absent(Schema.Array(Fields)),
    contents: absent(Schema.Array(Hash.schema)),
    calls: absent(Schema.Array(Signed)),
    from: Address.wireSchema,
    chainId: Count,
    atomic: absent(Schema.Literal(true)),
  }),
  Schema.Struct({
    _tag: Schema.Literal("Handle"),
    kind: Schema.String,
    id: Schema.String,
    hashes: absent(Schema.Array(Hash.schema)),
    from: Address.wireSchema,
    chainId: Count,
    signed: absent(Schema.String),
  }),
]);

// The data it encodes to is the one `Pending.Encoded` says.
const checked: Schema.Codec<typeof Stored.Type, Pending.Encoded> = Stored;

/**
 * A pending, decoded from JSON data. Its keys are written in the order of the fields of its
 * type, which is the order a signer builds a pending in.
 *
 * Encoding takes a key set to `undefined`, which a program without `exactOptionalPropertyTypes`
 * may write in a pending. Decoding never gives one: what it gives is a {@link Pending}.
 */
export const schema = checked as Pending.Codec;

const text = textOf(schema);

/**
 * Writes a pending as text: `JSON.stringify` of what the schema encodes it to. It cannot fail. What
 * the schema refuses, such as a chain id that is no count or a negative fee, which no signer gives,
 * is written as it is, and {@link fromJson} refuses it.
 */
export const toJson = (pending: Pending): string => text.toJson(pending);

/**
 * Says what to show of a pending, and to look it up by: the hash of its transaction, or the id its
 * signer gave, of a batch in a wallet or of the operation of a smart account. Of several
 * transactions, the last: the calls before it, as an approval, are made for it.
 */
export const id = (pending: Pending): string =>
  pending._tag === "Handle" ? pending.id : (pending.hashes.at(-1) ?? "");

/**
 * How much of a text that cannot be read is said: its `_tag`, or enough of a hash to find it. The text
 * may be a secret under the wrong name, and this is far from the whole of a private key.
 */
const SAID = 24;

/**
 * Reads the pending that a text holds. Nothing stored is none: `null`, `undefined`, or an empty text.
 *
 * A text that is there and is no pending is a {@link TxLost} `Unreadable`, and never none: it was
 * stored because something was sent. It may be a hash alone, a text that was cut, or the pending of a
 * later version. A program that waits for what was stored, or else pays, would pay twice.
 *
 * It reads what {@link toJson} wrote, what it wrote before addresses were checksummed, and what
 * `JSON.stringify` wrote of a pending before one held its fees. Its addresses are lowercase, read
 * in any case.
 */
export const fromJson = (
  stored: string | null | undefined,
): Effect.Effect<Option.Option<Pending>, TxLost> => {
  if (stored === null || stored === undefined || stored === "") return Effect.succeedNone;
  const pending = text.fromJson(stored);
  if (Option.isSome(pending)) return Effect.succeed(pending);
  const reason = { _tag: "Unreadable", begins: quoted(stored, SAID) } as const;
  return Effect.fail(new TxLost({ reason, receipts: [] }));
};
