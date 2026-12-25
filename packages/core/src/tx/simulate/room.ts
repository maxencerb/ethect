/**
 * The gas limits of calls that `eth_simulateV1` ran, each as a transaction of its own.
 *
 * ```text
 * at first           from what each call used: `ofUsed`
 * since Glamsterdam  eth_simulateV1 again on the same block, with those limits. A call falls short
 *                    when it fails, uses more than with no limit, or says less in its logs: twice as
 *                    much, and again, until it has room. One that no longer fits in the block has all
 *                    that is left there, as at first
 *   no answer        the failure of the node: no limit is known to be enough
 *   all have room    their limits, and the price of the code that the account takes: `codeGas`
 * ```
 *
 * Since Glamsterdam (EIP-8037) a filled slot costs about 98,000 gas, and gives them all back when
 * the same transaction empties it, as an approval that is used whole does. What had to be there is
 * then many times what was used, and no field of the answer says it. Nor does the status: a call
 * that lets another one fail succeeds without it, and uses more, since what fails for want of gas
 * burns all it was given.
 */
import { Effect, Schedule } from "effect";
import { TransportError } from "../../errors/TransportError.ts";
import { ask } from "../../internal/ask.ts";
import { larger, smaller } from "../../internal/bigint.ts";
import type { Asked, Made } from "../../internal/oneBlock.ts";
import { simulateV1 } from "../../rpc/namespaces/eth/execution.ts";
import type * as Simulate from "../../rpc/shapes/execution/Simulate.ts";
import { codeGas } from "../../signer/local/authorizations.ts";
import { GasMargin, ofUsed, raised } from "../../signer/local/gasMargin.ts";
import type { Error, Transport } from "../../transport/service.ts";

/** The least a limit is raised to, the first time: two filled slots. Twice that the next time. */
const RAISED = 200_000n;

/** What each call did, and the limit it goes out with. */
export interface Room {
  readonly calls: ReadonlyArray<Simulate.Call>;
  /** What each limit has for the code that the sender takes in the transaction. */
  readonly code: ReadonlyArray<bigint>;
  readonly limits: ReadonlyArray<bigint>;
}

/** The words of the nodes for a block that they do not have. */
const NO_BLOCK = /\b(?:header|block)\b.*\bnot found\b|\bunknown block\b/i;

/**
 * Several servers may stand behind one address, and the next one may not have the block yet that
 * the last one answered on. It has it a moment later: asked again after 0.1, 0.2, 0.4 and 0.8
 * seconds, and no more.
 */
const untilThere = {
  schedule: Schedule.exponential("100 millis"),
  times: 4,
  while: (error: Error) => error._tag === "RpcError" && NO_BLOCK.test(error.message),
};

/**
 * The most gas of a block that a call took. The block counts it before the refund (EIP-7778), which
 * is a fifth of it at most.
 */
const taken = ({ gasUsed, maxUsedGas }: Simulate.Call): bigint => {
  const before = (gasUsed * 5n + 3n) / 4n;
  return maxUsedGas == null ? before : smaller(before, larger(gasUsed, maxUsedGas));
};

/** Whether a call did what it did at first: it went through, used no more, and says as much. */
const isSame = (call: Simulate.Call, first: Simulate.Call): boolean =>
  call.status === "success" &&
  call.gasUsed <= first.gasUsed &&
  (call.logs ?? []).length >= (first.logs ?? []).length;

/**
 * The limit of each call, in order, from what was asked and the block the node answered. Since
 * Glamsterdam, limits with which every call did what it did with no limit.
 *
 * One that uses less with less gas, and says as much, looks at the gas it has: it is not short.
 *
 * A node refuses them all when one is given more than those before it left of the block, and one
 * that falls short may burn all it was given. So those that do not fit wait for the next round, and
 * no limit is cut to make them fit.
 *
 * The first call that is short decides: those before it do what they did at first. Each round
 * raises its limit, until it has room or the limit does not fit. It then has all that is left of
 * the block, as at first, and is not looked at again: that is where the rounds end. If it fails with
 * that, it fails. If it does another thing, no limit is known to be enough, and it goes out with a
 * whole block.
 */
export const room: (asked: Asked, answered: Made) => Effect.Effect<Room, Error, Transport> =
  Effect.fnUntraced(function* ({ calls: requests, traceTransfers, ...pretended }, answered) {
    const { calls, gasLimit } = answered;
    const margin = yield* GasMargin;
    const first: Room = {
      calls,
      code: calls.map(() => 0n),
      limits: calls.map((call) => ofUsed(call, margin, answered)),
    };
    // the field a block has since Glamsterdam. And a call that failed with no limit is over
    if (answered.blockAccessListHash == null) return first;
    if (calls.some(({ status }) => status === "failure")) return first;

    let limits = calls.map((call) => ofUsed(call, 0, answered));
    /** The first calls, which have room: how many, and what they leave of the block, or a little less. */
    let ready = { count: 0, left: gasLimit, isExact: true };
    /** Those that had all that was left, and whether they did what they did at first. */
    const full = new Map<number, boolean>();
    // all that are short are raised to the same least: one that is short late takes no round more
    for (let least = RAISED; ; least *= 2n) {
      const given = limits.slice(0, ready.count);
      let { left } = ready;
      for (const limit of limits.slice(ready.count)) {
        if (limit > left) break;
        given.push(limit);
        left -= limit;
      }
      const isFull = given.length === ready.count && ready.isExact;
      if (isFull) given.push(left);
      const blocks = yield* ask(
        simulateV1(
          {
            // the same state: nothing but the gas is another
            blockStateCalls: [
              { ...pretended, calls: given.map((gas, index) => ({ ...requests[index]!, gas })) },
            ],
            ...(traceTransfers && { traceTransfers }),
          },
          answered.on,
        ),
      ).pipe(Effect.retry(untilThere));
      const { calls: tried = [], gasUsed = 0n } = blocks.at(-1) ?? {};
      if (tried.length !== given.length) {
        return yield* new TransportError({
          reason: { _tag: "MalformedResponse", body: null },
          message: `The node was given ${given.length} calls with a limit, and answers for ${tried.length} of them`,
        });
      }
      if (isFull) {
        const last = tried[ready.count]!;
        if (last.status === "failure") return { ...first, calls: tried };
        full.set(ready.count, isSame(last, calls[ready.count]!));
      }
      const isShort = tried.map((call, index) => !full.has(index) && !isSame(call, calls[index]!));
      limits = limits.map((limit, index) =>
        isShort[index] ? larger(limit * 2n, least) : (given[index] ?? limit),
      );
      const short = isShort.indexOf(true);
      if (short === -1) {
        // what a block says it used is what a node takes off, to the gas
        ready = { count: tried.length, left: gasLimit - gasUsed, isExact: true };
      } else if (short !== ready.count) {
        const before = calls.slice(0, short).reduce((total, call) => total + taken(call), 0n);
        ready = { count: short, left: gasLimit - before, isExact: short === 0 };
      }
      if (ready.count === calls.length) {
        const code = requests.map(({ authorizationList }) => codeGas(authorizationList));
        return {
          calls,
          code,
          limits: limits.map((limit, index) => {
            const enough = full.get(index) === false ? gasLimit : raised(limit, margin, answered);
            const found = larger(first.limits[index]!, enough);
            return smaller(found + raised(code[index]!, margin, answered), gasLimit);
          }),
        };
      }
    }
  });
