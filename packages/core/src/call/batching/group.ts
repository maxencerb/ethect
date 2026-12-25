/**
 * One group: the reads of one node at one block, answered together.
 *
 * ```text
 * the same call twice           sent once, answered twice
 * the state of the chain        asked inside the call, beside the reads: it is of their block
 * the base fee, on a node that  the node's: the header first, and the group at the hash of
 * cannot be paid inside a call  that block
 * more than the limits          cut in pieces, all at one block
 * a read alone                  the request it would be without batching
 * a value of the chain under    asked of the contract a group asks, in requests of its own
 * an override                   that carry the override
 * ```
 */
import { Effect, Exit } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as Transport from "../../transport/service.ts";
import { baseFeeOf, direct, execute } from "../direct.ts";
import { blockAt } from "../../internal/blockAt.ts";
import type { Request } from "../Reader.ts";
import { FEE, funding, readsFee } from "./aggregate.ts";
import { cut, type Limits } from "./cut.ts";
import { type Asked, askedOf, dependsOnArbos } from "./inside.ts";
import type { Known } from "./known.ts";
import * as Multicall3 from "./multicall3.ts";
import type { Outcome } from "./outcome.ts";
import { type Piece, pinned } from "./piece.ts";

type Outcomes = Effect.Effect<ReadonlyArray<Outcome>, never, Transport.Transport>;

/** Answers requests that are all at one block: an outcome for each, in order. */
export type Group = (requests: ReadonlyArray<Request>) => Outcomes;

/**
 * What tells two calls apart in a group: where they go, with which bytes, and whether it is the
 * state of the chain that is read, which is not always what a call with these bytes returns.
 */
const keyOf = ({ to, data, state }: Request) => `${to}${data}${state?._tag ?? ""}`;

/** The requests, each once, and the place among them of each one given. */
const onceOf = (requests: ReadonlyArray<Request>) => {
  const places = new Map<string, number>();
  const once: Array<Request> = [];
  const placeOf = requests.map((request) => {
    const key = keyOf(request);
    const place = places.get(key) ?? once.push(request) - 1;
    places.set(key, place);
    return place;
  });
  return { once, placeOf };
};

/**
 * The group of a node: its aggregator is at `address`, `piece` runs what is
 * asked of it, and `known` is what was found of it.
 */
export const groupOf = (
  address: Address.Address,
  limits: Limits,
  piece: Piece,
  known: Known,
): Group => {
  /** The outcome of each call, in order: in as many requests as the limits say, at one block. */
  const carried = Effect.fnUntraced(function* (
    calls: ReadonlyArray<Request>,
    block: BlockId.BlockId,
  ) {
    const pieces = cut(calls, limits);
    // several requests at a tag whose block changes would read several blocks: its number is fixed
    // first
    const fixed = pieces.length > 1 ? yield* pinned(block) : block;
    const outcomes = yield* Effect.forEach(pieces, (requests) => piece(requests, fixed), {
      concurrency: "unbounded",
    });
    return outcomes.flat();
  });

  /**
   * Several reads, as the calls that carry them inside one `eth_call`, on a chain that is ArbOS or
   * is not.
   */
  const inside = Effect.fnUntraced(function* (
    reads: ReadonlyArray<Request>,
    block: BlockId.BlockId,
    arbos: boolean,
  ) {
    // the base fee of a node that cannot be paid inside a call is in the header of the block:
    // it is read first, and the group at the hash of that block, which no reorg can change
    const fee = reads.find(readsFee);
    const header =
      fee !== undefined && !(yield* known.paid(fee))
        ? yield* Effect.exit(blockAt(block))
        : undefined;
    const hash = header !== undefined && Exit.isSuccess(header) ? header.value.hash : null;
    const fromHeader = (found: NonNullable<typeof header>): Asked => ({
      entries: [],
      answer: () => (Exit.isSuccess(found) ? baseFeeOf(found.value) : Exit.failCause(found.cause)),
    });
    const asked = reads.map((read) =>
      read === fee && header !== undefined ? fromHeader(header) : askedOf(read, arbos),
    );
    const { once, placeOf } = onceOf(asked.flatMap(({ entries }) => entries));
    const said = yield* carried(once, hash === null ? block : { blockHash: hash });
    let next = 0;
    const answers = asked.map(({ entries, answer }) =>
      answer(entries.map(() => said[placeOf[next++]!])),
    );
    return yield* Effect.forEach(
      reads,
      // what the chain does not hold is the node's to give
      (read, index) => {
        const outcome = answers[index];
        return outcome === undefined ? Effect.exit(direct.call(read)) : Effect.succeed(outcome);
      },
      { concurrency: "unbounded" },
    );
  });

  /**
   * Several reads. Where they depend on the chain being ArbOS and the node was
   * never asked, it is asked beside the group, which leaves at once as for any
   * other chain: on ArbOS, that one time, the group is asked again.
   */
  const together = Effect.fnUntraced(function* (
    reads: ReadonlyArray<Request>,
    block: BlockId.BlockId,
  ): Effect.fn.Return<ReadonlyArray<Outcome>, never, Transport.Transport> {
    // calls of contracts alone: each carries itself
    if (reads.every(({ state }) => state === undefined)) return yield* carried(reads, block);
    const arbos = reads.some(dependsOnArbos) ? known.isArbos() : false;
    if (arbos !== undefined) return yield* inside(reads, block, arbos);
    const [outcomes, found] = yield* Effect.all(
      [inside(reads, block, false), Effect.exit(known.arbos)],
      { concurrency: "unbounded" },
    );
    // a node that could not say: what depends on its answer fails with why
    if (Exit.isFailure(found)) {
      return outcomes.map((outcome, index) =>
        dependsOnArbos(reads[index]!) ? Exit.failCause(found.cause) : outcome,
      );
    }
    return found.value ? yield* inside(reads, block, true) : outcomes;
  });

  /**
   * A read of the state of the chain that has an override: what a contract
   * sees under it. It is asked of the contract a group asks, so that it is the
   * same value: each call that carries it is a request of its own, with the
   * override, and the one of the base fee offers a fee.
   */
  const underOverride = Effect.fnUntraced(function* (
    read: Request,
  ): Effect.fn.Return<Outcome, never, Transport.Transport> {
    const arbos = dependsOnArbos(read) ? yield* Effect.exit(known.arbos) : Exit.succeed(false);
    if (Exit.isFailure(arbos)) return Exit.failCause(arbos.cause);
    const paying = readsFee(read) && (yield* known.paid(read));
    /** The call offers a fee, and the override that it carries also pays for it. */
    const paid = (entry: Request) =>
      execute({ ...entry, stateOverride: funding(entry.from, entry.stateOverride) }, FEE);
    const { entries, answer } = askedOf(read, arbos.value);
    const outcomes = yield* Effect.forEach(
      entries,
      (entry) => Effect.exit(paying ? paid(entry) : direct.call(entry)),
      { concurrency: "unbounded" },
    );
    // what the chain does not hold is the node's to give, whatever the override
    const { stateOverride: _state, blockOverride: _block, ...plain } = read;
    return answer(outcomes) ?? (yield* Effect.exit(direct.call(plain)));
  });

  /** A read alone: the request it would be without batching. */
  const alone = (read: Request): Outcomes =>
    read.state !== undefined &&
    (read.stateOverride !== undefined || read.blockOverride !== undefined)
      ? Effect.map(underOverride(read), (outcome) => [outcome])
      : piece([read], read.block);

  return (requests) => {
    const asked = requests.map((request) => Multicall3.aimedAt(address, request));
    const [first] = asked;
    if (first === undefined) return Effect.succeed([]);
    if (asked.length === 1) return alone(first);
    const { once, placeOf } = onceOf(asked);
    const outcomes = once.length === 1 ? alone(first) : together(once, first.block);
    return once.length === requests.length
      ? outcomes
      : Effect.map(outcomes, (answers) => placeOf.map((place) => answers[place]!));
  };
};
