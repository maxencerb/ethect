/** `Tx.simulate`: which way the calls are run, and what their outcomes become. */
import { Effect } from "effect";
import { type Call, encode } from "../../call/Call.ts";
import { Block, resultOf } from "../../call/read.ts";
import * as Err from "../../contract/Err.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import type { Input } from "../../internal/calls.ts";
import * as Address from "../../primitives/Address.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import * as Transport from "../../transport/service.ts";
import { TxReverted, TxUnsupported } from "../errors.ts";
import * as Executor from "./executor.ts";
import type { Answer, NotServed, Outcome, Simulated } from "./outcome.ts";
import * as SimulateV1 from "./simulateV1.ts";
import * as Single from "./single.ts";

/** How calls are simulated. */
export interface SimulateOptions {
  /** The sender of every call. */
  readonly from?: Address.Address;
  readonly block?: BlockId.BlockId;
  readonly stateOverride?: StateOverride.StateOverride;
  /**
   * - `"override"`: one `eth_call`, the sender's code replaced by an executor for its duration
   * - `"simulateV1"`: `eth_simulateV1`. The only one that gives a gas limit per call
   *
   * Default: the first the node serves.
   */
  readonly method?: "override" | "simulateV1";
}

/** What simulated calls did. */
export interface Simulation<C extends ReadonlyArray<Call<any, any>>> {
  /** What each call returned, typed by its function. */
  readonly results: { readonly [I in keyof C]: C[I] extends Call<infer A, any> ? A : never };
  /** A gas limit for each call as its own transaction. Only from `eth_simulateV1`. */
  readonly gas: ReadonlyArray<bigint> | undefined;
}

type Method = NonNullable<SimulateOptions["method"]>;

const ways = { override: Executor.run, simulateV1: SimulateV1.run };

const unsupported = (...reasons: ReadonlyArray<NotServed>) =>
  new TxUnsupported({
    reason: "simulation",
    message: `The calls cannot be simulated: ${reasons.map(({ why }) => why).join(", and ")}`,
  });

/**
 * The transports that did not take the executor and then ran the same calls
 * with `eth_simulateV1`, each with what it said: they are not asked for a
 * state override again.
 */
const refusals = new WeakMap<Transport.Transport["Service"], NotServed>();

/**
 * Several calls, with the first way the node serves: the executor, then
 * `eth_simulateV1` for a node that refuses the state override, or for calls
 * the executor does not run.
 */
const several = (simulated: Simulated) =>
  Transport.Transport.use((transport) => {
    const otherwise = (reason: NotServed) =>
      Effect.catchTag(SimulateV1.run(simulated), "NotServed", (other) =>
        Effect.fail(unsupported(reason, other)),
      );
    const refusal = refusals.get(transport);
    if (refusal !== undefined) return otherwise(refusal);
    return Effect.catchTag(Executor.run(simulated), "NotServed", (reason) =>
      // The calls ran the other way: it was the override the node did not take, not them.
      Effect.tap(otherwise(reason), () =>
        Effect.sync(() => {
          if (reason.lasting) refusals.set(transport, reason);
        }),
      ),
    );
  });

/**
 * What the node answers for the calls: with the way that was asked for and no
 * other, or else with the first it serves. A lone call needs neither, and no
 * call needs no node.
 */
const answerOf = (
  method: Method | undefined,
  simulated: Simulated,
): Effect.Effect<Answer, TxUnsupported | Transport.Error, Transport.Transport> => {
  const [call] = simulated.calls;
  if (call === undefined) {
    return Effect.succeed({ outcomes: [], gas: method === "simulateV1" ? [] : undefined });
  }
  if (method !== undefined) {
    return Effect.catchTag(ways[method](simulated), "NotServed", (reason) =>
      Effect.fail(unsupported(reason)),
    );
  }
  return simulated.calls.length === 1 ? Single.run(call, simulated) : several(simulated);
};

/**
 * What each call returned, or the failure of the first that did not succeed.
 * Its revert is read with the errors of that call first, then with those of
 * the others: a call often reverts with an error of a contract it calls, such
 * as the token a vault pulls from.
 */
const settle = <E>(calls: ReadonlyArray<Call<unknown, E>>, outcomes: ReadonlyArray<Outcome>) =>
  Effect.forEach(
    outcomes,
    ({ success, data, cause }, index): Effect.Effect<unknown, TxReverted<E> | AbiError> => {
      const call = calls[index]!;
      if (success) return Effect.fromResult(resultOf(call, data));
      const reason = Err.decode(Err.of([call, ...calls]), data);
      return Effect.fail(
        new TxReverted({ call: index, reason, receipts: [], ...(cause && { cause }) }),
      );
    },
  );

// Its type is written with public names alone, helpers of `src/internal/` left out: a program
// that exports what it gives, with `declaration: true`, has to be able to name every part of it.

/** Runs the calls in order, each seeing the ones before it. Sends nothing, needs no signer. */
export const simulate: <const I extends Call<any, any> | ReadonlyArray<Call<any, any>>>(
  calls: I,
  options?: SimulateOptions,
) => Effect.Effect<
  // one call is simulated as the tuple of itself
  Simulation<I extends ReadonlyArray<Call<any, any>> ? I : readonly [I]>,
  // the errors the calls declare: those of a list, or of the one call given
  | TxReverted<
      I extends ReadonlyArray<Call<any, infer E>> ? E : I extends Call<any, infer E> ? E : never
    >
  | TxUnsupported
  | AbiError
  | Transport.Error,
  Transport.Transport
> = (calls: Input, options: SimulateOptions = {}) =>
  Effect.gen(function* () {
    // what each call returns and declares is said by the signature, which this body does not follow
    const list: ReadonlyArray<Call<unknown, any>> = Array.isArray(calls) ? calls : [calls];
    const answer = yield* answerOf(options.method, {
      from: options.from ?? Address.zero,
      calls: yield* Effect.forEach(list, encode),
      block: options.block ?? (yield* Block) ?? "latest",
      stateOverride: options.stateOverride,
    });
    const results = yield* settle(list, answer.outcomes);
    return { results: results as never, gas: answer.gas };
  });
