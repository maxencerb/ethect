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
import type { Error, Transport } from "../../transport/service.ts";
import { type Answer, NotServed, type Outcome, type Simulated, transaction } from "./outcome.ts";
import { room } from "./room.ts";

/**
 * What a simulated call did. One that failed says why in its `error`: some
 * nodes have the revert data there only, and others in what it returned too.
 * An error that is no revert is what the node said of a call that failed
 * another way, such as out of gas: it is kept as the `cause`.
 */
export const outcome = ({ status, returnData, error }: Simulate.Call): Outcome => {
  if (status === "success") return { success: true, data: returnData };
  const said = error && RpcError.fromWire(error);
  if (said?.reason._tag === "ExecutionReverted") {
    return { success: false, data: said.reason.data ?? returnData };
  }
  return { success: false, data: returnData, ...(said && { cause: said }) };
};

/** Runs the calls with `eth_simulateV1`. Every call is run, also after one that failed. */
export const run: (simulated: Simulated) => Effect.Effect<Answer, NotServed | Error, Transport> =
  Effect.fnUntraced(function* (options) {
    const { from, calls, block, stateOverride, blockOverride, authorizationList } = options;
    const requests = calls.map((encoded, index) =>
      transaction(from, encoded, index === 0 ? authorizationList : undefined),
    );
    const asked = {
      ...(blockOverride && { blockOverrides: blockOverride }),
      ...(stateOverride && { stateOverrides: stateOverride }),
      calls: requests,
    };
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
    if (simulated?.calls.length !== calls.length) {
      return yield* new NotServed({
        why: "eth_simulateV1 did not answer for each call",
        lasting: true,
      });
    }
    // as a signer with a key sends several
    const found = yield* room(asked, simulated);
    return { outcomes: found.calls.map(outcome), gas: found.limits };
  });
