/**
 * How the state of the chain is read: alone, beside the reads of a group, and under an override.
 * The calls of `state.ts` bring it in their request, where a reader finds it: a program that reads
 * no state ships none of it.
 */
import { Effect, Exit } from "effect";
import { unknown } from "../contract/internal/revert.ts";
import type * as Revert from "../contract/Revert.ts";
import { ask } from "../internal/ask.ts";
import { atNumber, blockAt, numberOf } from "../internal/blockAt.ts";
import { chainId } from "../internal/chainId.ts";
import { word } from "../internal/integer.ts";
import type * as Hex from "../primitives/Hex.ts";
import { getBalance } from "../rpc/namespaces/eth/state.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Transport from "../transport/service.ts";
import { Staying } from "../transport/staying.ts";
import { away } from "../transport/mismatch.ts";
import type { aggregateOf, refusalAt } from "./batching/aggregate.ts";
import { FEE, funding, readsFee } from "./batching/aggregate.ts";
import { type Asked, askedOf, dependsOnArbos } from "./batching/inside.ts";
import { type Id, knownOf } from "./batching/known.ts";
import type { Memory } from "./batching/memory.ts";
import { onceOf } from "./batching/once.ts";
import type { Outcome } from "./batching/outcome.ts";
import type { State } from "./Call.ts";
import { direct, execute } from "./direct.ts";
import type { Request } from "./Reader.ts";

/**
 * The node of a group: what was found of it, and how it is asked. The group gives its aggregator,
 * so that a state read alone, on a reader that does not batch, ships none.
 */
export interface Node {
  readonly memory: Memory;
  /** Asks the id of its chain, when that is not as the transport gives it. */
  readonly id: Id | undefined;
  readonly aggregate: ReturnType<typeof aggregateOf>;
  readonly refusalAt: (block: BlockId.BlockId) => ReturnType<typeof refusalAt>;
  /** The outcome of each call, in order: in as many requests as the limits say, at one block. */
  readonly carried: (
    calls: ReadonlyArray<Request>,
    block: BlockId.BlockId,
  ) => Effect.Effect<ReadonlyArray<Outcome>, never, Transport.Transport>;
}

/** What reads the state of the chain. */
export interface StateReads {
  /** Alone: the plain method that gives it, as the word a getter of Multicall3 returns for it. */
  readonly plain: (
    state: State,
    block: BlockId.BlockId,
  ) => Effect.Effect<Hex.Hex, Revert.Unknown | Transport.Error, Transport.Transport>;
  /** Inside a call, beside the other reads of a group: it is of their block. */
  readonly beside: (
    node: Node,
    reads: ReadonlyArray<Request>,
    block: BlockId.BlockId,
  ) => Effect.Effect<ReadonlyArray<Outcome>, never, Transport.Transport>;
  /** With an override: what a contract sees under it. */
  readonly overridden: (
    node: Node,
    read: Request,
  ) => Effect.Effect<Outcome, never, Transport.Transport>;
}

/** A number as a function returns it: one word. */
const returned = (value: bigint | number): Hex.Hex => `0x${word(value)}`;

/** What `blockhash` gives for a block the chain does not have. */
const noHash = returned(0);

/**
 * The base fee of a block, from its header. A chain without a base fee has no
 * opcode for it: there, the getter reverts.
 */
const baseFeeOf = ({
  baseFeePerGas,
}: {
  readonly baseFeePerGas?: bigint | undefined;
}): Exit.Exit<Hex.Hex, Revert.Unknown> =>
  baseFeePerGas === undefined ? Exit.fail(unknown("0x")) : Exit.succeed(returned(baseFeePerGas));

const plain: StateReads["plain"] = (state, block) => {
  switch (state._tag) {
    case "BlockNumber":
      return typeof block === "object" && "blockHash" in block
        ? Effect.map(blockAt(block), (found) => returned(found.number!))
        : Effect.map(numberOf(block), returned);
    case "ChainId":
      // The wallet sends eth_chainId even when it moved. Its answer has to
      // agree with the chain the group started on.
      return Effect.flatMap(chainId, (id) =>
        Effect.flatMap(Staying, (chain) =>
          chain !== undefined && chain.id !== id
            ? Effect.fail(away(chain, "eip1193", id))
            : Effect.succeed(returned(id)),
        ),
      );
    case "Balance":
      return Effect.map(ask(getBalance(state.account, block)), returned);
    case "BlockHash":
      return Effect.map(atNumber(state.block), (found) => found?.hash ?? noHash);
    case "Timestamp":
      return Effect.map(blockAt(block), (found) => returned(found.timestamp));
    case "GasLimit":
      return Effect.map(blockAt(block), (found) => returned(found.gasLimit));
    case "BaseFee":
      return Effect.flatMap(blockAt(block), baseFeeOf);
  }
};

/** The reads of a group, as the calls that carry them, on a chain that is ArbOS or is not. */
const inside = Effect.fnUntraced(function* (
  node: Node,
  reads: ReadonlyArray<Request>,
  block: BlockId.BlockId,
  arbos: boolean,
) {
  // the base fee of a node that cannot be paid inside a call is in the header of the block:
  // it is read first, and the group at the hash of that block, which no reorg can change
  const fee = reads.find(readsFee);
  const header =
    fee !== undefined && !(yield* knownOf(node).paid(fee))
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
  // An explicit hash already pins the call, including any requirement that it be canonical.
  const at =
    hash === null || (typeof block === "object" && "blockHash" in block)
      ? block
      : { blockHash: hash };
  const said = yield* node.carried(once, at);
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
 * Where the reads depend on the chain being ArbOS and the node was never asked, it is asked beside
 * the group, which leaves at once as for any other chain: on ArbOS, that one time, the group is
 * asked again.
 */
const beside: StateReads["beside"] = Effect.fnUntraced(function* (node, reads, block) {
  const known = knownOf(node);
  const arbos = reads.some(dependsOnArbos) ? known.isArbos() : false;
  if (arbos !== undefined) return yield* inside(node, reads, block, arbos);
  const [outcomes, found] = yield* Effect.all(
    [inside(node, reads, block, false), Effect.exit(known.arbos)],
    { concurrency: "unbounded" },
  );
  // a node that could not say: what depends on its answer fails with why
  if (Exit.isFailure(found)) {
    return outcomes.map((outcome, index) =>
      dependsOnArbos(reads[index]!) ? Exit.failCause(found.cause) : outcome,
    );
  }
  return found.value ? yield* inside(node, reads, block, true) : outcomes;
});

/**
 * It is asked of the contract a group asks, so that it is the same value: each call that carries it
 * is a request of its own, with the override, and the one of the base fee offers a fee.
 */
const overridden: StateReads["overridden"] = Effect.fnUntraced(function* (node, read) {
  const known = knownOf(node);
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

/** What every call of `state.ts` brings. */
export const reads: StateReads = { plain, beside, overridden };
