/**
 * One `eth_call` of `aggregate3`: the calls of a piece, asked of Multicall3 as
 * one.
 *
 * ```text
 * eth_call({ to: Multicall3, data: aggregate3(calls) }, block)
 * with Multicall3 placed        + { [Multicall3]: { code } } as state override
 * with the base fee among them  + maxFeePerGas, and { [sender]: { balance } } as state override
 * ```
 */
import { Effect } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import type { CodecError } from "../../errors/CodecError.ts";
import * as Address from "../../primitives/Address.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import { refusesAll } from "../../transport/failures.ts";
import type * as Transport from "../../transport/service.ts";
import { ethCall } from "../direct.ts";
import type { Request } from "../Reader.ts";
import * as Multicall3 from "./multicall3.ts";

/** What an aggregate fails with as a whole. */
export type Failure = Transport.Error | AbiError | CodecError;

/** The failures of a node that did not answer: not reached, not in time, or on another chain. */
const silent = new Set(["Unreachable", "ConnectionLost", "Timeout", "WrongChain", "Closed"]);

/**
 * A failure that a smaller request would meet too: the node did not answer, or its server
 * refuses any request. Halving it would only send more of what failed.
 */
export const unreached = (error: Failure): error is Transport.Error =>
  (error._tag === "TransportError" || error._tag === "RpcError") &&
  (silent.has(error.reason._tag) || refusesAll(error));

/**
 * Why the node runs no call at `block`, however small, or nothing when it runs one: it does not
 * have the state of that block, has counted enough requests for the day, or knows no `eth_call`.
 * Asked with the smallest call there is, after a larger one failed: what would be halved for
 * nothing is not, and what is learnt of the node from a failure is learnt from one that says it.
 */
export const refusalAt = (
  address: Address.Address,
  block: BlockId.BlockId,
): Effect.Effect<Transport.Error | undefined, never, Transport.Transport> =>
  Effect.match(ethCall(Multicall3.probeOf(address, block)), {
    onSuccess: () => undefined,
    // a revert is an answer, and so are bytes that are not read
    onFailure: (error) =>
      error._tag === "CodecError" || error.reason._tag === "ExecutionReverted" ? undefined : error,
  });

/**
 * The most a call offers for its gas. A node runs a call that offers nothing
 * with a base fee of zero: one that offers at least the base fee sees the true
 * one. No base fee is above this, and zkSync refuses a fee above it.
 */
export const FEE_CAP = 2n ** 64n - 1n;

/** What a call that reads the base fee offers for its gas: any base fee, and no tip. */
export const FEE = { maxFeePerGas: FEE_CAP, maxPriorityFeePerGas: 0n };

/**
 * What a pretended account holds: {@link FEE_CAP} for as much gas as a node can count, which is
 * what Geth asks for where its operator set no limit. No more than that: a contract that reads
 * the balance can still multiply it by 1e18 twice.
 */
const BALANCE = 2n ** 128n;

/**
 * The override that pays for a call that offers a fee: its sender has a balance
 * that pays any gas at any fee, for the length of that call. A call is from the zero address when
 * nobody is named. Whatever else `under` says of that account stays.
 */
export const funding = (
  from: Address.Address = Address.zero,
  under: StateOverride.StateOverride = {},
): StateOverride.StateOverride => ({ ...under, [from]: { ...under[from], balance: BALANCE } });

/** Whether a call reads the base fee: the call that carries it has to offer a fee. */
export const readsFee = ({ state }: Request) => state?._tag === "baseFee";

/**
 * The outcome of each call, or nothing where no Multicall3 answered. `placed` puts its code there.
 */
const aggregated = Effect.fnUntraced(function* (
  address: Address.Address,
  requests: ReadonlyArray<Request>,
  block: BlockId.BlockId,
  placed: boolean,
) {
  const data = yield* Effect.fromResult(Multicall3.aggregate(requests));
  const paying = requests.some(readsFee);
  const override = { ...(placed && Multicall3.placedAt(address)), ...(paying && funding()) };
  const answer = yield* ethCall(
    { to: address, data, block, ...((placed || paying) && { stateOverride: override }) },
    paying ? FEE : {},
    true,
  );
  // a call to an address with no code succeeds, and returns nothing
  if (answer === "0x") return undefined;
  return yield* Effect.fromResult(Multicall3.outcomesOf(answer, requests.length));
});

/** The aggregates of a node whose Multicall3 is at `address`. */
export const aggregateOf =
  (address: Address.Address) =>
  (requests: ReadonlyArray<Request>, block: BlockId.BlockId, placed: boolean) =>
    aggregated(address, requests, block, placed);
