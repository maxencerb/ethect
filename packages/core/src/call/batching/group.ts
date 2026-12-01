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
 * ```
 */
import { Effect, Exit } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as Transport from "../../transport/service.ts";
import { baseFeeOf, blockAt, direct } from "../direct.ts";
import type { Request } from "../Reader.ts";
import { readsFee } from "./aggregate.ts";
import { cut, type Limits } from "./cut.ts";
import { type Asked, askedOf, dependsOnArbos } from "./inside.ts";
import type { Known } from "./known.ts";
import * as Multicall3 from "./multicall3.ts";
import type { Outcome } from "./outcome.ts";
import { type Piece, pinned } from "./piece.ts";

type Outcomes = Effect.Effect<ReadonlyArray<Outcome>, never, Transport.Transport>;

/** Answers requests that are all at one block: an outcome for each, in order. */
export type Group = (requests: ReadonlyArray<Request>) => Outcomes;

/** What tells two calls apart in a group: where they go, and with which bytes. */
const keyOf = ({ to, data }: Request) => `${to}${data}`;

/** The requests, each once. */
const distinct = (requests: ReadonlyArray<Request>): ReadonlyArray<Request> => [
  ...new Map(requests.map((request) => [keyOf(request), request])).values(),
];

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
  /** Several reads, as the calls that carry them inside one `eth_call`, on a chain that is ArbOS or is not. */
  const inside = (reads: ReadonlyArray<Request>, block: BlockId.BlockId, arbos: boolean) =>
    Effect.gen(function* () {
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
        answer: () =>
          Exit.isSuccess(found) ? baseFeeOf(found.value) : Exit.failCause(found.cause),
      });
      const asked = reads.map((read) =>
        read === fee && header !== undefined ? fromHeader(header) : askedOf(read, arbos),
      );
      const pieces = cut(distinct(asked.flatMap(({ entries }) => entries)), limits);
      const at = hash === null ? block : { blockHash: hash };
      // several requests at a tag whose block changes would read several blocks: its number is fixed first
      const fixed = pieces.length > 1 ? yield* pinned(at) : at;
      const outcomes = yield* Effect.forEach(pieces, (requests) => piece(requests, fixed), {
        concurrency: "unbounded",
      });
      const answered = outcomes.flat();
      const said = new Map(pieces.flat().map((entry, index) => [keyOf(entry), answered[index]]));
      return yield* Effect.forEach(
        reads,
        (read, index) => {
          const { entries, answer } = asked[index]!;
          const outcome = answer(entries.map((entry) => said.get(keyOf(entry))));
          // what the chain does not hold is the node's to give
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
  const together = (reads: ReadonlyArray<Request>, block: BlockId.BlockId): Outcomes =>
    Effect.gen(function* () {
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

  return (requests) => {
    const asked = requests.map((request) => Multicall3.aimedAt(address, request));
    const reads = distinct(asked);
    const [first] = reads;
    if (first === undefined) return Effect.succeed([]);
    return Effect.map(
      reads.length === 1 ? piece(reads, first.block) : together(reads, first.block),
      (outcomes) => {
        const answers = new Map(reads.map((read, index) => [keyOf(read), outcomes[index]!]));
        return asked.map((request) => answers.get(keyOf(request))!);
      },
    );
  };
};
