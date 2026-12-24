/** The log of an event: what a contract writes when it emits it, `decode` of `event.ts` the other way. */
import { Result } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import * as Hex from "../../primitives/Hex.ts";
import { definitionOf } from "./event.ts";
import * as Fields from "./fields.ts";
import { topicOf } from "./topics.ts";

/** What an event says in its log. Where the log is, its address and its block, is the chain's to say. */
export interface Emitted {
  /** The hash of the signature, then one word for each indexed field. */
  readonly topics: ReadonlyArray<Hex.Hex>;
  /** The other fields, encoded together. */
  readonly data: Hex.Hex;
}

/** The topics and the data of an event with these fields. */
export const encode = (event: unknown, values: unknown): Result.Result<Emitted, AbiError> => {
  const definition = definitionOf(event);
  if (definition === undefined) {
    return Result.fail(new AbiError({ message: "Not an event: an event is a class of Ev.make" }));
  }
  const { name, topic, indexed, data, refused } = definition;
  const given = Fields.valuesOf(indexed.names, values);
  return Result.mapError(
    Result.gen(function* () {
      const body = yield* Fields.encode({ ...data, refused }, values);
      const words = yield* Result.all(
        indexed.names.map((field, index) => topicOf(field, indexed.types[index]!, given[index])),
      );
      return { topics: [topic, ...words], data: Hex.fromBytes(body) };
    }),
    (failure) => Fields.refusedBy(name, failure),
  );
};
