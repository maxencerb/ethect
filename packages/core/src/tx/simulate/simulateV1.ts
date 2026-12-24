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
import { room } from "./room.ts";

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

/**
 * Runs the calls with `eth_simulateV1`. Every call is run, also after one that failed. `around`,
 * which changes nothing, is run before them and again after them: the outcomes then hold its two
 * too, the first and the last. The gas is that of the calls alone.
 */
export const run: (
  simulated: Simulated,
  around?: TransactionRequest.TransactionRequest,
) => Effect.Effect<Answer, NotServed | Error, Transport> = Effect.fnUntraced(function* (
  { from, calls, block, stateOverride, blockOverride, authorizationList },
  around,
) {
  const requests = calls.map((encoded, index) =>
    transaction(from, encoded, index === 0 ? authorizationList : undefined),
  );
  const beside = around ? [around] : [];
  const on = {
    ...(blockOverride && { blockOverrides: blockOverride }),
    ...(stateOverride && { stateOverrides: stateOverride }),
  };
  const asked = { ...on, calls: [...beside, ...requests, ...beside] };
  const blocks = yield* ask(simulateV1({ blockStateCalls: [asked] }, block)).pipe(
    Effect.catchIf(unserved, (error) =>
      Effect.fail(
        new NotServed({
          why: `the node does not serve eth_simulateV1 (${error.message})`,
          lasting: true,
        }),
      ),
    ),
  );
  // the last: a node fills the blocks up to a `number` that is pretended with empty ones
  const simulated = blocks.at(-1);
  if (simulated?.calls.length !== asked.calls.length) {
    return yield* new NotServed({
      why: "eth_simulateV1 did not answer for each call",
      lasting: true,
    });
  }
  const first = beside.length;
  const own = simulated.calls.slice(first, first + calls.length);
  // as a signer with a key sends several
  const found = yield* room({ ...on, calls: requests }, { ...simulated, calls: own });
  const ran = around ? [simulated.calls[0]!, ...found.calls, simulated.calls.at(-1)!] : found.calls;
  return { outcomes: ran.map(outcome), gas: found.limits };
});
