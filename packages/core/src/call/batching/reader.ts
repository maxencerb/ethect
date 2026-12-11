/**
 * The reader that merges reads into multicalls.
 *
 * ```text
 * the key of a group    the transport of whoever reads, and the block
 * where Multicall3 is   what the chain of that transport says, when it was given for one
 * what joins a group    a request with `batch: true` and an address to call
 * everything else       goes straight to Call.direct
 * the window            how long a group waits for more reads
 * ```
 */
import { Context, Duration, Effect, Equal, Option, Request, RequestResolver, Tracer } from "effect";
import type * as Chain from "../../chain/Chain.ts";
import type * as Revert from "../../contract/Revert.ts";
import { chainOf } from "../../internal/chain.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import { Transport, type Error } from "../../transport/service.ts";
import { direct } from "../direct.ts";
import type { Reader, Request as Read } from "../Reader.ts";
import type { Batching } from "./batching.ts";
import { type Group, groupOf } from "./group.ts";
import { knownOf } from "./known.ts";
import * as Memory from "./memory.ts";
import * as Multicall3 from "./multicall3.ts";
import { type Outcome, settled } from "./outcome.ts";
import { pieceOf } from "./piece.ts";

/** What `Call.batching` is given, with every default filled in. */
const settingsOf = (options: Batching) => ({
  window: Option.getOrElse(Duration.fromInput(options.window ?? 0), () => Duration.zero),
  maxCalls: options.maxCalls ?? 1000,
  maxBytes: options.maxBytes ?? 256 * 1024,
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
  chain: Chain.Any | undefined,
): { readonly address: Address.Address; readonly since: bigint | false | undefined } => {
  if (multicall === "deployless") return { address: Multicall3.address, since: false };
  if (multicall !== undefined) return { address: multicall, since: undefined };
  if (chain === undefined) return { address: Multicall3.address, since: undefined };
  const named = chain.contracts?.multicall3;
  return named === undefined
    ? { address: Multicall3.address, since: false }
    : { address: named.address, since: named.blockCreated };
};

/** A read waiting for its group: answered with the bytes its call returned. */
interface Waiting extends Request.Request<Hex.Hex, Revert.Unknown | Error, Transport> {
  readonly read: Read;
}
const Waiting = Request.of<Waiting>();

/** What one node is asked through: how a group is answered, and where reads wait for theirs. */
interface Node {
  readonly group: Group;
  readonly resolver: RequestResolver.RequestResolver<Waiting>;
}

const nodeOf = (
  { window, multicall, ...limits }: ReturnType<typeof settingsOf>,
  chain: Chain.Any | undefined,
): Node => {
  const { address, since } = placeOf(multicall, chain);
  const memory = Memory.make(since);
  const group = groupOf(address, limits, pieceOf(address, memory), knownOf(address, memory));
  const resolver = RequestResolver.makeGrouped<Waiting, BlockId.BlockId>({
    key: ({ request }) => request.read.block,
    resolver: (entries) =>
      group(entries.map(({ request }) => request.read)).pipe(
        Effect.map((outcomes) =>
          entries.forEach((entry, index) => entry.completeUnsafe(outcomes[index]!)),
        ),
        // the group is asked of the node of whoever read first: all of them read the same one
        Effect.provideService(Transport, Context.get(entries[0].context, Transport)),
        // it is no reader's own: its requests are spans with no parent, not those of the first
        Effect.updateContext<never, never>(Context.omit(Tracer.ParentSpan)),
      ),
  });
  // Without a window, a group leaves as soon as the reads issued together are in: the resolver
  // waits one turn of the scheduler (`Effect.yieldNow`), and every fiber that reads in that turn
  // joins the group. No clock is read, so a read leaves under a test clock too.
  return {
    group,
    resolver: Duration.isZero(window) ? resolver : RequestResolver.setDelay(resolver, window),
  };
};

/** Whether a read may share an `eth_call` with others. A deployment has no address to aggregate. */
const joins = (read: Read) => read.batch && read.to !== undefined;

/**
 * The reads that leave together, as their places among `reads`: those that
 * join a group, by block. Each of the others is alone.
 */
const together = (reads: ReadonlyArray<Read>): ReadonlyArray<ReadonlyArray<number>> => {
  const sets: Array<Array<number>> = [];
  const groups: Array<Array<number>> = [];
  for (const [index, read] of reads.entries()) {
    const group = joins(read)
      ? groups.find(([first]) => Equal.equals(reads[first!]!.block, read.block))
      : undefined;
    if (group !== undefined) {
      group.push(index);
      continue;
    }
    const alone = [index];
    sets.push(alone);
    if (joins(read)) groups.push(alone);
  }
  return sets;
};

/** A reader that batches as `options` say. Each has its own memory of the nodes it asked. */
export const make = (options: Batching = {}): Reader => {
  const settings = settingsOf(options);
  const nodes = new WeakMap<Transport["Service"], Node>();

  /** What the node of whoever reads is asked through: made once per transport. */
  const node = Transport.useSync((transport) => {
    const known = nodes.get(transport);
    if (known !== undefined) return known;
    const made = nodeOf(settings, chainOf(transport));
    nodes.set(transport, made);
    return made;
  });

  return {
    call: (read) =>
      joins(read)
        ? Effect.request(
            Waiting({ read }),
            Effect.map(node, ({ resolver }) => resolver),
          )
        : // what cannot join is a group of one: it leaves at once
          Effect.flatMap(node, ({ group }) =>
            Effect.flatMap(group([read]), ([outcome]) => outcome ?? direct.call(read)),
          ),
    // complete when called: nothing more can join, so nothing is waited for
    callMany: (reads) =>
      Effect.gen(function* () {
        const { group } = yield* node;
        const sets = together(reads);
        const answered = yield* Effect.forEach(
          sets,
          (set) => group(set.map((index) => reads[index]!)),
          { concurrency: "unbounded" },
        );
        const outcomes: Array<Outcome> = [];
        for (const [at, set] of sets.entries()) {
          for (const [place, index] of set.entries()) outcomes[index] = answered[at]![place]!;
        }
        return yield* Effect.forEach(outcomes, settled);
      }),
  };
};

/** The reader a program gets when it provides none: reads merged into multicalls, as `Call.batching({})` does. */
export const reader: Reader = make();
