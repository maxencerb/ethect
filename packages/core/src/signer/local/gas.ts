/**
 * The gas limits of the transactions a local signer sends: what is set is used
 * as it is, and the node measures the rest. A call that would revert is found
 * here, before the transaction is signed.
 */
import { Effect, Option, Predicate } from "effect";
import type * as Call from "../../call/Call.ts";
import * as RpcError from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import { set } from "../../internal/fields.ts";
import { unserved } from "../../internal/unserved.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { estimateGas, simulateV1 } from "../../rpc/namespaces/eth/execution.ts";
import type * as Simulate from "../../rpc/shapes/execution/Simulate.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import { Reverted } from "../Estimate.ts";

type Request = TransactionRequest.TransactionRequest;

/**
 * A call as a node runs it to measure it. Of the fields that were set, only three go with it: the
 * access list changes what the call costs, the authorizations what code it runs, and a contract
 * can read the names of the blobs.
 */
const request = (
  from: Address.Address,
  { to, data, value }: Call.Encoded,
  { accessList, authorizationList, blobVersionedHashes }: Tx.Fields,
): Request => ({
  from,
  data,
  value,
  ...(to === undefined ? {} : { to }),
  ...set({ accessList, authorizationList, blobVersionedHashes }),
});

/**
 * The account as its calls find it, when it delegates in the transaction that carries them.
 *
 * - `nonce`: an authorization of the account itself is good at one nonce only, and transactions
 *   of the account may still be on their way.
 * - `code`: what the account will run, for an authorization that is not signed yet. The node
 *   counts one nobody signed as any other, and applies none of it.
 */
export interface Standing {
  readonly nonce: number;
  readonly code?: Hex.Hex;
}

const unapplied = () =>
  new TxUnsupported({
    reason: "gas",
    message:
      "The node gives the same gas with the authorizations of the transaction and without them: it left them out. Set the gas, or use another node",
  });

/**
 * What `measure` gives for these calls, when the node read their authorizations. One that does
 * not know them says nothing and measures the call alone: too little gas, for code that did not
 * run. An authorization has a cost of its own, so the calls are measured without them too: the
 * same answer to both is that node's.
 */
const authorized = <E, R>(
  requests: ReadonlyArray<Request>,
  measure: (requests: ReadonlyArray<Request>) => Effect.Effect<ReadonlyArray<bigint>, E, R>,
): Effect.Effect<ReadonlyArray<bigint>, E | TxUnsupported, R> => {
  const lists = requests.map(({ authorizationList }) => authorizationList !== undefined);
  if (!lists.includes(true)) return measure(requests);
  const alone = requests.map((request): Request =>
    Object.fromEntries(Object.entries(request).filter(([name]) => name !== "authorizationList")),
  );
  return Effect.flatMap(
    // without the authorizations a call may well revert: that is no failure of this one
    Effect.all([measure(requests), Effect.option(measure(alone))], { concurrency: "unbounded" }),
    ([gas, without]) =>
      Option.isSome(without) &&
      lists.some((listed, index) => listed && gas[index] === without.value[index])
        ? Effect.fail(unapplied())
        : Effect.succeed(gas),
  );
};

/** The gas of one call, as a list of one. */
const estimated =
  (from: Address.Address, standing: Standing | undefined) =>
  (requests: ReadonlyArray<Request>): Effect.Effect<ReadonlyArray<bigint>, Error, Transport> =>
    Effect.forEach(requests, (request) =>
      ask(
        standing === undefined
          ? estimateGas(request)
          : estimateGas(request, "latest", { [from]: standing }),
      ),
    );

/**
 * The gas limit of one call: the one its fields set, or `eth_estimateGas`. A
 * call that would revert fails with what the node answered. `standing` is given for a transaction
 * that carries an authorization of the account that sends it.
 */
export const single = (
  from: Address.Address,
  call: Call.Encoded,
  fields: Tx.Fields,
  standing?: Standing,
): Effect.Effect<bigint, TxUnsupported | Error, Transport> =>
  fields.gas === undefined
    ? Effect.map(
        authorized([request(from, call, fields)], estimated(from, standing)),
        ([gas]) => gas!,
      )
    : Effect.succeed(fields.gas);

/** They are not measured together, and each may still be measured alone. */
const unsupported = (why: string) =>
  new TxUnsupported({
    reason: "gas",
    message: `The gas of several calls sent together is measured with eth_simulateV1, since a call may depend on the one before it: ${why}. Set the gas of each call, or send them one at a time`,
  });

/**
 * What one simulated call needs. What it used, and half as much again: a
 * refund lowers what is used below what had to be there, and a call passes on
 * 63/64 of what it has at most.
 */
const measured = (
  call: Simulate.Call,
  index: number,
): Effect.Effect<bigint, Reverted | RpcError.RpcError> => {
  if (call.status === "success") return Effect.succeed((call.gasUsed * 3n) / 2n);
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
const simulated = (from: Address.Address, standing: Standing | undefined) =>
  Effect.fnUntraced(function* (requests: ReadonlyArray<Request>) {
    const blockStateCalls = [
      { calls: requests, ...(standing && { stateOverrides: { [from]: standing } }) },
    ];
    const [block] = yield* ask(simulateV1({ blockStateCalls })).pipe(
      Effect.mapError((error) =>
        unserved(error) ? unsupported(`the node does not serve it (${error.message})`) : error,
      ),
    );
    if (block?.calls.length !== requests.length) {
      return yield* unsupported("the node did not answer for each call");
    }
    return yield* Effect.forEach(block.calls, measured);
  });

/**
 * Whether a call after the first carries authorizations, and its gas is not set. Calls refused
 * with `"gas"` are tried one by one, which promises that each can be measured alone. That one may
 * not be: a node that leaves authorizations out would refuse it after the calls before it went out.
 */
const late = (fields: ReadonlyArray<Tx.Fields>): boolean =>
  fields.some(
    ({ authorizationList, gas }, index) =>
      index > 0 && authorizationList !== undefined && gas === undefined,
  );

/**
 * The gas limit of each call, in order: the one its fields set, or the node's.
 * Nothing is asked when every limit is set. `standing` is that of the account at the first
 * transaction, given when one of them carries an authorization of the account that sends them.
 */
export const of: (
  from: Address.Address,
  calls: ReadonlyArray<Call.Encoded>,
  fields: ReadonlyArray<Tx.Fields>,
  standing?: Standing,
) => Effect.Effect<ReadonlyArray<bigint>, Reverted | TxUnsupported | Error, Transport> =
  Effect.fnUntraced(function* (from, calls, fields, standing) {
    const set = fields.map(({ gas }) => gas);
    if (set.every(Predicate.isNotUndefined)) return set;
    const [only] = calls;
    if (only !== undefined && calls.length === 1) {
      const gas = yield* single(from, only, fields[0] ?? {}, standing).pipe(
        Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) =>
          Effect.fail(new Reverted({ call: 0, data })),
        ),
      );
      return [gas];
    }
    const asked = yield* authorized(
      calls.map((call, index) => request(from, call, fields[index] ?? {})),
      simulated(from, standing),
    ).pipe(
      Effect.mapError((error) =>
        error instanceof TxUnsupported && late(fields)
          ? new TxUnsupported({ reason: "signing", message: error.message })
          : error,
      ),
    );
    return asked.map((gas, index) => set[index] ?? gas);
  });
