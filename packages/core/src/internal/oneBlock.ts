/**
 * Several calls run by the node in one made-up block, each seeing the ones before it:
 * `eth_simulateV1`.
 *
 * A call has the gas that is left in the block. One that burns it, as an invalid opcode does, leaves
 * none to the next, and the node then refuses all of them, for a call that did nothing wrong. So the
 * first one that failed is looked for: the one that burnt it, or one that reverted before it.
 *
 * ```text
 * all the calls                      an outcome for each
 *   refused: one has no gas left     half of them, then more or fewer: a binary search
 *     one of them failed             the outcomes up to that one
 *     none failed, or it failed for  the refusal of the node: together they need more gas than
 *     want of gas                    a block has
 * ```
 */
import { Effect, Result } from "effect";
import { simulateV1 } from "../rpc/namespaces/eth/execution.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Simulate from "../rpc/shapes/execution/Simulate.ts";
import type * as TransactionRequest from "../rpc/shapes/execution/TransactionRequest.ts";
import type { Error, Transport } from "../transport/service.ts";
import { ask } from "./ask.ts";
import { isOutOfGas } from "./halts.ts";

/** The calls of a block, and what is pretended of it. */
export type Asked = Omit<Simulate.Payload["blockStateCalls"][number], "calls"> &
  Pick<Simulate.Payload, "traceTransfers"> & {
    readonly calls: ReadonlyArray<TransactionRequest.TransactionRequest>;
  };

/** The block the calls made, and how to name the one of the chain that they ran on. */
export type Made = Simulate.Simulate[number] & { readonly on: BlockId.BlockId };

/**
 * The most gas that one transaction can have on Ethereum (EIP-7825). Where a chain allows more, a
 * call that had this much and needed more is said to have failed: a node gives the calls of a
 * request less than a block of Ethereum has, and one that never ends would not be named otherwise.
 */
const MOST = 2n ** 24n;

/**
 * Whether a call failed for want of the gas that those before it used. Sent as a transaction it has
 * its own, up to that of a block of the chain.
 */
export const isStarved = (
  { error, gasUsed }: Simulate.Call,
  { gasLimit }: Pick<Simulate.Simulate[number], "gasLimit">,
): boolean =>
  error !== undefined && isOutOfGas(error) && gasUsed < (gasLimit < MOST ? gasLimit : MOST);

/** Whether the node refused the calls because one of them has no gas to start with. */
const isWithoutGas = (error: Error): boolean =>
  error._tag === "RpcError" &&
  (error.reason._tag === "IntrinsicGasTooLow" || error.reason._tag === "BlockGasLimitExceeded");

/**
 * Runs `count` calls, `first(count)` those that come first. When the node refuses them for one that
 * has no gas left, the first one that failed is looked for: `until` cuts what was made after it. It is
 * nothing when none failed, and "starved" when that one failed for want of gas.
 */
export const upToFailure = <Ran>(
  count: number,
  first: (count: number) => Effect.Effect<Ran, Error, Transport>,
  until: (made: Ran) => Ran | "starved" | undefined,
): Effect.Effect<Ran, Error, Transport> => {
  const search = Effect.fnUntraced(function* (refusal: Error) {
    // that many calls run together, and that many are refused
    let [ran, refused] = [0, count];
    while (refused - ran > 1) {
      const some = (ran + refused) >> 1;
      const answer = yield* Effect.result(first(some));
      if (Result.isFailure(answer)) {
        if (!isWithoutGas(answer.failure)) break;
        refused = some;
        continue;
      }
      const made = until(answer.success);
      if (made === "starved") break;
      if (made !== undefined) return made;
      ran = some;
    }
    return yield* Effect.fail(refusal);
  });
  return Effect.catchIf(first(count), isWithoutGas, search);
};

/**
 * The block that the calls make: an outcome for each, or up to the first one that failed. The block
 * before it is always named: some nodes refuse a request that leaves it out.
 */
export const run = (
  { calls, traceTransfers, ...pretended }: Asked,
  block: BlockId.BlockId = "latest",
): Effect.Effect<Made | undefined, Error, Transport> => {
  const first = (count: number) =>
    Effect.map(
      ask(
        simulateV1(
          {
            blockStateCalls: [{ ...pretended, calls: calls.slice(0, count) }],
            ...(traceTransfers && { traceTransfers }),
          },
          block,
        ),
      ),
      // the last: a node fills the blocks up to a `number` that is pretended with empty ones
      (blocks): Made | undefined => {
        const made = blocks.at(-1);
        if (made === undefined) return undefined;
        // no node finds the pending block by a hash
        return { ...made, on: block === "pending" ? block : { blockHash: blocks[0]!.parentHash } };
      },
    );
  return upToFailure(calls.length, first, (made) => {
    const failed = made?.calls.findIndex(({ status }) => status === "failure") ?? -1;
    if (made === undefined || failed === -1) return undefined;
    if (isStarved(made.calls[failed]!, made)) return "starved";
    return { ...made, calls: made.calls.slice(0, failed + 1) };
  });
};
