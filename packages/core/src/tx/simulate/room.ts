/**
 * The gas limits of calls that `eth_simulateV1` ran, each as a transaction of its own.
 *
 * ```text
 * at first           from what each call used: `ofUsed`
 * since Glamsterdam  eth_simulateV1 again on the same block, with those limits. A call that does
 *                    not use what it used with no limit falls short: twice as much, and again,
 *                    up to what the block has left for it
 * ```
 *
 * Since Glamsterdam (EIP-8037) a filled slot costs about 98,000 gas, and gives them all back when
 * the same transaction empties it, as an approval that is used whole does. What had to be there is
 * then many times what was used, and no field of the answer says it. Nor does the status: a call
 * that lets another one fail succeeds without it.
 */
import { Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { larger, smaller } from "../../internal/bigint.ts";
import { simulateV1 } from "../../rpc/namespaces/eth/execution.ts";
import type { Made } from "../../internal/oneBlock.ts";
import type * as Simulate from "../../rpc/shapes/execution/Simulate.ts";
import { GasMargin, ofUsed, raised, TRANSACTION } from "../../signer/local/gasMargin.ts";
import type { Transport } from "../../transport/service.ts";

/** The least a limit is raised to: two filled slots. */
const RAISED = 200_000n;

/** The calls that were simulated, with the state they ran on. */
type Asked = Simulate.Payload["blockStateCalls"][number] & {
  readonly calls: NonNullable<Simulate.Payload["blockStateCalls"][number]["calls"]>;
};

/** What each call did, and the limit it goes out with. */
export interface Room {
  readonly calls: ReadonlyArray<Simulate.Call>;
  readonly limits: ReadonlyArray<bigint>;
}

/**
 * The limit of each call, in order, from what was asked and the block the node answered. The first
 * limits stay when the node refuses to try them.
 *
 * With all the gas there is, a call does what it did at first, and that says nothing. One that went
 * through with less, and used less, looks at the gas it has: the first limits every call went
 * through with are enough. One that hid a lack of gas used more. One that fails all the same fails.
 */
export const room: (asked: Asked, answered: Made) => Effect.Effect<Room, never, Transport> =
  Effect.fnUntraced(function* (asked, answered) {
    const { calls, gasLimit } = answered;
    const margin = yield* GasMargin;
    const first = { calls, limits: calls.map((call) => ofUsed(call, margin, answered)) };
    // the field a block has since Glamsterdam. And a call that failed with no limit is over
    if (answered.blockAccessListHash == null) return first;
    if (calls.some(({ status }) => status === "failure")) return first;

    let before = 0n;
    const most = calls.map(({ gasUsed }) => {
      const left = gasLimit - before;
      before += gasUsed;
      return left;
    });
    const start = calls.map((call, index) => smaller(ofUsed(call, 0, answered), most[index]!));
    const found = (limits: ReadonlyArray<bigint>): Room => ({
      calls,
      limits: limits.map((limit, index) =>
        limit === start[index] ? first.limits[index]! : raised(limit, margin, answered),
      ),
    });

    let limits: ReadonlyArray<bigint> = start;
    let passed: Room | undefined;
    while (true) {
      const given = asked.calls.map((call, index) => ({ ...call, gas: limits[index]! }));
      const blocks = yield* ask(
        // the same state: nothing but the gas is another
        simulateV1({ blockStateCalls: [{ ...asked, calls: given }] }, { blockHash: answered.on }),
      ).pipe(Effect.orElseSucceed(() => []));
      const tried = blocks.at(-1);
      if (tried?.calls.length !== calls.length) return first;
      const short = tried.calls.map(
        ({ status, gasUsed }, index) => status === "failure" || gasUsed !== calls[index]!.gasUsed,
      );
      // what a call runs with is 2^24 at most: with that much, it sees what it saw at first
      const whole = limits.map((limit, index) => limit >= smaller(most[index]!, TRANSACTION));
      if (!short.includes(true)) {
        return whole.includes(true) && passed !== undefined ? passed : found(limits);
      }
      if (
        tried.calls.every(
          ({ status, gasUsed }, index) => status === "success" && gasUsed <= calls[index]!.gasUsed,
        )
      ) {
        passed ??= found(limits);
      }
      if (short.every((is, index) => !is || limits[index] === most[index])) {
        const failed = tried.calls.some(({ status }) => status === "failure");
        return failed ? { ...first, calls: tried.calls } : (passed ?? first);
      }
      limits = limits.map((limit, index) =>
        short[index] ? smaller(larger(limit * 2n, RAISED), most[index]!) : limit,
      );
    }
  });
