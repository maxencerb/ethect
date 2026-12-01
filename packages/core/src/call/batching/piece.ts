/**
 * One piece of a group: calls that leave as one `eth_call`, through three tiers.
 *
 * ```text
 * 1. eth_call to Multicall3
 * 2. it answers nothing: the same eth_call, with its code placed by a state override
 * 3. the node refuses overrides: every call alone, through Call.direct
 * ```
 *
 * A piece that fails as a whole is halved, and a piece of one call is that call
 * alone. Every call ends with an outcome of its own: a piece never fails.
 */
import { Effect, Exit } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import type { CodecError } from "../../errors/CodecError.ts";
import type * as Address from "../../primitives/Address.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as Transport from "../../transport/service.ts";
import { direct } from "../direct.ts";
import type { Request } from "../Reader.ts";
import * as Memory from "./memory.ts";
import * as Multicall3 from "./multicall3.ts";
import type { Outcome } from "./outcome.ts";

type Requests = ReadonlyArray<Request>;
type Outcomes = Effect.Effect<ReadonlyArray<Outcome>, never, Transport.Transport>;

/** Runs calls at a block, in one `eth_call` where the node allows. */
export type Piece = (requests: Requests, block: BlockId.BlockId) => Outcomes;

const NUMBER = { _tag: "blockNumber" } as const;

/** A tag whose block changes: what is read at it twice may be read at two blocks. */
export const moves = (block: BlockId.BlockId): block is "latest" | "safe" | "finalized" =>
  block === "latest" || block === "safe" || block === "finalized";

/** The statuses a server refuses a request with whatever its size: not allowed, or too many of them. */
const refusals = [401, 403, 429];

/**
 * A failure that a smaller request would meet too: the node was not reached,
 * or its server refused the request before running it. Halving it would only
 * send more of what failed.
 */
const unreached = (error: Transport.Error | AbiError | CodecError): error is Transport.Error => {
  if (error._tag !== "TransportError") return false;
  const { reason } = error;
  return (
    reason._tag === "Unreachable" ||
    reason._tag === "ConnectionLost" ||
    (reason._tag === "HttpStatus" && refusals.includes(reason.status))
  );
};

/** Every call of a piece failed with the one failure of its request. */
const lost = (requests: Requests, error: Transport.Error): Outcomes =>
  Effect.succeed(requests.map(() => Exit.fail(error)));

/**
 * The block as every later request reads it: the number the node gives a tag
 * whose block changes. `pending` has no number to be read at again, and a block
 * named by its number or its hash is fixed already.
 */
export const pinned = (block: BlockId.BlockId) =>
  moves(block)
    ? direct.call({ to: undefined, data: "0x", block, batch: false, state: NUMBER }).pipe(
        Effect.map((number): BlockId.BlockId => BigInt(number)),
        Effect.orElseSucceed(() => block),
      )
    : Effect.succeed(block);

/** The pieces of one node: its aggregator is at `address`, and `memory` is what was found of it. */
export const pieceOf = (address: Address.Address, memory: Memory.Memory): Piece => {
  /** One `eth_call` of `aggregate3`: the outcome of each call, or nothing where no Multicall3 answered. */
  const ask = (requests: Requests, block: BlockId.BlockId, placed: boolean) =>
    Effect.gen(function* () {
      const data = yield* Effect.fromResult(Multicall3.aggregate(requests));
      const override = placed ? Multicall3.placedAt(address) : undefined;
      const answer = yield* call({ to: address, data }, block, override);
      // a call to an address with no code succeeds, and returns nothing
      if (answer === "0x") return undefined;
      return yield* Effect.fromResult(Multicall3.outcomesOf(answer, requests.length));
    });

  /** Tier 3, and the end of every halving: each call as a request of its own. */
  const alone = (requests: Requests, block: BlockId.BlockId): Outcomes =>
    Effect.flatMap(requests.length === 1 ? Effect.succeed(block) : pinned(block), (at) =>
      Effect.forEach(requests, (request) => Effect.exit(direct.call({ ...request, block: at })), {
        concurrency: "unbounded",
      }),
    );

  /** Each half of a piece, at one block. */
  const halved = (requests: Requests, block: BlockId.BlockId): Outcomes =>
    Effect.flatMap(pinned(block), (at) => {
      const middle = Math.ceil(requests.length / 2);
      return Effect.map(
        Effect.all([piece(requests.slice(0, middle), at), piece(requests.slice(middle), at)], {
          concurrency: "unbounded",
        }),
        (halves) => halves.flat(),
      );
    });

  /**
   * Whether the node takes a state override. Asked once, with the smallest
   * aggregate there is, when a larger one failed: the answer tells a node
   * that refuses overrides from a piece that was too much for it.
   */
  const overridden = (block: BlockId.BlockId) =>
    Effect.suspend(() =>
      memory.overrides !== undefined
        ? Effect.succeed(memory.overrides)
        : ask([Multicall3.probeOf(address, block)], block, true).pipe(
            Effect.map((outcomes) => outcomes !== undefined),
            Effect.catchIf(
              (error) => !unreached(error),
              () => Effect.succeed(false),
            ),
            Effect.tap((taken) => Effect.sync(() => void (memory.overrides = taken))),
            // not reached: nothing was learnt, and nothing is remembered
            Effect.orElseSucceed(() => false),
          ),
    );

  /** Tier 2. A node that refuses the override, or does nothing of it, is on tier 3 from then on. */
  const placed = (requests: Requests, block: BlockId.BlockId): Outcomes =>
    memory.overrides === false
      ? alone(requests, block)
      : Effect.matchEffect(ask(requests, block, true), {
          onFailure: (error) =>
            unreached(error)
              ? lost(requests, error)
              : Effect.flatMap(overridden(block), (taken) =>
                  taken ? halved(requests, block) : alone(requests, block),
                ),
          onSuccess: (outcomes) => {
            memory.overrides = outcomes !== undefined;
            return outcomes === undefined ? alone(requests, block) : Effect.succeed(outcomes);
          },
        });

  /** Tier 1. No answer means no Multicall3 at that block: it is placed there instead. */
  const deployed = (requests: Requests, block: BlockId.BlockId): Outcomes =>
    Effect.matchEffect(ask(requests, block, false), {
      onFailure: (error) => (unreached(error) ? lost(requests, error) : halved(requests, block)),
      onSuccess: (outcomes) => {
        if (outcomes !== undefined) return Effect.succeed(outcomes);
        Memory.missed(memory, block);
        return placed(requests, block);
      },
    });

  const piece: Piece = (requests, block) =>
    Effect.suspend(() => {
      if (requests.length === 1) return alone(requests, block);
      return Memory.deployedAt(memory, block) ? deployed(requests, block) : placed(requests, block);
    });

  return piece;
};
