/**
 * The `"simulateV1"` way: `eth_simulateV1`, the calls as the transactions of
 * one made-up block. The only way that measures each call as a transaction of
 * its own, and so the only one that gives a gas limit per call.
 */
import { Effect } from "effect";
import * as RpcError from "../../errors/RpcError.ts";
import * as OneBlock from "../../internal/oneBlock.ts";
import { unserved } from "../../internal/unserved.ts";
import type * as Simulate from "../../rpc/shapes/execution/Simulate.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import { GasMargin, ofUsed } from "../../signer/local/gasMargin.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { type Answer, NotServed, type Outcome, type Simulated, transaction } from "./outcome.ts";

/**
 * What a simulated call did. One that failed says why in its `error`: some
 * nodes have the revert data there only, and others in what it returned too.
 * An error that is no revert is what the node said of a call that failed
 * another way, such as out of gas: it is kept as the `cause`.
 */
export const outcome = ({ status, returnData, error, logs }: Simulate.Call): Outcome => {
  if (status === "success") return { success: true, data: returnData, ...(logs && { logs }) };
  const said = error && RpcError.fromWire(error);
  if (said?.reason._tag === "ExecutionReverted") {
    return { success: false, data: said.reason.data ?? returnData };
  }
  return { success: false, data: returnData, ...(said && { cause: said }) };
};

/** What the calls did, and what was run around them. */
export interface Between extends Answer {
  readonly before: Outcome | undefined;
  /** Nothing when a call burnt the gas of the block. */
  readonly after: Outcome | undefined;
}

/**
 * Runs the calls with `eth_simulateV1`. Every call is run, also after one that failed, but for one
 * that left no gas to the next. `around`, which changes nothing, is run before them and again after
 * them.
 */
export const run: (
  simulated: Simulated,
  around?: TransactionRequest.TransactionRequest,
) => Effect.Effect<Between, NotServed | Error, Transport> = Effect.fnUntraced(function* (
  { from, calls, block, stateOverride, blockOverride, authorizationList, traceTransfers },
  around,
) {
  const requests = calls.map((encoded, index) =>
    transaction(from, encoded, index === 0 ? authorizationList : undefined),
  );
  const beside = around ? [around] : [];
  const asked = {
    ...(blockOverride && { blockOverrides: blockOverride }),
    ...(stateOverride && { stateOverrides: stateOverride }),
    ...(traceTransfers && { traceTransfers }),
    calls: [...beside, ...requests, ...beside],
  };
  const simulated = yield* OneBlock.run(asked, block).pipe(
    Effect.catchIf(unserved, (error) =>
      Effect.fail(
        new NotServed({
          why: `the node does not serve eth_simulateV1 (${error.message})`,
          lasting: true,
        }),
      ),
    ),
  );
  const done = simulated?.calls ?? [];
  if (
    simulated === undefined ||
    (done.length !== asked.calls.length && done.at(-1)?.status !== "failure")
  ) {
    return yield* new NotServed({
      why: "eth_simulateV1 did not answer for each call",
      lasting: true,
    });
  }
  const [before, after] = around ? [done[0], done[calls.length + 1]] : [];
  const own = done.slice(beside.length, beside.length + calls.length);
  const margin = yield* GasMargin;
  return {
    before: before && outcome(before),
    outcomes: own.map(outcome),
    after: after && outcome(after),
    // as a signer with a key sends several: each from what it used, which is less than it needs
    gas: own.map((call) => ofUsed(call, margin, simulated.gasLimit)),
  };
});
