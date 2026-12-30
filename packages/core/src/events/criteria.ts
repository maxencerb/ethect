/** Which logs a filter asks a node for: the contracts they come from, and their topics. */
import { Effect, Predicate, Result } from "effect";
import type * as Ev from "../contract/Ev.ts";
import { type Args, type Topics, topicsOf } from "../contract/internal/topics.ts";
import { type Failed, fromCodec } from "../abi/codec/parameters.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { ask } from "../internal/ask.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import { getLogs } from "../rpc/namespaces/eth/filters.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Log from "../rpc/shapes/chain/Log.ts";
import type { Error, Transport } from "../transport/service.ts";

/** What every request for logs carries, whatever the blocks it is about. */
export interface Criteria {
  readonly address?: Address.Address | ReadonlyArray<Address.Address>;
  readonly topics: Topics;
}

/** The part of a filter that says which logs. */
export interface Matching {
  readonly address?: Address.Address | ReadonlyArray<Address.Address> | undefined;
  readonly args?: object | undefined;
}

const isEmptyList = (value: unknown) => Array.isArray(value) && value.length === 0;

/**
 * The criteria of the logs of `events` that a filter matches.
 *
 * None when no log can match: no event, no address, or a field given a list of
 * no value. A node reads an empty list as "any", so the node is not asked. It
 * fails where a value is not one its field takes, and where an anonymous event is asked of no
 * contract in particular.
 */
export const criteriaOf = (
  events: Ev.Events,
  { address, args = {} }: Matching,
): Result.Result<Criteria | undefined, Failed> =>
  isEmptyList(events) || isEmptyList(address) || Object.values(args).some(isEmptyList)
    ? Result.succeed(undefined)
    : Result.map(topicsOf(events, args as Args, address === undefined), (topics) =>
        address === undefined ? { topics } : { address, topics },
      );

/**
 * {@link criteriaOf} as an effect: what it fails with is an `AbiError`, or what a type of your own
 * among the indexed fields fails with.
 */
export const criteriaFor = <E extends Ev.Events>(
  events: E,
  matching: Matching,
): Effect.Effect<Criteria | undefined, AbiError | Ev.FilterError<E>> =>
  fromCodec(criteriaOf(events, matching)) as Effect.Effect<
    Criteria | undefined,
    AbiError | Ev.FilterError<E>
  >;

/** A range of blocks. An end that is not given is the latest block. */
export interface Span {
  readonly fromBlock?: bigint | BlockId.Tag;
  readonly toBlock?: bigint | BlockId.Tag;
}

/** The blocks a request for logs is about: a range, or the one block of a hash. */
export type Blocks = Span | { readonly blockHash: Hash.Hash };

/**
 * What a log is known by. Its index is not enough: some nodes count the logs of each transaction
 * from 0, and two logs of a block have one index then. So what it holds is a part of it: two logs are
 * one when nothing tells them apart.
 */
export const keyOf = ({
  blockHash,
  transactionHash,
  logIndex,
  address,
  topics,
  data,
}: Log.Log): string =>
  `${blockHash}:${transactionHash}:${logIndex}:${address}:${topics.join()}:${data}`;

/** Whether each log comes after the one before it, so that none is there twice. */
const isInOrder = (logs: ReadonlyArray<Log.Log>): boolean =>
  logs.every((log, index) => {
    if (index === 0) return true;
    const before = logs[index - 1]!;
    return log.blockNumber === before.blockNumber
      ? log.logIndex! > before.logIndex!
      : log.blockNumber! > before.blockNumber!;
  });

/** The logs of an answer, each once: a gateway that asks several nodes may give one twice. */
const once = (logs: ReadonlyArray<Log.Log>): ReadonlyArray<Log.Log> => {
  if (isInOrder(logs)) return logs;
  const byKey = new Map<string, Log.Log>();
  for (const log of logs) {
    const key = keyOf(log);
    if (!byKey.has(key)) byKey.set(key, log);
  }
  return [...byKey.values()];
};

/** Whether a value is the one asked for, or one of several. Any is when none is named. */
const oneOf = <A>(asked: A | ReadonlyArray<A> | null | undefined): Predicate.Predicate<unknown> => {
  if (asked === undefined || asked === null) return () => true;
  if (!Array.isArray(asked)) return (value) => value === asked;
  const all = new Set<unknown>(asked);
  return (value) => all.has(value);
};

/**
 * Whether a log is one that the criteria ask for. A node is not believed on it: behind one URL, or
 * a fallback, a filter may be asked of a node that has another one under the same id, and the
 * transfer of another token would be taken for a payment.
 */
export const isAsked = ({ address, topics }: Criteria): Predicate.Predicate<Log.Log> => {
  const isFrom = oneOf(address);
  const isTopic = topics.map((topic) => oneOf(topic));
  return (log) =>
    isFrom(log.address) && isTopic.every((matches, index) => matches(log.topics[index]));
};

/** Whether a log is in a range, as far as its ends are numbers. */
const isWithin =
  ({ fromBlock, toBlock }: Span): Predicate.Predicate<Log.Log> =>
  ({ blockNumber }) =>
    blockNumber === null ||
    (!(typeof fromBlock === "bigint" && blockNumber < fromBlock) &&
      !(typeof toBlock === "bigint" && blockNumber > toBlock));

/**
 * `eth_getLogs` for these criteria and blocks. Nothing is asked when no log can match. What was not
 * asked for is left out: an answer that holds more than the question still holds what was asked.
 *
 * One block that is asked for by its hash is not checked here: logs of another block say that the
 * answer is about that one, and holds none of what was asked.
 */
export const logsIn = (
  criteria: Criteria | undefined,
  blocks: Blocks,
): Effect.Effect<ReadonlyArray<Log.Log>, Error, Transport> =>
  criteria === undefined
    ? Effect.succeed([])
    : Effect.map(ask(getLogs({ ...criteria, ...blocks })), (logs) =>
        once(
          logs.filter(
            Predicate.and(isAsked(criteria), "blockHash" in blocks ? () => true : isWithin(blocks)),
          ),
        ),
      );
