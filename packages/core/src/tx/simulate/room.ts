/**
 * The gas limits of calls that `eth_simulateV1` ran, each as a transaction of its own.
 *
 * ```text
 * at first           from what each call used: `ofUsed`
 * since Glamsterdam  eth_simulateV1 again on the same block, with those limits. A call falls short
 *                    when it fails, uses more than with no limit, or says less in its logs: twice as
 *                    much, and again, up to what the block has left for it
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

/**
 * The limit of each call, in order, from what was asked and the block the node answered. Since
 * Glamsterdam, limits with which every call did what it did with no limit.
 *
 * One that uses less with less gas, and says as much, looks at the gas it has: it is not short. One
 * that fails with all there is fails. One that never does the same goes out with all there is.
 *
 * A node refuses them all when one is given more than those before it left of the block. One that
 * falls short may burn all it was given, and one that has room takes what it took with no limit.
 *
 * All that are short in a round are raised to the same least, so a call that is short late takes no
 * round more: 13 requests in all where a block has 200,000,000 gas, the first one with them.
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

    /** These limits, and for none more than the calls before it leave of the block. */
    const fitting = (wanted: ReadonlyArray<bigint>, short: ReadonlyArray<boolean>) => {
      let before = 0n;
      return wanted.map((limit, index) => {
        const call = calls[index]!;
        const given = smaller(limit, larger(gasLimit - before, call.gasUsed));
        before += short[index] ? given : smaller(given, taken(call));
        return given;
      });
    };
    // nothing is known to have room yet
    const start = fitting(
      calls.map((call) => ofUsed(call, 0, answered)),
      calls.map(() => true),
    );

    let limits = start;
    for (let least = RAISED; ; least *= 2n) {
      const given = requests.map((call, index) => ({ ...call, gas: limits[index]! }));
      const blocks = yield* ask(
        simulateV1(
          {
            // the same state: nothing but the gas is another
            blockStateCalls: [{ ...pretended, calls: given }],
            ...(traceTransfers && { traceTransfers }),
          },
          answered.on,
        ),
      ).pipe(Effect.retry(untilThere));
      const tried = blocks.at(-1)?.calls ?? [];
      if (tried.length !== calls.length) {
        return yield* new TransportError({
          reason: { _tag: "MalformedResponse", body: null },
          message: `The node ran ${calls.length} calls with no limit, and answers for ${tried.length} of them with one`,
        });
      }
      const short = tried.map(({ status, gasUsed, logs }, index) => {
        const { gasUsed: used, logs: said } = calls[index]!;
        return status === "failure" || gasUsed > used || (logs ?? []).length < (said ?? []).length;
      });
      const next = fitting(
        limits.map((limit, index) => (short[index] ? larger(limit * 2n, least) : limit)),
        short,
      );
      // the last round raised them to all there is
      const isLast = least >= 2n * gasLimit;
      if (isLast || next.every((limit, index) => limit === limits[index])) {
        if (tried.some(({ status }) => status === "failure")) return { ...first, calls: tried };
        const code = requests.map(({ authorizationList }) => codeGas(authorizationList));
        return {
          calls,
          code,
          limits: limits.map((limit, index) => {
            const found =
              limit === start[index] ? first.limits[index]! : raised(limit, margin, answered);
            return smaller(found + raised(code[index]!, margin, answered), gasLimit);
          }),
        };
      }
      limits = next;
    }
  });
