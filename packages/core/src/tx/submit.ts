/**
 * One step: what a signer is asked at once.
 *
 * ```text
 * given calls instead of a step    the step they make together: Tx.plan, which must give one
 * the first call is looked at      is its contract there: contract.ts. → TxNoContract. Not again
 *                                  for a step of Tx.plan that was looked at there
 * capabilities asked as optional   Sender.capabilities: one the signer does not have is left out
 * every call is encoded            → AbiError: nothing was asked of the signer
 * Sender.submit({ calls, atomic, from, chainId, id, capabilities, fields, maxGasPrice, maxFee,
 *                 delegate, onSigned })
 * with a `timeout`                 all of it within that: limited.ts
 *   a call would revert            → TxReverted, read with the errors of that call first, when
 *                                    the signer says which, then with those of the others.
 *                                    Nothing was sent
 * ```
 */
import { Effect } from "effect";
import * as Call from "../call/Call.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { Input } from "../internal/calls.ts";
import { shared, miscounted } from "../internal/fields.ts";
import { asking, leaves, type Listener } from "../internal/limit.ts";
import type * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";
import type { SignerRejected, SignerError } from "../signer/errors.ts";
import { type Capabilities, Sender } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import { deployed } from "./contract.ts";
import {
  creation,
  type TxLost,
  type TxNoContract,
  type TxPartial,
  TxUnsupported,
  unsendable,
} from "./errors.ts";
import { merge } from "../internal/merge.ts";
import { sender } from "../signer/local/sender.ts";
import { limited, timedOut } from "./limited.ts";
import { checked, raised, saving } from "./onSigned.ts";
import { Delegating, Options } from "./options.ts";
import { creates, origin, plan } from "./plan.ts";
import type {
  Reverted,
  Fails,
  OnSigned,
  Pending,
  PlanOptions,
  Reverts,
  Sendable,
  Step,
  SubmitCallsOptions,
  SubmitOptions,
} from "./Tx.ts";
import { measured } from "./why.ts";

/** Only a step planned by `Tx.sendOnce` has already been checked. */
export const wasChecked = Symbol();

/** The options of a submit, whatever its `onSigned` fails with and needs. */
type Asked = SubmitCallsOptions &
  OnSigned<unknown, any> & {
    /** How `Tx.sendOnce` listens to the signer. */
    readonly once?: Pick<Listener, "keeps" | "hears">;
    /** `Tx.sendOnce` asked the signer already what it can do. */
    readonly [wasChecked]?: boolean;
  };

const isStep = (input: Input | Step<unknown, unknown>): input is Step<unknown, unknown> =>
  "_tag" in input && input._tag === "Calls";

const notAsOne = (batch: PlanOptions["batch"]) =>
  new TxUnsupported({
    reason: { _tag: "Atomic" },
    message: `${batch === "never" ? 'batch: "never" takes' : "The signer takes"} these calls one signature at a time: submit each step of Tx.plan, or send them with Tx.send`,
  });

/** The one step the calls make together. A signer that would take several signatures cannot. */
export const together = Effect.fnUntraced(function* (input: Input, options: SubmitCallsOptions) {
  const [step, ...more] = yield* plan(input, options);
  if (more.length > 0) {
    const deploys = [step!, ...more].some(({ calls }) => calls.some(creates));
    return yield* deploys ? creation() : notAsOne(options.batch);
  }
  // no call: a step of nothing, which asks no signature
  return (
    step ?? { _tag: "Calls" as const, calls: [], atomic: true, ...(yield* origin(options.from)) }
  );
});

/** Whether a signer reports a capability, and not as one it lacks. */
const has = (reported: unknown): boolean =>
  typeof reported === "object" &&
  reported !== null &&
  !("supported" in reported && reported.supported === false) &&
  !("status" in reported && reported.status === "unsupported");

/**
 * The capabilities to ask of the signer. One asked as `optional` that the
 * signer does not have is left out: a signer does what it is asked or refuses.
 * The signer is asked what it has only when something is optional. One that is `undefined` is not asked.
 */
const offered = Effect.fnUntraced(function* (
  asked: WalletCapabilities.Asked = {},
  capabilities: () => Effect.Effect<Capabilities, SignerError>,
) {
  const entries = Object.entries(asked).flatMap(([name, capability]) =>
    capability === undefined ? [] : [[name, capability] as const],
  );
  if (!entries.some(([, capability]) => capability.optional === true)) {
    return Object.fromEntries(entries);
  }
  const { all } = yield* capabilities();
  return Object.fromEntries(
    entries.filter(([name, capability]) => capability.optional !== true || has(all[name])),
  );
});

/**
 * Submits a step, with options that are merged already, for as long as it takes. The failure of
 * `onSigned` is still the one a signer gives: `raised` makes it that of the program.
 */
export const submitting = Effect.fnUntraced(function* (
  step: Step<unknown, unknown>,
  options: Asked,
) {
  const { calls, atomic, from, chainId } = step;
  const { id, fields, maxGasPrice, maxFee } = options;
  // calls that do not go as one are a transaction each
  const refused =
    unsendable(calls) ??
    miscounted(fields, calls.length) ??
    shared(fields, atomic ? 1 : calls.length);
  if (refused !== undefined) return yield* refused;
  if (calls.length === 0) return { _tag: "Transactions", hashes: [], from, chainId } as const;
  yield* deployed(step, options.fields);
  const signer = yield* Sender;
  const capabilities = yield* offered(options.capabilities, () =>
    signer.capabilities(from, chainId),
  );
  const encoded = yield* Effect.forEach(calls, Call.encode);
  const delegating = yield* Delegating;
  const save = yield* saving(options.onSigned);
  const pending = yield* asking(signer, "submit", {
    calls: encoded,
    atomic,
    from,
    chainId,
    ...(id !== undefined && { id }),
    ...(Object.keys(capabilities).length > 0 && { capabilities }),
    ...(fields !== undefined && { fields }),
    ...(maxGasPrice !== undefined && { maxGasPrice }),
    ...(maxFee !== undefined && { maxFee }),
    ...(delegating !== undefined && { delegate: delegating(from, chainId) }),
    ...(save && { onSigned: (signed, call) => save(signed, { call, kind: "send" }) }),
  }).pipe(Effect.catchTag("EstimateReverted", (found) => measured(found, calls, encoded, from)));
  yield* leaves(pending);
  return pending;
});

/**
 * Signs one step, a call or several, and hands it to the network. It does not wait.
 *
 * - A key stops if the gas estimate finds a revert. With a wallet or `gas` set, check first with
 *   `Tx.simulate`.
 * - A key signs a transaction for each call, and one for all with `Delegation.batching`: the first
 *   can be mined, and the second fail. A wallet signs a batch, all or nothing.
 * - A key pays up to twice the base fee and the tip. It adds `Tx.GasMargin` to the gas it needs,
 *   a fifth by default. `fields` sets both.
 * - The node is asked whether the first call has a contract: once, or three times when it has none.
 *
 * Calls are planned first, as {@link SubmitCallsOptions} `batch` says, and have to be one step.
 *
 * A failure says that nothing was sent, but for two: `Tx.Partial`, a part was, and `Tx.Lost`, the
 * wallet did not say.
 */
export const submit: <
  const I extends Step<any, any> | Sendable | ReadonlyArray<Sendable>,
  // what `onSigned` fails with, and what it needs
  Unsaved = never,
  Needs = never,
>(
  step: I,
  options?: (I extends Step<any, any> ? SubmitOptions : SubmitCallsOptions) &
    OnSigned<Unsaved, Needs>,
) => Effect.Effect<
  Pending,
  | SignerRejected
  | TxUnsupported
  | TxNoContract
  | TxPartial
  | TxLost
  // the errors a step holds, or those the calls declare
  | Reverted<I extends Step<infer E, any> ? E : Reverts<I>>
  // what a type of your own in the calls fails with
  | (I extends Step<any, infer F> ? F : Fails<I>)
  | NoInfer<Unsaved>
  | AbiError
  | SignerError
  | Transport.Error,
  Sender | Transport.Transport | NoInfer<Needs>
> = Effect.fnUntraced(function* (input: Input | Step<unknown, unknown>, given?: Asked) {
  const options: Asked = merge(yield* Options, given);
  let step = isStep(input) ? input : undefined;
  const sending = limited(
    Effect.gen(function* () {
      const signer = yield* Sender;
      const account = step ? Effect.succeed(step.from) : sender(signer, options.from);
      const from = given?.[wasChecked]
        ? undefined
        : yield* checked(signer, options, account, "sent");
      step ??= yield* together(input as Input, from === undefined ? options : { ...options, from });
      return yield* submitting(step, options);
    }),
    options.timeout,
    (reached) => Effect.fail(timedOut(reached, step)),
    options.once,
  );
  return yield* raised(sending);
}) as never;
