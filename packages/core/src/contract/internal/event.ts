/** What an event holds of its definition, and logs read as events. */
import { Predicate, Result } from "effect";
import { bytesOf, wordsOf } from "../../abi/codec/hex.ts";
import { decodeParameters } from "../../abi/codec/parameters.ts";
import type { Indexed, Type } from "../../abi/Type.ts";
import type { Fields as Written } from "../../abi/types/struct.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Wire from "../../rpc/shapes/chain/Log.ts";
import type * as Ev from "../Ev.ts";
import { type Fields, fieldsOf } from "./fields.ts";
import { Signature } from "./signature.ts";

/** The key under which an event class holds its definition. */
export const TypeId = "~@ethect/core/Ev";

/** What an event is made of. */
export interface Definition {
  readonly name: string;
  /** `Transfer(address,address,uint256)` */
  readonly signature: string;
  /** The hash of the signature: the first topic of its logs. An anonymous event has none. */
  readonly topic: Hash.Hash | undefined;
  /** The fields stored in topics, in order. A log has one topic for each, after that hash. */
  readonly indexed: Part;
  /** The fields stored in the data of a log, in order. */
  readonly data: Part;
  /** Why the fields are not those of an event, when they are not: no log is one of it. */
  readonly refused: AbiError | undefined;
}

/** Some of the fields of an event: their names and their types, in order. */
type Part = Pick<Fields, "names" | "types">;

const isIndexed = (type: Type<any, any>): type is Indexed<any, any> =>
  "indexed" in type && type.indexed === true;

/** The type Solidity declares for a field: an indexed one that is hashed is declared as what is hashed. */
const declared = (type: Type<any, any>): Type<any, any> => (isIndexed(type) && type.hashed) || type;

/** The definition of the event `name`, from its fields as they are written. */
export const define = (name: string, written: Written, anonymous: boolean): Definition => {
  const { names, types, refused } = fieldsOf(written);
  const only = (indexed: boolean): Part => {
    const kept = names.filter((_, index) => isIndexed(types[index]!) === indexed);
    return { names: kept, types: kept.map((field) => written[field]!) };
  };
  const known = new Signature(name, types.map(declared));
  return {
    name,
    signature: known.text,
    get topic() {
      return anonymous ? undefined : known.topic;
    },
    indexed: only(true),
    data: only(false),
    refused,
  };
};

/** The definition of an event class. None for a class that `Ev.make` did not build. */
export const definitionOf = (event: unknown): Definition | undefined =>
  Predicate.hasProperty(event, TypeId) ? (event[TypeId] as Definition) : undefined;

/** The log as where an event comes from. None for a log that is not in a block. */
const inBlock = (log: Wire.Log): Ev.Log | undefined => {
  const { blockHash, blockNumber, transactionHash, logIndex } = log;
  return blockHash === null || blockNumber === null || transactionHash === null || logIndex === null
    ? undefined
    : { ...log, blockHash, blockNumber, transactionHash, logIndex, removed: log.removed ?? false };
};

/** How many topics the logs of an event have before those of its fields: the hash, or none. */
const named = ({ topic }: Definition): number => (topic === undefined ? 0 : 1);

/**
 * The fields of an event, from a log of it: the topics after the hash of the
 * signature hold the indexed ones, one word each. None when the log is not one of it.
 */
const fieldsIn = (
  definition: Definition,
  log: Wire.Log,
): { [name: string]: unknown } | undefined => {
  const { indexed, data, refused } = definition;
  if (refused !== undefined) return undefined;
  const words = wordsOf(log.topics, named(definition));
  if (words === undefined) return undefined;
  const topics = decodeParameters(indexed.types, words);
  if (Result.isFailure(topics)) return undefined;
  const body = bytesOf(log.data);
  if (Result.isFailure(body)) return undefined;
  const values = decodeParameters(data.types, body.success);
  if (Result.isFailure(values)) return undefined;
  // fields that are not refused are named by identifiers: none is `__proto__`
  const fields: { [name: string]: unknown } = {};
  for (let index = 0; index < indexed.names.length; index++) {
    fields[indexed.names[index]!] = topics.success[index];
  }
  for (let index = 0; index < data.names.length; index++) {
    fields[data.names[index]!] = values.success[index];
  }
  return fields;
};

/**
 * Decodes logs in one pass. Each log is looked up once, among the events
 * that have its first topic and as many indexed fields as it has other topics:
 * that tells apart two events of one signature. It is given to the first of
 * them it decodes as, with the place of that event in `events`. A log that is
 * none of the events, or that is not in a block, is left out.
 *
 * No topic names an anonymous event: a log whose first topic is that of no
 * event given is one when it has as many topics as the event has indexed
 * fields, and decodes.
 */
export const decode = <Place>(
  events: ReadonlyArray<readonly [place: Place, event: unknown]>,
  logs: ReadonlyArray<Wire.Log>,
  emit: (place: Place, event: object) => void,
): void => {
  type Candidate = readonly [Place, new (value: object) => object, Definition];
  const byTopic = new Map<string | undefined, Array<Candidate>>();
  for (const [place, event] of events) {
    const definition = definitionOf(event);
    if (definition === undefined) continue;
    const candidates = byTopic.get(definition.topic) ?? [];
    candidates.push([place, event as Candidate[1], definition]);
    byTopic.set(definition.topic, candidates);
  }
  const anonymous = byTopic.get(undefined) ?? [];
  for (const log of logs) {
    const topic = log.topics[0] ?? "";
    // what a node answered is in lowercase already; a log from elsewhere may be in either case
    const candidates = byTopic.get(topic) ?? byTopic.get(topic.toLowerCase()) ?? anonymous;
    if (candidates.length === 0) continue;
    const where = inBlock(log);
    if (where === undefined) continue;
    for (const [place, Event, definition] of candidates) {
      if (definition.indexed.names.length + named(definition) !== log.topics.length) continue;
      const fields = fieldsIn(definition, log);
      if (fields === undefined) continue;
      // last, as it always came: it takes the place of a field named `log`
      fields.log = where;
      emit(place, new Event(fields));
      break;
    }
  }
};
