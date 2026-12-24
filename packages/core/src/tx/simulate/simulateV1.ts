/**
 * The `"simulateV1"` way: `eth_simulateV1`, the calls as the transactions of
 * one made-up block. The only way that measures each call as a transaction of
 * its own, and so the only one that gives a gas limit per call.
 */
import { Effect } from "effect";
import * as RpcError from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import { unserved } from "../../internal/unserved.ts";
import { simulateV1 } from "../../rpc/namespaces/eth/execution.ts";
import type * as Simulate from "../../rpc/shapes/execution/Simulate.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { type Answer, NotServed, type Outcome, type Simulated, transaction } from "./outcome.ts";

/**
 * What a simulated call did. One that failed says why in its `error`: some
 * nodes have the revert data there only, and others in what it returned too.
 * An error that is no revert is what the node said of a call that failed
 * another way, such as out of gas: it is kept as the `cause`.
 */
const outcome = ({ status, returnData, error, logs }: Simulate.Call): Outcome => {
  if (status === "success") return { success: true, data: returnData, ...(logs && { logs }) };
  const said = error && RpcError.fromWire(error);
  if (said?.reason._tag === "ExecutionReverted") {
    return { success: false, data: said.reason.data ?? returnData };
  }
  return { success: false, data: returnData, ...(said && { cause: said }) };
};

/**
 * What a call needs as a transaction of its own. What it used, and half as
 * much again: a refund lowers what is used below what had to be there, and a
 * call passes on 63/64 of what it has at most.
 */
const limit = ({ gasUsed }: Simulate.Call): bigint => (gasUsed * 3n) / 2n;

/**
 * Runs the calls with `eth_simulateV1`. Every call is run, also after one that failed. `around` is
 * run before them and again after them, and the answer then holds its two outcomes too, the first
 * and the last.
 */
export const run: (
  simulated: Simulated,
  around?: TransactionRequest.TransactionRequest,
) => Effect.Effect<Answer, NotServed | Error, Transport> = Effect.fnUntraced(function* (
  { from, calls, block, stateOverride },
  around,
) {
  const beside = around ? [around] : [];
  const requests = [...beside, ...calls.map((encoded) => transaction(from, encoded)), ...beside];
  const blockStateCalls = [
    { ...(stateOverride && { stateOverrides: stateOverride }), calls: requests },
  ];
  const [simulated] = yield* ask(simulateV1({ blockStateCalls }, block)).pipe(
    Effect.catchIf(unserved, (error) =>
      Effect.fail(
        new NotServed({
          why: `the node does not serve eth_simulateV1 (${error.message})`,
          lasting: true,
        }),
      ),
    ),
  );
  if (simulated?.calls.length !== requests.length) {
    return yield* new NotServed({
      why: "eth_simulateV1 did not answer for each call",
      lasting: true,
    });
  }
  return { outcomes: simulated.calls.map(outcome), gas: simulated.calls.map(limit) };
});
