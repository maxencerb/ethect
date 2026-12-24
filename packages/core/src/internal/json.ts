/** Values a program stores as text: for local storage, a cookie, a row of a database. */
import { Option, Schema } from "effect";

/** A count that JSON holds as a number: a nonce, a chain id. */
export const Count = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
);

/** What a schema refuses as it is, written all the same: `JSON.stringify` with hex quantities. */
const asItIs = (value: unknown) =>
  JSON.stringify(value, (_key, part: unknown) =>
    typeof part === "bigint" ? `0x${part.toString(16)}` : part,
  );

/**
 * A value as text and back. Writing cannot fail: what the schema refuses is written as it is,
 * and none is read from it. Neither can reading: what is no such value is none.
 */
export const textOf = <A, I>(schema: Schema.Codec<A, I>) => {
  const Text = Schema.fromJsonString(schema);
  const write = Schema.encodeOption(Text);
  const read = Schema.decodeUnknownOption(Text);
  return {
    toJson: (value: A): string => Option.getOrElse(write(value), () => asItIs(value)),
    fromJson: (text: string | null | undefined): Option.Option<A> => read(text),
  };
};
