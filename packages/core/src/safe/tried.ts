/**
 * A transaction of a Safe is tried before it is sent, when it has a gas limit or a refund.
 *
 * For those that this library makes, the contract reverts when a call fails. With a `safeTxGas` or a
 * `gasPrice`, which others may have set, it answers `false`: the transaction around the calls
 * succeeds, the nonce and the signatures are used, and nothing was done. `eth_estimateGas` looks for
 * the least gas with which nothing reverts, so what it gives may be too little for the calls.
 *
 * ```text
 * eth_estimateGas          E, enough for the transaction around the calls
 * eth_call, with E gas     true: it is sent, with the limit that its sender puts, E or more
 *   false                  eth_call with no limit
 *     false                the calls fail, whatever the gas                            → TxReverted
 *     true                 eth_call with half as much again, until it says true: that is the limit,
 *                          with Tx.GasMargin on it. At most what one transaction may ask for
 *                                                                          → TxUnsupported, Gas
 * the gas was set          that very limit is tried, and not raised        → TxUnsupported, Gas
 * ```
 *
 * All of it is said of the state of now. A Safe of several owners that sends it only proposes it, and
 * runs it another day: it is not refused there.
 */
import { Effect } from "effect";
import type * as Call from "../call/Call.ts";
import * as Err from "../contract/Err.ts";
import { isDelegated } from "../delegation/code.ts";
import type { RpcError } from "../errors/RpcError.ts";
import { ask } from "../internal/ask.ts";
import { type Failure, failureOf } from "../internal/halts.ts";
import type * as Address from "../primitives/Address.ts";
import { getBlockByNumber } from "../rpc/namespaces/eth/blocks.ts";
import { call as run } from "../rpc/namespaces/eth/execution.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import { request, single } from "../signer/local/gas.ts";
import { added, highest } from "../signer/local/gasMargin.ts";
import type * as Transport from "../transport/service.ts";
import { TxReverted, TxUnsupported } from "../tx/errors.ts";
import { Delegating } from "../tx/options.ts";
import type * as Tx from "../tx/Tx.ts";
import { type Reads, standing } from "./account.ts";
import type { Reverted } from "../tx/Tx.ts";

const tooLittle = (why: string) => new TxUnsupported({ reason: { _tag: "Gas" }, message: why });

const failed = ({ data = "0x", cause }: Failure) =>
  new TxReverted<never>({ reason: Err.decode([], data), receipts: [], ...(cause && { cause }) });

/** Whether an account sends what is submitted to it. A Safe of several owners asks the others. */
const sends = (from: Address.Address): Effect.Effect<boolean, Transport.Error, Reads> =>
  standing(from).pipe(
    Effect.map(({ threshold }) => threshold === 1),
    // it is no Safe
    Effect.catchTag("SafeError", () => Effect.succeed(true)),
  );

/** The least gas found with which the calls run, or nothing when what is estimated is enough. */
const needed = Effect.fnUntraced(function* (
  from: Address.Address,
  call: Call.Encoded,
  fields: Tx.Fields,
) {
  const asked = request(from, call, fields);
  const does = (gas?: bigint) =>
    ask(run({ ...asked, ...(gas !== undefined && { gas }) }, "latest")).pipe(
      Effect.map((answer) => !/^0x0*$/.test(answer)),
      Effect.catchTag("RpcError", (error) =>
        failureOf(error) === undefined ? Effect.fail(error) : Effect.succeed(false),
      ),
    );
  const least = yield* single(from, call, fields).pipe(
    Effect.catchTag("RpcError", (error): Effect.Effect<never, RpcError | Reverted<never>> => {
      const failure = failureOf(error);
      return Effect.fail(failure === undefined ? error : failed(failure));
    }),
  );
  if (yield* does(least)) return undefined;
  if (!(yield* does())) return yield* failed({ data: undefined });
  if (fields.gas !== undefined) {
    return yield* tooLittle(
      `With a gas limit of ${least}, the calls of this transaction run out of gas, and the Safe uses its nonce for nothing. Set a higher one, or none`,
    );
  }
  const code = yield* ask(getCode(from, "latest"));
  if ((code !== "0x" && !isDelegated(code)) || (yield* Delegating) !== undefined) {
    return yield* tooLittle(
      `The calls of this transaction need more gas than a node estimates, and ${from} is a contract, or becomes one: its gas is not set here. Execute it from the account of a key`,
    );
  }
  const block = (yield* ask(getBlockByNumber("latest", false))) ?? undefined;
  const most = highest(block, least) ?? least;
  let gas = least;
  while (gas < most) {
    gas = (gas * 3n) / 2n;
    if (gas > most) gas = most;
    if (yield* does(gas)) return yield* added(gas, Effect.succeed(block));
  }
  return yield* tooLittle(
    `The calls of this transaction run out of gas with ${most}, the most that one transaction may ask for`,
  );
});

/**
 * Tries a transaction, and gives the gas limit to send it with when the one its sender would put is
 * too low. Fails when its calls would fail now.
 */
export const tried = (
  from: Address.Address,
  call: Call.Encoded,
  fields: Tx.Fields,
): Effect.Effect<bigint | undefined, Reverted<never> | TxUnsupported | Transport.Error, Reads> =>
  Effect.catchTag(needed(from, call, fields), ["TxReverted", "TxUnsupported"], (refused) =>
    Effect.flatMap(sends(from), (now) => (now ? Effect.fail(refused) : Effect.succeed(undefined))),
  );
