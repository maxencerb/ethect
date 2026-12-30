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

/** Says of a node without `eth_simulateV1` that the calls are not run this way. */
export const served = <A>(
  answer: Effect.Effect<A, Error, Transport>,
): Effect.Effect<A, NotServed | Error, Transport> =>
  Effect.catchIf(answer, unserved, (error) =>
    Effect.fail(
      new NotServed({
        why: `the node does not serve eth_simulateV1 (${error.message})`,
        lasting: true,
      }),
    ),
  );

export const unanswered = (): NotServed =>
  new NotServed({ why: "eth_simulateV1 did not answer for each call", lasting: true });

/** What the calls did, and what was run around them. */
interface Between extends Pick<Answer, "outcomes"> {
  readonly before: Outcome | undefined;
  /** Nothing when a call burnt the gas of the block. */
  readonly after: Outcome | undefined;
  /**
   * The gas limit of each call, and what each did with it. More requests since Glamsterdam, and the
   * failure of the node when it does not answer them: the last thing to ask, once nothing else is
   * wanted of the calls.
   */
  readonly limits: Effect.Effect<
    Pick<Answer, "outcomes"> & { readonly gas: ReadonlyArray<bigint> },
    Error,
    Transport
  >;
}

/**
 * Runs the calls with `eth_simulateV1`. Every call is run, also after one that failed, but for one
 * that left no gas to the next. `around`, which changes nothing, is run before them and again after
 * them.
 */
export const between: (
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
  const on = {
    ...(blockOverride && { blockOverrides: blockOverride }),
    ...(stateOverride && { stateOverrides: stateOverride }),
    ...(traceTransfers && { traceTransfers }),
  };
  const asked = {
    ...on,
    calls: [...beside, ...requests, ...beside],
  };
  const simulated = yield* served(OneBlock.run(asked, block));
  const done = simulated?.calls ?? [];
  if (
    simulated === undefined ||
    (done.length !== asked.calls.length && done.at(-1)?.status !== "failure")
  ) {
    return yield* unanswered();
  }
  const [before, after] = around ? [done[0], done[calls.length + 1]] : [];
  const own = done.slice(beside.length, beside.length + calls.length);
  return {
    before: before && outcome(before),
    outcomes: own.map(outcome),
    after: after && outcome(after),
    // as a signer with a key sends several
    limits: room({ ...on, calls: requests }, { ...simulated, calls: own }).pipe(
      Effect.map(({ calls, limits }) => ({ outcomes: calls.map(outcome), gas: limits })),
    ),
  };
});

/** Runs the calls with nothing around them: what each did, and its gas limit. */
export const run = (simulated: Simulated): Effect.Effect<Answer, NotServed | Error, Transport> =>
  Effect.flatMap(between(simulated), ({ limits }) => limits);
