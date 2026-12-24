/** What a block read and wrote, per account, as `eth_getBlockAccessList` returns it (EIP-7928). */
import { Schema, SchemaTransformation } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Word from "../../../internal/word.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

/** What geth calls the fields, which the specification and every other client call otherwise. */
const ofGeth: Record<string, string> = {
  slot: "key",
  slotChanges: "changes",
  blockAccessIndex: "index",
  postValue: "value",
  postBalance: "value",
  postNonce: "value",
  newCode: "code",
};

/** A struct of the fields of the specification, which reads those of geth too. */
const entry = <const Fields extends Schema.Struct.Fields>(fields: Fields) => {
  const struct = Schema.Struct(fields);
  return Schema.Record(Schema.String, Schema.Unknown).pipe(
    Schema.decodeTo(
      struct,
      SchemaTransformation.transform({
        decode: (sent) =>
          Object.fromEntries(Object.entries(sent).map(([key, it]) => [ofGeth[key] ?? key, it])),
        encode: (written: object) => ({ ...written }),
      }) as never,
    ),
  ) as never as Schema.Codec<
    (typeof struct)["Type"],
    (typeof struct)["Encoded"],
    (typeof struct)["DecodingServices"],
    (typeof struct)["EncodingServices"]
  >;
};

// Every change carries the index of what made it: 0 for the system calls that
// open the block, then each transaction from 1, in the order of the block.
const change = <Value extends Schema.Top>(value: Value) =>
  Schema.Array(entry({ index: Quantity.numberSchema, value }));

/** What a block did to one account. */
export const accountSchema = Schema.Struct({
  address: Address.wireSchema,
  storageChanges: Schema.Array(entry({ key: Word.schema, changes: change(Word.schema) })),
  storageReads: Schema.Array(Word.schema),
  balanceChanges: change(Quantity.schema),
  nonceChanges: change(Quantity.numberSchema),
  codeChanges: Schema.Array(entry({ index: Quantity.numberSchema, code: Hex.schema })),
});
export type Account = typeof accountSchema.Type;

/** The access list of a block. */
export const schema = Schema.Array(accountSchema);
export type BlockAccessList = typeof schema.Type;
