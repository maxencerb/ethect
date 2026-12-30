/**
 * `Tx.simulateBlocks`: calls in several blocks to come, each block after the one before it.
 *
 * ```text
 * eth_simulateV1          one request, for all the blocks. An executor has no other time to run in
 *   not served            TxUnsupported Simulation
 *   one has no gas left   asked again with fewer calls, up to the first that failed      oneBlock.ts
 * a call that failed      the failure of the whole. `call` is its place among the calls of all blocks
 * a call of ERC-20 that returned nothing
 *                         eth_getCode(to, block), as for `Tx.simulate`
 * ```
 */
import { Effect, Record } from "effect";
import type { Call } from "../../call/Call.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { ask } from "../../internal/ask.ts";
import * as OneBlock from "../../internal/oneBlock.ts";
import type * as Address from "../../primitives/Address.ts";
import { simulateV1 } from "../../rpc/namespaces/eth/execution.ts";
import type * as Simulate from "../../rpc/shapes/execution/Simulate.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import type { SignerError } from "../../signer/errors.ts";
import type { Sender } from "../../signer/service.ts";
import type * as Transport from "../../transport/service.ts";
import { read } from "../declared.ts";
import type { TxUnsupported } from "../errors.ts";
import type {
  Fails,
  Given,
  Reverted,
  Reverts,
  SimulateBlocksOptions,
  SimulatedBlock,
  Simulation,
} from "../Tx.ts";
import { why } from "../why.ts";
import { transaction } from "./outcome.ts";
import { settled, simulatedOf, unsupported, withoutCode } from "./simulate.ts";
import { outcome, served, unanswered } from "./simulateV1.ts";

type Asked = Simulate.Payload["blockStateCalls"][number];
type Made = Simulate.Simulate[number];

/** The blocks with their first calls, that many of them, and none after the last of these. */
const upTo = (blocks: ReadonlyArray<Asked>, count: number): ReadonlyArray<Asked> => {
  const first: Array<Asked> = [];
  let left = count;
  for (const { calls = [], ...pretended } of blocks) {
    if (left === 0) break;
    first.push({ ...pretended, calls: calls.slice(0, left) });
    left -= Math.min(left, calls.length);
  }
  return first;
};

/**
 * The block that was made for each one asked. A node fills the numbers up to one that is pretended
 * with empty blocks, which nobody asked for.
 */
const madeFor = (asked: ReadonlyArray<Asked>, made: ReadonlyArray<Made>): ReadonlyArray<Made> => {
  let next = 0;
  return asked.flatMap(({ blockOverrides }) => {
    const number = blockOverrides?.number;
    while (number !== undefined && next < made.length && made[next]!.number !== number) next++;
    return made[next++] ?? [];
  });
};

/** What each call did, in order, up to the first that failed at least. */
const callsOf = (blocks: ReadonlyArray<Made>) => blocks.flatMap(({ calls }) => calls);

/** The blocks up to the first call that failed. */
const untilFailure = (blocks: ReadonlyArray<Made>) => {
  const at = blocks.findIndex(({ calls }) => calls.some(({ status }) => status === "failure"));
  const block = blocks[at];
  if (block === undefined) return undefined;
  const failed = block.calls.findIndex(({ status }) => status === "failure");
  if (OneBlock.isStarved(block.calls[failed]!, block)) return "starved";
  return [...blocks.slice(0, at), { ...block, calls: block.calls.slice(0, failed + 1) }];
};

/**
 * Runs calls in several blocks to come, each block after the one before it, and each call seeing all
 * the calls before it. Sends nothing. It says what can be taken out a month after a deposit:
 *
 * ```ts
 * const month = [
 *   { calls: [vault.deposit(assets, me)] },
 *   { blockOverride: { time: now + 2_592_000n }, calls: [vault.maxWithdraw(me)] },
 * ] as const;
 * const [today, later] = yield* Tx.simulateBlocks(month, { from: me });
 * ```
 *
 * The sender, the block and the options are those of `Tx.simulate`. What is piped around with
 * `Call.stateOverride` and `Call.blockOverride` is for the first block, where that one does not say it.
 * State that a block pretends stays for the blocks after it, and a time does not.
 *
 * A call that reverts fails the whole, as for `Tx.simulate`. Its `call` is the place among the calls of
 * all the blocks. It gives no gas limits: those of a block to come are of no transaction.
 *
 * ```text
 * service   Transport, and Sender when no `from` is given
 * RPC       eth_simulateV1, once for all the blocks. A node without it fails with TxUnsupported.
 *           Then eth_getCode of an ERC-20 whose transfer, approve or transferFrom returned nothing
 * ```
 */
export const simulateBlocks: <
  const B extends ReadonlyArray<SimulatedBlock>,
  const O extends SimulateBlocksOptions = {},
>(
  // what is no field of a block is refused, as `blockOverrides` is
  blocks: B & {
    readonly [I in keyof B]: { readonly [K in Exclude<keyof B[I], keyof SimulatedBlock>]: never };
  },
  options?: Given<SimulateBlocksOptions, O>,
) => Effect.Effect<
  { readonly [I in keyof B]: Pick<Simulation<B[I]["calls"]>, "results"> },
  | Reverted<Reverts<B[number]["calls"][number]>>
  | Fails<B[number]["calls"][number]>
  | TxUnsupported
  | AbiError
  | Transport.Error
  | (O extends { readonly from: Address.Address } ? never : SignerError),
  Transport.Transport | (O extends { readonly from: Address.Address } ? never : Sender)
> = Effect.fnUntraced(function* (
  blocks: ReadonlyArray<SimulatedBlock>,
  options?: SimulateBlocksOptions,
): Effect.fn.Return<any, unknown, any> {
  const lists = blocks.map(({ calls }) => calls as ReadonlyArray<Call<unknown, any>>);
  const calls = lists.flat();
  if (calls.length === 0) return blocks.map(() => ({ results: [] }));
  const { stateOverride, blockOverride } = blocks[0]!;
  const simulated = yield* simulatedOf(calls, {
    ...options,
    ...(stateOverride && { stateOverride }),
    ...(blockOverride && { blockOverride }),
  });
  const { from, block, authorizationList } = simulated;
  let at = 0;
  const asked = blocks.map((one, index): Asked => {
    // what is piped around is in `simulated`, for the first
    const pretended = index === 0 ? simulated : one;
    const start = at;
    at += one.calls.length;
    return {
      ...(pretended.blockOverride && { blockOverrides: pretended.blockOverride }),
      ...(pretended.stateOverride && { stateOverrides: pretended.stateOverride }),
      calls: simulated.calls
        .slice(start, at)
        .map((call, place) =>
          transaction(from, call, start + place === 0 ? authorizationList : undefined),
        ),
    };
  });
  const first = (count: number) => {
    const some = count === calls.length ? asked : upTo(asked, count);
    return Effect.map(ask(simulateV1({ blockStateCalls: some }, block)), (made) =>
      madeFor(some, made),
    );
  };
  const made = yield* served(OneBlock.upToFailure(calls.length, first, untilFailure)).pipe(
    Effect.filterOrFail((made) => {
      const ran = callsOf(made);
      return ran.length === calls.length || ran.at(-1)?.status === "failure";
    }, unanswered),
    Effect.catchTag("NotServed", (reason) => Effect.fail(unsupported(reason))),
  );
  const results: Array<{ readonly results: ReadonlyArray<unknown> }> = [];
  // a block sees the code that those before it pretend
  let placed: StateOverride.StateOverride = {};
  let start = 0;
  for (const [index, list] of lists.entries()) {
    const own = (made[index]?.calls ?? []).map(outcome);
    const pretended = index === 0 ? simulated.stateOverride : blocks[index]!.stateOverride;
    placed = {
      ...placed,
      ...Record.filter(pretended ?? {}, ({ code }) => code !== undefined),
    };
    const on = { ...simulated, stateOverride: placed };
    const missing = yield* withoutCode(list, own, on, undefined, undefined);
    const before = start;
    results.push({
      results: yield* Effect.forEach(own, (outcome, place) =>
        settled(calls, before + place, outcome, missing, (errors, known) =>
          index > 0
            ? // it is not run again to look behind it: no `eth_call` has the blocks before
              Effect.succeed(read(errors, known))
            : why(errors, known, {
                ...simulated,
                call: simulated.calls[before + place]!,
                before: simulated.calls.slice(0, before + place),
              }),
        ),
      ),
    });
    start += list.length;
  }
  return results;
}) as never;
