/**
 * `Tx.simulate`: which way the calls are run, and what their outcomes become.
 *
 * ```text
 * one call                        eth_call from the sender
 * several, a way named            that way alone
 * several, none named
 *   the sender's code             the one the state override gives it, or else
 *     eth_getCode(from, block)    ┐ sent together: one HTTP batch when batching is on
 *     the executor's call         ┘
 *   no code                       the executor's answer
 *   code                          eth_simulateV1, or else TxUnsupported Simulation
 *   the override refused, ignored eth_simulateV1. A refusal is remembered for the transport
 *   authorizations, Tx.delegate   eth_simulateV1: the sender may be one of those that take code
 *   a call creates a contract     eth_simulateV1, and nothing else is asked
 * a call of ERC-20 that returned nothing, where a token may (`transfer`, `approve`,
 * `transferFrom`)                 eth_getCode(to, block) then, once per address, but for a
 *                                 code that is known and for the calls after one that failed
 * ```
 */
import { Effect, Result } from "effect";
import { fromCodec } from "../../abi/codec/parameters.ts";
import { type Call, encode } from "../../call/Call.ts";
import { Options as Reading, resultOf } from "../../call/read.ts";
import * as Err from "../../contract/Err.ts";
import { about } from "../../contract/internal/error.ts";
import { noData, TypeId } from "../../contract/internal/function.ts";
import { delegatedIn } from "../../delegation/code.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { ask } from "../../internal/ask.ts";
import { lone } from "../../internal/beside.ts";
import type { Constructors, Input } from "../../internal/calls.ts";
import { uncreatable } from "../../internal/fields.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { getCode } from "../../rpc/namespaces/eth/state.ts";
import type { SignerError } from "../../signer/errors.ts";
import { unsigned } from "../../signer/local/authorizations.ts";
import type { Sender } from "../../signer/service.ts";
import * as Transport from "../../transport/service.ts";
import type { Known } from "../declared.ts";
import { malformed, TxReverted, TxUnsupported } from "../errors.ts";
import { Delegating, Options as Sending } from "../options.ts";
import type {
  Reverted,
  Fails,
  Given,
  Reverts,
  Simulatable,
  SimulateOptions,
  Simulation,
} from "../Tx.ts";
import { why } from "../why.ts";
import * as Executor from "./executor.ts";
import { origin } from "./origin.ts";
import { type Answer, NotServed, type Outcome, type Simulated } from "./outcome.ts";
import * as SimulateV1 from "./simulateV1.ts";
import * as Single from "./single.ts";

// Declared in the file of their module, `Tx`.
export type { SimulateOptions, Simulation } from "../Tx.ts";

type Method = NonNullable<SimulateOptions["method"]>;

const ways = { override: Executor.run, simulateV1: SimulateV1.run };

export const unsupported = (...reasons: ReadonlyArray<NotServed>) =>
  new TxUnsupported({
    reason: { _tag: "Simulation" },
    message: `The calls cannot be simulated: ${reasons.map(({ why }) => why).join(", and ")}`,
  });

/**
 * The transports that did not take the executor and then ran the same calls
 * with `eth_simulateV1`, each with what it said: they are not asked for a
 * state override again, nor for the sender's code.
 */
const refusals = new WeakMap<Transport.Transport["Service"], NotServed>();

/**
 * What is said of a sender with code. The executor would take the place of
 * that code, and a call that reaches back to the sender would reach the
 * executor and revert without data where the transaction succeeds.
 */
const hasCode = () =>
  new NotServed({ why: "the sender has code, which the executor would replace", lasting: false });

/**
 * What is said of a list of authorizations: a chain passes over one of an account with other code.
 */
const authorizes = () =>
  new NotServed({
    why: "an authorization of the sender would not apply under the executor",
    lasting: false,
  });

/**
 * Several calls, with the first way that runs them as the transaction would:
 * the executor for a sender without code, and `eth_simulateV1` for a sender
 * with code (a contract, an account that delegates), for a node that refuses
 * the state override, or for calls the executor does not run.
 *
 * The sender's code is the one the state override gives it, or else the one
 * it has at the block. That one is asked together with the executor's call,
 * so a sender without code waits for no request more.
 */
const several = (simulated: Simulated) =>
  Transport.Transport.use((transport) => {
    const { from, block, stateOverride } = simulated;
    // `refused`, a refusal of the override, is remembered once the calls have run the other
    // way: it was the override the node did not take, not them.
    const otherwise = (reason: NotServed, refused?: NotServed) =>
      SimulateV1.run(simulated).pipe(
        Effect.catchTag("NotServed", (other) => Effect.fail(unsupported(reason, other))),
        Effect.tap(() =>
          Effect.sync(() => {
            if (refused?.lasting) refusals.set(transport, refused);
          }),
        ),
      );
    const executed = <R>(answer: Effect.Effect<Answer, NotServed | Transport.Error, R>) =>
      Effect.catchTag(answer, "NotServed", (reason) => otherwise(reason, reason));

    const refusal = refusals.get(transport);
    if (refusal !== undefined) return otherwise(refusal);
    if (!Executor.runs(simulated.calls)) return otherwise(Executor.declined());
    if (simulated.authorizationList !== undefined) return otherwise(authorizes());
    const given = stateOverride?.[from]?.code;
    if (given !== undefined) {
      return given === "0x" ? executed(Executor.run(simulated)) : otherwise(hasCode());
    }
    return Effect.all([ask(getCode(from, block)), Effect.result(Executor.run(simulated))], {
      concurrency: "unbounded",
    }).pipe(
      Effect.flatMap(([code, answer]) => {
        // What the executor answered is not taken when the sender has code, which was not there. A
        // refusal of the override is still remembered, once eth_simulateV1 has run the calls.
        const failure = Result.isFailure(answer) ? answer.failure : undefined;
        const taken =
          code === "0x"
            ? executed(Effect.fromResult(answer))
            : otherwise(hasCode(), failure?._tag === "NotServed" ? failure : undefined);
        return Effect.map(taken, (answer): Answer => ({ ...answer, senderCode: code }));
      }),
    );
  });

/**
 * What the node answers for the calls: with the way that was asked for and no
 * other, or else with the first it serves. A lone call needs neither, and no
 * call needs no node.
 */
export const answerOf = (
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
 * What is simulated, for a sender that delegates in the first transaction: `Tx.delegate`. Nobody
 * signs for a simulation, so a state override gives the code, and an authorization that nobody
 * signed adds the gas of one that is.
 */
const delegated = (address: Address.Address, simulated: Simulated): Simulated => {
  const { from, stateOverride, authorizationList = [] } = simulated;
  return {
    ...simulated,
    stateOverride: delegatedIn(from, address, stateOverride),
    authorizationList: [...authorizationList, unsigned(address, 0)],
  };
};

/**
 * The calls encoded, and what they run on: the options, else what is piped around, else the first
 * account of the signer, the latest block and its state. `Call.from` and `Call.gas` speak of reads.
 */
export const simulatedOf = Effect.fnUntraced(function* (
  calls: ReadonlyArray<Call<unknown, any>>,
  options: SimulateOptions | undefined,
) {
  const malformedCall = malformed(calls);
  if (malformedCall !== undefined) return yield* malformedCall;
  const reading = yield* Reading;
  const asked: Simulated = {
    from: yield* origin(options?.from ?? (yield* Sending).from, calls),
    calls: yield* Effect.forEach(calls, encode),
    block: options?.block ?? reading.block ?? "latest",
    stateOverride: options?.stateOverride ?? reading.stateOverride,
    blockOverride: options?.blockOverride ?? reading.blockOverride,
    authorizationList: options?.authorizationList,
  };
  const delegate = (yield* Delegating)?.(asked.from, 0).address;
  if (delegate !== undefined && options?.method === "override") {
    return yield* unsupported(hasCode());
  }
  const simulated = delegate === undefined ? asked : delegated(delegate, asked);
  const [first] = simulated.calls;
  const refused = first && uncreatable(first, simulated);
  if (refused !== undefined) return yield* refused;
  return simulated;
});

/** The function of a call that returned no bytes, when that says it worked (`Erc20.approve`). */
const silent = ({ data }: Call<unknown, unknown, unknown>, returned: Hex.Hex) =>
  returned === "0x" && typeof data === "object" && data.fn[TypeId].outputs.empty !== undefined
    ? data.fn
    : undefined;

/**
 * The addresses with no code, among those whose call returned nothing where a token may, each
 * with what to say of it. An address with no code answers any call the same way, and a transfer
 * there moved nothing. The code is the one the state override gives, or else the one at the
 * block. Asked for these calls alone, up to the first that failed, which is the failure of the
 * whole: a token that returns a `bool` costs no request. A token that an earlier call of the list
 * creates has no code yet at the block, and fails.
 *
 * With the executor named, a call to the sender does not run, whatever the sender's code is.
 */
export const withoutCode = Effect.fnUntraced(function* (
  calls: ReadonlyArray<Call<unknown, unknown, unknown>>,
  outcomes: ReadonlyArray<Outcome>,
  { from, block, stateOverride }: Simulated,
  method: Method | undefined,
  senderCode: Hex.Hex | undefined,
) {
  const failed = outcomes.findIndex(({ success }) => !success);
  const ran = failed === -1 ? outcomes : outcomes.slice(0, failed);
  const asked = new Set(
    ran.flatMap(({ data }, index) => (silent(calls[index]!, data) ? [calls[index]!.to!] : [])),
  );
  const missing = new Map<Address.Address, string>();
  if (method === "override" && asked.delete(from)) {
    missing.set(
      from,
      `a call to the sender, ${from}, does not run with \`method: "override"\`, where an executor takes its place. Simulate with \`method: "simulateV1"\``,
    );
  }
  yield* Effect.forEach(
    asked,
    (to) => {
      const known = stateOverride?.[to]?.code ?? (to === from ? senderCode : undefined);
      return Effect.map(
        known === undefined ? ask(getCode(to, block)) : Effect.succeed(known),
        (code) =>
          code === "0x" && missing.set(to, `there was no contract at ${to} before these calls`),
      );
    },
    { concurrency: "unbounded", discard: true },
  );
  return missing;
});

/**
 * What one of the calls returned, or its failure: an `AbiError`, or what a type of your own fails with,
 * which the signatures say. A revert is read with the errors of that call first, then with those of
 * the others: a call often reverts with an error of a contract it calls, such as the token a vault
 * pulls from. `missing` is what {@link withoutCode} found, and `whyOf` reads why it reverted.
 */
export const settled = (
  calls: ReadonlyArray<Call<unknown, unknown, unknown>>,
  index: number,
  { success, data, cause }: Outcome,
  missing: ReadonlyMap<Address.Address, string>,
  whyOf: (errors: Constructors, known: Pick<Known, "data" | "cause">) => ReturnType<typeof why>,
): Effect.Effect<unknown, unknown, Transport.Transport> => {
  const call = calls[index]!;
  if (success) {
    const fn = silent(call, data);
    if (fn === undefined) return fromCodec(resultOf(call, data));
    const absent = missing.get(call.to!);
    return absent === undefined
      ? Effect.succeed(fn[TypeId].outputs.empty)
      : Effect.fail(noData(fn, absent));
  }
  return Effect.flatMap(
    whyOf(Err.of([call, ...calls]), { data, ...(cause && { cause }) }),
    (found) => {
      const fields = { call: index, receipts: [], ...found };
      const failure = lone(new TxReverted(fields), calls.length === 1);
      return Effect.fail(about(failure, call));
    },
  );
};

/** What each call returned, or the failure of the first that did not succeed. */
export const settle = (
  calls: ReadonlyArray<Call<unknown, unknown, unknown>>,
  outcomes: ReadonlyArray<Outcome>,
  { calls: encoded, ...on }: Simulated,
  missing: ReadonlyMap<Address.Address, string>,
) =>
  Effect.forEach(outcomes, (outcome, index) =>
    settled(calls, index, outcome, missing, (errors, known) =>
      why(errors, known, { ...on, call: encoded[index]!, before: encoded.slice(0, index) }),
    ),
  );

// Its types are written with public names alone, helpers of `src/internal/` left out: a program
// that exports what it gives, with `declaration: true`, has to be able to name every part of it.
// In each, one call is simulated as the tuple of itself, and the errors are those the calls
// declare: those of a list, or of the one call given.

/**
 * Runs the calls in order, each seeing the ones before it, from the account that would send them.
 * Sends nothing. Before a wallet is asked, it is what says that a call reverts:
 *
 * ```ts
 * yield* Tx.simulate(call);
 * yield* Tx.send(call);
 * ```
 *
 * The sender is `from`, else the one of `Tx.from`, else the first account of the signer. With
 * `{ from }` no signer is needed. What is piped around holds, and the argument wins: the block and
 * the state are those of `Call.block`, `Call.stateOverride` and `Call.blockOverride`, else the
 * latest block and the state of the chain. With `Tx.delegate`, the sender runs the code of the
 * delegate from the first call on. `Call.from`, `Call.gas` and `Call.unbatched` speak of reads:
 * they do not reach a simulation.
 *
 * ```text
 * service   Transport, and Sender when no `from` is given
 * RPC       one call: eth_call from the sender. Several: eth_getCode of the sender beside
 *           the executor's eth_call, or eth_simulateV1. Then eth_getCode of an ERC-20 whose
 *           transfer, approve or transferFrom returned nothing, as USDT's do.
 *           eth_simulateV1 is asked again since Glamsterdam, with the gas limits found, until each
 *           call has room for the gas that comes back to it: once for most calls. On a block of
 *           200,000,000 gas, 12 times at most for one call, and twice more for each call after it.
 *           A refusal then is the failure of the whole
 * ```
 */
export const simulate: <
  // One signature, so that the function is read whole where it is given as a value:
  // `call.pipe(Tx.simulate)`.
  const I extends Simulatable | ReadonlyArray<Simulatable>,
  const O extends SimulateOptions = {},
>(
  calls: I,
  options?: Given<SimulateOptions, O>,
) => Effect.Effect<
  // with "simulateV1" named, the node measures every call: `gas` is always there
  Simulation<
    I extends ReadonlyArray<unknown> ? I : readonly [I],
    O extends { readonly method: "simulateV1" } ? never : undefined
  >,
  | Reverted<Reverts<I>>
  // what a type of your own in the calls fails with
  | Fails<I>
  | TxUnsupported
  | AbiError
  | Transport.Error
  // who sends is asked of the signer, unless it is given
  | (O extends { readonly from: Address.Address } ? never : SignerError),
  Transport.Transport | (O extends { readonly from: Address.Address } ? never : Sender)
> = Effect.fnUntraced(function* (
  calls: Input,
  options?: SimulateOptions,
  // what each call returns and declares, and whether `gas` is there, is said by the signatures
): Effect.fn.Return<any, unknown, any> {
  const list: ReadonlyArray<Call<unknown, any>> = Array.isArray(calls) ? calls : [calls];
  const simulated = yield* simulatedOf(list, options);
  const { outcomes, gas, senderCode } = yield* answerOf(options?.method, simulated);
  const missing = yield* withoutCode(list, outcomes, simulated, options?.method, senderCode);
  return { results: yield* settle(list, outcomes, simulated, missing), gas };
}) as never;
