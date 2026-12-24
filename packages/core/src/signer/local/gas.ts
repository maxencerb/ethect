/**
 * The gas limits of the transactions a local signer sends: what is set is used
 * as it is, and the node measures the rest. A call that would revert is found
 * here, before anything is signed.
 */
import { Effect, Predicate } from "effect";
import type * as Call from "../../call/Call.ts";
import * as RpcError from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import { lone } from "../../internal/beside.ts";
import { set } from "../../internal/fields.ts";
import { unserved } from "../../internal/unserved.ts";
import type * as Address from "../../primitives/Address.ts";
import { estimateGas, simulateV1 } from "../../rpc/namespaces/eth/execution.ts";
import type * as Simulate from "../../rpc/shapes/execution/Simulate.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import { Reverted } from "../Estimate.ts";

type Request = TransactionRequest.TransactionRequest;

/**
 * A call as a node runs it to measure it. Of the fields that were set, only
 * the access list goes with it: it changes what the call costs.
 */
const request = (
  from: Address.Address,
  { to, data, value }: Call.Encoded,
  { accessList }: Tx.Fields,
): Request => ({
  from,
  data,
  value,
  ...(to === undefined ? {} : { to }),
  ...set({ accessList }),
});

/**
 * The gas limit of one call: the one its fields set, or `eth_estimateGas`. A
 * call that would revert fails with what the node answered.
 */
export const single = (
  from: Address.Address,
  call: Call.Encoded,
  fields: Tx.Fields,
): Effect.Effect<bigint, Error, Transport> =>
  fields.gas === undefined
    ? ask(estimateGas(request(from, call, fields)))
    : Effect.succeed(fields.gas);

const unsupported = (why: string) =>
  new TxUnsupported({
    reason: "gas",
    message: `The gas of several calls sent together is measured with eth_simulateV1, since a call may depend on the one before it: ${why}. Set the gas of each call, or send them one at a time`,
  });

/**
 * What a call needs, from what it used: half as much again. A refund lowers what is used below
 * what had to be there, and a call passes on 63/64 of what it has at most.
 */
export const enough = (used: bigint): bigint => (used * 3n) / 2n;

/** What one simulated call used. */
export const usedBy = (
  call: Simulate.Call,
  index: number,
): Effect.Effect<bigint, Reverted | RpcError.RpcError> => {
  if (call.status === "success") return Effect.succeed(call.gasUsed);
  const error = call.error === undefined ? undefined : RpcError.fromWire(call.error);
  if (error === undefined || error.reason._tag === "ExecutionReverted") {
    const data = error?.reason._tag === "ExecutionReverted" ? error.reason.data : undefined;
    return Effect.fail(
      new Reverted({
        call: index,
        data: data ?? (call.returnData === "0x" ? undefined : call.returnData),
      }),
    );
  }
  // it failed without reverting: out of gas, or no funds for its value
  return Effect.fail(error);
};

/** Several calls, each seeing the ones before it: `eth_simulateV1`, in one made-up block. */
const several = Effect.fnUntraced(function* (requests: ReadonlyArray<Request>) {
  const [block] = yield* ask(simulateV1({ blockStateCalls: [{ calls: requests }] })).pipe(
    Effect.mapError((error) =>
      unserved(error) ? unsupported(`the node does not serve it (${error.message})`) : error,
    ),
  );
  if (block?.calls.length !== requests.length) {
    return yield* unsupported("the node did not answer for each call");
  }
  return yield* Effect.forEach(block.calls, (call, index) =>
    Effect.map(usedBy(call, index), enough),
  );
});

/**
 * The gas limit of each call, in order: the one its fields set, or the node's.
 * Nothing is asked when every limit is set.
 */
export const of: (
  from: Address.Address,
  calls: ReadonlyArray<Call.Encoded>,
  fields: ReadonlyArray<Tx.Fields>,
) => Effect.Effect<ReadonlyArray<bigint>, Reverted | TxUnsupported | Error, Transport> =
  Effect.fnUntraced(function* (from, calls, fields) {
    const set = fields.map(({ gas }) => gas);
    if (set.every(Predicate.isNotUndefined)) return set;
    const [only] = calls;
    if (only !== undefined && calls.length === 1) {
      const gas = yield* single(from, only, fields[0] ?? {}).pipe(
        Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) =>
          Effect.fail(lone(new Reverted({ call: 0, data }), true)),
        ),
      );
      return [gas];
    }
    const asked = yield* several(
      calls.map((call, index) => request(from, call, fields[index] ?? {})),
    );
    return asked.map((gas, index) => set[index] ?? gas);
  });
