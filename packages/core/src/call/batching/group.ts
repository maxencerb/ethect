/**
 * One group: the reads of one node at one block, answered together.
 *
 * ```text
 * the same call twice           sent once, answered twice
 * the state of the chain        a call to the aggregator itself
 * its block number, base fee    asked of the node, at the block of the group
 * more than the limits          cut in pieces, all at one block
 * ```
 */
import { Effect } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Transport from "../../transport/service.ts";
import type { Request } from "../Reader.ts";
import { cut, type Limits } from "./cut.ts";
import type { Outcome } from "./outcome.ts";
import { moves, type Piece, pinned } from "./piece.ts";

/** Answers requests that are all at one block: an outcome for each, in order. */
export type Group = (
  requests: ReadonlyArray<Request>,
) => Effect.Effect<ReadonlyArray<Outcome>, never, Transport.Transport>;

/** What tells two calls apart in a group: where they go, and with which bytes. */
const keyOf = ({ to, data }: Request) => `${to}${data}`;

/**
 * What a call to the aggregator would not say as the node does. Inside an
 * `eth_call` a node gives a base fee of zero, and on Arbitrum a contract sees
 * the number of an L1 block. Both are asked of the node instead.
 */
const ofTheNode = ({ state }: Request) =>
  state?._tag === "blockNumber" || state?._tag === "baseFee";

/** The group of a node, whose aggregator is at `address` and whose pieces `piece` runs. */
export const groupOf = (address: Address.Address, limits: Limits, piece: Piece): Group => {
  /** A read of the state of the chain is a call to the aggregator itself, wherever that one is. */
  const aimed = (request: Request): Request =>
    request.state === undefined ? request : { ...request, to: address };

  return (requests) => {
    const asked = requests.map(aimed);
    const distinct = [...new Map(asked.map((request) => [keyOf(request), request])).values()];
    const pieces = [
      ...cut(
        distinct.filter((request) => !ofTheNode(request)),
        limits,
      ),
      ...distinct.filter(ofTheNode).map((request) => [request]),
    ];
    const [{ block } = { block: "latest" as const }] = distinct;
    // several requests at a tag whose block changes would read several blocks: its number is fixed first
    const fixed = pieces.length > 1 && moves(block) ? pinned(block) : Effect.succeed(block);
    return Effect.gen(function* () {
      const at = yield* fixed;
      const outcomes = yield* Effect.forEach(pieces, (requests) => piece(requests, at), {
        concurrency: "unbounded",
      });
      const answered = outcomes.flat();
      const answers = new Map(
        pieces.flat().map((request, index) => [keyOf(request), answered[index]!]),
      );
      return asked.map((request) => answers.get(keyOf(request))!);
    });
  };
};
