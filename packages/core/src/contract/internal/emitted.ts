/**
 * The log of an event: what a contract writes when it emits it, `decode` of `event.ts` the other
 * way.
 */
import { Predicate, Result } from "effect";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { failed } from "../../internal/abiError.ts";
import * as Hex from "../../primitives/Hex.ts";
import { definitionOf } from "./event.ts";
import * as Fields from "./fields.ts";

/**
 * What an event says in its log. Where the log is, its address and its block, is the chain's to
 * say.
 */
export interface Emitted {
  /** The hash of the signature, unless the event is anonymous, then one word for each indexed field. */
  readonly topics: ReadonlyArray<Hex.Hex>;
  /** The other fields, encoded together. */
  readonly data: Hex.Hex;
}

/** What an instance of an event holds in place of a field of that name, whose value is lost. */
const KEPT = { _tag: "its tag is its name", log: "its log is where it comes from" };

/** The topics and the data of an event with these fields. */
export const encode = (event: unknown, values: unknown): Result.Result<Emitted, AbiError> => {
  const definition = definitionOf(event);
  if (definition === undefined) {
    return failed("InvalidDefinition", "Not an event: an event is a class of Ev.make");
  }
  const { name, topic, indexed, data, refused } = definition;
  const names = [...indexed.names, ...data.names];
  const lost = (["_tag", "log"] as const).find((field) => names.includes(field));
  if (lost !== undefined && isInstance(event, values, names)) {
    const message = `${name}: the value of its field ${lost} is not kept: ${KEPT[lost]}. Give its fields`;
    return failed("InvalidValue", message);
  }
  const given = Fields.valuesOf(indexed.names, values);
  return Result.mapError(
    Result.gen(function* () {
      const words = yield* Result.all(
        indexed.types.map((type, index) => encodeParameters([type], [given[index]])),
      );
      const body = yield* Fields.encode({ ...data, refused }, values);
      return {
        topics: [...(topic === undefined ? [] : [topic]), ...words.map(Hex.fromBytes)],
        data: Hex.fromBytes(body),
      };
    }),
    (failure) =>
      Fields.refusedBy(
        name,
        { names, types: [...indexed.types, ...data.types], refused },
        values,
        failure,
      ),
  );
};

/** Whether the values are a decoded event or a copy of one, which has a `log` that is no field. */
const isInstance = (event: unknown, values: unknown, names: ReadonlyArray<string>): boolean =>
  values instanceof (event as new () => object) ||
  (!names.includes("log") && Predicate.hasProperty(values, "log"));
