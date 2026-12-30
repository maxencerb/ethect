/** The topics a node is asked for, to get the logs of events. */
import { Result } from "effect";
import { encodeParameters, type Failed } from "../../abi/codec/parameters.ts";
import type { Type } from "../../abi/Type.ts";
import { AbiError } from "../../errors/AbiError.ts";
import { about, failed } from "../../internal/abiError.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Ev from "../Ev.ts";
import { type Definition, definitionOf } from "./event.ts";

/**
 * The `topics` of a log filter. The first says which events: one hash, or
 * several as alternatives. Each one after it matches an indexed field: a
 * value, several as alternatives, or `null` for any.
 */
export type Topics = ReadonlyArray<Hex.Hex | ReadonlyArray<Hex.Hex> | null>;

/** The indexed fields to match, each with one value or with several. */
export type Args = { readonly [field: string]: unknown };

/** The word a topic holds for a value of an indexed field. */
const topicOf = (field: string, type: Type<any, any>, value: unknown) =>
  Result.mapError(Result.map(encodeParameters([type], [value]), Hex.fromBytes), (failure) =>
    failure instanceof AbiError ? about(field, failure) : failure,
  );

/** What a topic is asked to be for a field: any value when none is given, the one given, or one of several. */
const matching = (field: string, type: Type<any, any>, value: unknown) => {
  if (value === undefined) return Result.succeed(null);
  if (!Array.isArray(value)) return topicOf(field, type, value);
  // a node reads an empty list as any value, where a list of none asks for no log at all
  return value.length === 0
    ? failed("InvalidValue", `${field}: a list of no value matches no log`)
    : Result.all(value.map((one) => topicOf(field, type, one)));
};

/** The topics that follow the first, for the indexed fields of one event. Those nothing is asked of at the end are left out. */
const fieldsOf = ({ name, indexed }: Definition, args: Args) => {
  const stray = Object.keys(args).find((field) => !indexed.names.includes(field));
  if (stray !== undefined) return failed("NotFound", `${stray} is not an indexed field of ${name}`);
  const asked = indexed.names.findLastIndex((field) => args[field] !== undefined) + 1;
  return Result.all(
    indexed.names
      .slice(0, asked)
      .map((field, index) => matching(field, indexed.types[index]!, args[field])),
  );
};

/**
 * The topics of a filter for the logs of `events`, with `args` to match
 * indexed fields of the one event there is.
 *
 * It fails where no log can be the answer: a class that is no event, an event
 * whose fields are not those of one, a value its type refuses, a list of no
 * value. The failure says which.
 */
export const topicsOf = (events: Ev.Events, args: Args = {}): Result.Result<Topics, Failed> => {
  const definitions: Array<Definition> = [];
  for (const event of typeof events === "function" ? [events] : events) {
    const definition = definitionOf(event);
    if (definition === undefined)
      return failed("InvalidDefinition", "Not an event: an event is a class of Ev.make");
    if (definition.refused !== undefined) return Result.fail(definition.refused);
    definitions.push(definition);
  }
  const topics = [...new Set(definitions.map((definition) => definition.topic))];
  const [first] = topics;
  if (first === undefined)
    return failed("InvalidValue", "No event is given: a filter of none matches no log");
  if (definitions.length === 1) {
    return Result.map(fieldsOf(definitions[0]!, args), (fields) => [first, ...fields]);
  }
  return Object.keys(args).length === 0
    ? Result.succeed([topics.length === 1 ? first : topics])
    : failed("InvalidValue", "Fields are matched for one event: several are given");
};
