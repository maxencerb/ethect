/** What an event holds of its definition, and logs read as events. */
import { Predicate, Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import { decodeParameters } from "../../abi/codec/parameters.ts";
import type { Indexed, Type } from "../../abi/Type.ts";
import type { Fields as Written } from "../../abi/types/struct.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Wire from "../../rpc/shapes/chain/Log.ts";
import type * as Ev from "../Ev.ts";
import { type Fields, fieldsOf, named } from "./fields.ts";
import { hashOf, signatureOf } from "./signature.ts";

/** The key under which an event class holds its definition. */
export const TypeId = "~@ethect/core/Ev";

/** What an event is made of. */
export interface Definition {
  readonly name: string;
  /** `Transfer(address,address,uint256)` */
  readonly signature: string;
  /** The hash of the signature: the first topic of its logs. */
  readonly topic: Hash.Hash;
  /** The fields stored in topics, in order. A log has one topic for each, after the first. */
  readonly indexed: Part;
  /** The fields stored in the data of a log, in order. */
  readonly data: Part;
  /** Why the fields are not those of an event, when they are not: no log is one of it. */
  readonly refused: AbiError | undefined;
}

/** Some of the fields of an event: their names and their types, in order. */
type Part = Pick<Fields, "names" | "types">;

const isIndexed = (type: Type<any>): type is Indexed<any> =>
  "indexed" in type && type.indexed === true;

/** The type Solidity declares for a field: an indexed one that is hashed is declared as what is hashed. */
const declared = (type: Type<any>): Type<any> => (isIndexed(type) && type.hashed) || type;

/** The definition of the event `name`, from its fields as they are written. */
export const define = (name: string, written: Written): Definition => {
  const { names, types, refused } = fieldsOf(written);
  const only = (indexed: boolean): Part => {
    const kept = names.filter((_, index) => isIndexed(types[index]!) === indexed);
    return { names: kept, types: kept.map((field) => written[field]!) };
  };
  const signature = signatureOf(name, types.map(declared));
  const topic = hashOf(signature);
  return { name, signature, topic, indexed: only(true), data: only(false), refused };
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

/** The fields of an event, from a log of it: the topics after the first hold the indexed ones, one word each. */
const fieldsIn = (
  { indexed, data, refused }: Definition,
  log: Wire.Log,
): Result.Result<{ readonly [name: string]: unknown }, AbiError> => {
  if (refused !== undefined) return Result.fail(refused);
  const decode = (types: Part["types"], bytes: Hex.Hex) =>
    Result.flatMap(bytesOf(bytes), (words) => decodeParameters(types, words));
  return Result.flatMap(decode(indexed.types, Hex.concat(...log.topics.slice(1))), (topics) =>
    Result.map(decode(data.types, log.data), (values) => ({
      ...named(indexed.names, topics),
      ...named(data.names, values),
    })),
  );
};

/** How a log is looked up: by its first topic, and by how many topics follow it. */
const keyOf = (topic: Hash.Hash | undefined, indexed: number) => `${topic}:${indexed}`;

/**
 * Decodes logs in one pass. Each log is looked up once, among the events
 * that have its first topic and as many indexed fields as it has other topics:
 * that tells apart two events of one signature. It is given to the first of
 * them it decodes as, with the place of that event in `events`. A log that is
 * none of the events, or that is not in a block, is left out.
 */
export const decode = <Place>(
  events: ReadonlyArray<readonly [place: Place, event: unknown]>,
  logs: ReadonlyArray<Wire.Log>,
  emit: (place: Place, event: object) => void,
): void => {
  type Candidate = readonly [Place, new (value: object) => object, Definition];
  const byKey = new Map<string, Array<Candidate>>();
  for (const [place, event] of events) {
    const definition = definitionOf(event);
    if (definition === undefined) continue;
    const key = keyOf(definition.topic, definition.indexed.names.length);
    const candidates = byKey.get(key) ?? [];
    candidates.push([place, event as Candidate[1], definition]);
    byKey.set(key, candidates);
  }
  for (const log of logs) {
    const candidates = byKey.get(keyOf(log.topics[0], log.topics.length - 1));
    if (candidates === undefined) continue;
    const where = inBlock(log);
    if (where === undefined) continue;
    for (const [place, Event, definition] of candidates) {
      const fields = fieldsIn(definition, log);
      if (Result.isFailure(fields)) continue;
      emit(place, new Event({ ...fields.success, log: where }));
      break;
    }
  }
};
