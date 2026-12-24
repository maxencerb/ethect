/**
 * The gas limits of calls that `eth_simulateV1` ran, each as a transaction of its own.
 *
 * ```text
 * at first           what the call used, and half as much again
 * since Glamsterdam  eth_simulateV1 again, with those limits: the first call that they make fail
 *                    has twice as much, and they are tried again
 * ```
 *
 * What a call used is less than what had to be there. A refund lowers it by a fifth at most, and
 * a call passes on 63/64 of what it has: half as much again is enough for both.
 *
 * Since Glamsterdam (EIP-8037) a slot that is filled costs about 98,000 gas, and one that is
 * emptied in the same transaction gives them all back. An approval that is used whole does that.
 * What had to be there is then many times what was used, and no field of the answer says it.
 */
import { Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { simulateV1 } from "../../rpc/namespaces/eth/execution.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as Simulate from "../../rpc/shapes/execution/Simulate.ts";
import type { Transport } from "../../transport/service.ts";

/** The least a limit is raised to: two filled slots. */
const RAISED = 200_000n;

/** How many times the limits are tried. The last one is past what a block holds. */
const TRIES = 12;

/** A block to simulate, with calls in it. */
type Block = Simulate.Payload["blockStateCalls"][number];
type Simulated = Block & Required<Pick<Block, "calls">>;

const larger = (a: bigint, b: bigint) => (a > b ? a : b);

/**
 * The limit of each call, in order, from the block that was simulated and what the node answered.
 * A node that refuses to try them again leaves them as they are.
 */
export const limits: (
  simulated: Simulated,
  answered: Simulate.Simulate[number],
  block?: BlockId.BlockId,
) => Effect.Effect<ReadonlyArray<bigint>, never, Transport> = Effect.fnUntraced(
  function* (simulated, answered, block) {
    const limits = answered.calls.map(({ gasUsed }) => (gasUsed * 3n) / 2n);
    // the field a block has since Glamsterdam: before it, there is nothing to try
    if (answered.blockAccessListHash == null) return limits;
    // nor when a call failed with no limit: the simulation ends with that failure
    if (answered.calls.some(({ status }) => status === "failure")) return limits;
    for (let left = TRIES; left > 0; left -= 1) {
      const calls = simulated.calls.map((call, index) => ({ ...call, gas: limits[index]! }));
      const [tried] = yield* ask(
        simulateV1({ blockStateCalls: [{ ...simulated, calls }] }, block),
      ).pipe(Effect.orElseSucceed(() => []));
      const short = tried?.calls.findIndex(({ status }) => status === "failure") ?? -1;
      if (short === -1) return limits;
      limits[short] = larger(limits[short]! * 2n, RAISED);
    }
    return limits;
  },
);
