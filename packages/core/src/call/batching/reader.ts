/**
 * The reader that merges reads into multicalls.
 *
 * ```text
 * the key of a group    the transport of whoever reads, its `Timeout` and `Retries`, and the block
 * where Multicall3 is   what the chain of that transport says, when it was given for one
 * what joins a group    a request with `batch: true` and an address to call
 * everything else       goes straight to the node, one request each, as the reader that
 *                       does not batch sends it (`direct` in `call/direct.ts`)
 * the window            how long a group waits for more reads; with none, it takes the reads
 *                       issued together, till the code that issued them gives the thread back
 * ```
 */
import { Context, Duration, Effect, Option } from "effect";
import type * as Chain from "../../chain/Chain.ts";
import type * as Revert from "../../contract/Revert.ts";
import { chainOf, moving } from "../../internal/chain.ts";
import { perTransport } from "../../internal/perTransport.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { Transport, type Error } from "../../transport/service.ts";
import { direct } from "../direct.ts";
import { batching, type Reader, type Request as Read } from "../Reader.ts";
import type { Batching } from "./batching.ts";
import type { GroupFor, Keyed } from "./byChain.ts";
import { collector } from "./collect.ts";
import { type Group, groupOf } from "./group.ts";
import * as Memory from "./memory.ts";
import * as Multicall3 from "./multicall3.ts";
import type { Outcome } from "./outcome.ts";

/** What `Call.batching` is given, with every default filled in. */
const settingsOf = (options: Batching) => ({
  window: Option.getOrElse(Duration.fromInput(options.window ?? 0), () => Duration.zero),
  maxCalls: options.maxCalls ?? 1000,
  maxBytes: options.maxBytes ?? 256 * 1024,
  // Geth's --rpc.gascap
  maxGas: options.maxGas ?? 50_000_000n,
  multicall: options.multicall,
});

/**
 * Where Multicall3 is asked on a node, and from which block: what `Call.batching` was told,
 * then what the chain of the transport says of itself.
 *
 * ```text
 * "deployless"                           placed at every block
 * an address                             asked there, and placed where it does not answer
 * nothing, on a chain that names one     asked there from the block it was deployed in,
 *                                        placed before: no request is spent to find out
 * nothing, on a chain that names none    placed at every block
 * nothing, and no chain is known         asked at the usual address, and placed where it
 *                                        does not answer
 * ```
 */
const placeOf = (
  multicall: Batching["multicall"],
  chain: Chain.Chain | undefined,
): { readonly address: Address.Address; readonly since: bigint | false | undefined } => {
  if (multicall === "deployless") return { address: Multicall3.address, since: false };
  if (multicall !== undefined) return { address: multicall, since: undefined };
  if (chain === undefined) return { address: Multicall3.address, since: undefined };
  const named = chain.contracts?.multicall3;
  return named === undefined
    ? { address: Multicall3.address, since: false }
    : { address: named.address, since: named.blockCreated };
};

/** What one node is asked through: how a group is answered, and how a read waits for others. */
interface Node {
  readonly group: Group;
  readonly wait: (
    read: Read,
    context: Context.Context<Transport>,
  ) => Effect.Effect<Hex.Hex, Revert.Unknown | Error, Transport>;
}

const nodeOf = (
  { window, multicall, ...limits }: ReturnType<typeof settingsOf>,
  transport: Transport["Service"],
  keyed: Keyed | undefined,
): Node => {
  const { address, since } = placeOf(multicall, chainOf(transport));
  const groupFor: GroupFor = (memory, id) => groupOf(address, limits, memory, id);
  // a wallet given for no chain: what is learnt is kept by chain id where the reader says so,
  // else for no longer than a group
  const moves = moving(transport);
  const group = !moves
    ? groupFor(Memory.make(since))
    : (keyed ?? ((fresh) => (requests) => fresh(Memory.make(undefined))(requests)))(groupFor);
  return { group, wait: collector((reads) => answered(group, reads), window, moves) };
};

/** Whether a read may share an `eth_call` with others. A deployment has no address to aggregate. */
const joins = (read: Read) => read.batch && read.to !== undefined;

/**
 * What tells a block from another as a request names it: a tag, a number, a hash with what is
 * asked of it, or an object with a number, which not every node takes where it takes the number.
 */
const nameOf = (block: Read["block"]): string | bigint =>
  typeof block !== "object"
    ? block
    : "blockHash" in block
      ? `${block.blockHash}${block.requireCanonical === true}`
      : `{${block.blockNumber}}`;

/**
 * The reads that leave together, as their places among `reads`: those that
 * join a group, by block. Each of the others is alone.
 */
const together = (reads: ReadonlyArray<Read>): ReadonlyArray<ReadonlyArray<number>> => {
  const sets: Array<Array<number>> = [];
  const groups = new Map<string | bigint, Array<number>>();
  for (const [index, read] of reads.entries()) {
    const name = joins(read) ? nameOf(read.block) : undefined;
    const group = name === undefined ? undefined : groups.get(name);
    if (group !== undefined) {
      group.push(index);
      continue;
    }
    const alone = [index];
    sets.push(alone);
    if (name !== undefined) groups.set(name, alone);
  }
  return sets;
};

/** The outcome of each read, in order: those that join a group leave together, by block. */
const answered = (group: Group, reads: ReadonlyArray<Read>) => {
  if (reads.length === 1) return group(reads);
  const sets = together(reads);
  // the reads of one block that all join are one group
  if (sets.length === 1) return group(reads);
  return Effect.map(
    Effect.forEach(sets, (set) => group(set.map((index) => reads[index]!)), {
      concurrency: "unbounded",
    }),
    (answers) => {
      const outcomes: Array<Outcome> = [];
      for (const [at, set] of sets.entries()) {
        for (const [place, index] of set.entries()) outcomes[index] = answers[at]![place]!;
      }
      return outcomes;
    },
  );
};

/**
 * A reader that batches as `options` say. Each has its own memory of the nodes it asked.
 * `keyed`: how it keeps what it learns through a wallet given for no chain, by chain id for the
 * reader of `Eip1193.layer`. Without it, for no longer than a group.
 */
export const make = (options: Batching = {}, keyed?: Keyed): Omit<Reader, "read"> => {
  const settings = settingsOf(options);
  /** What the node of whoever reads is asked through. */
  const nodeFor = perTransport((transport) => nodeOf(settings, transport, keyed));

  const reader: Omit<Reader, "read"> & { [batching]: true } = {
    [batching]: true,
    // one step to the node of whoever reads, in the context it reads in
    call: (read) =>
      Effect.withFiber((fiber) => {
        const context = fiber.context as Context.Context<Transport>;
        const { group, wait } = nodeFor(Context.getUnsafe(context, Transport));
        return joins(read)
          ? wait(read, context)
          : // what cannot join is a group of one: it leaves at once
            Effect.flatMap(group([read]), ([outcome]) => outcome ?? direct.call(read));
      }),
  };
  return reader;
};

/**
 * The reader that batches, untuned: reads merged into multicalls, as `Call.batching()` does. The
 * one `Transport.layer`, `Transport.chains` and `Eip1193.layer` give.
 */
export const reader: Omit<Reader, "read"> = make();
