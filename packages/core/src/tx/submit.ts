/**
 * One step: what a signer is asked at once.
 *
 * ```text
 * given calls instead of a step    the step they make together: Tx.plan, which must give one
 * the first call is looked at      is its contract there: contract.ts. → TxNoContract. Not again
 *                                  for a step of Tx.plan that was looked at there
 * capabilities asked as optional   Sender.capabilities: one the signer does not have is left out
 * every call is encoded            → AbiError: nothing was asked of the signer
 * Sender.submit({ calls, atomic, from, chainId, id, capabilities, fields, delegate, onSigned })
 *   a call would revert            → TxReverted, read with the errors of that call first, when
 *                                    the signer says which, then with those of the others.
 *                                    Nothing was sent
 * ```
 */
import { Effect } from "effect";
import * as Call from "../call/Call.ts";
import type * as Fn from "../contract/Fn.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { Input } from "../internal/calls.ts";
import { shared, miscounted } from "../internal/fields.ts";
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
  type TxReverted,
  TxUnsupported,
} from "./errors.ts";
import { merge } from "../internal/merge.ts";
import { sender } from "../signer/local/sender.ts";
import { checked, raised, saving } from "./onSigned.ts";
import { Delegating, Options } from "./options.ts";
import { creates, origin, plan } from "./plan.ts";
import type {
  OnSigned,
  Pending,
  PlanOptions,
  Step,
  SubmitCallsOptions,
  SubmitOptions,
} from "./Tx.ts";
import { measured } from "./why.ts";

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
 * The signer is asked what it has only when something is optional.
 */
const offered = Effect.fnUntraced(function* (
  asked: WalletCapabilities.Request = {},
  capabilities: () => Effect.Effect<Capabilities, SignerError>,
) {
  const entries = Object.entries(asked);
  if (!entries.some(([, capability]) => capability.optional === true)) return asked;
  const { all } = yield* capabilities();
  return Object.fromEntries(
    entries.filter(([name, capability]) => capability.optional !== true || has(all[name])),
  );
});

/** {@link submit}, where the failure of `onSigned` is still the one a signer gives. */
export const submitting = Effect.fnUntraced(function* (
  input: Input | Step<unknown, unknown>,
  given?: SubmitCallsOptions & OnSigned<unknown, any>,
) {
  const options: typeof given = merge(yield* Options, given);
  const signer = yield* Sender;
  yield* checked(
    signer,
    options.onSigned,
    isStep(input) ? Effect.succeed(input.from) : sender(signer, options.from),
  );
  const step = isStep(input) ? input : yield* together(input, options);
  const { calls, atomic, from, chainId } = step;
  const { id, fields } = options;
  // calls that do not go as one are a transaction each
  const refused = miscounted(fields, calls.length) ?? shared(fields, atomic ? 1 : calls.length);
  if (refused !== undefined) return yield* refused;
  if (calls.length === 0) return { _tag: "Transactions", hashes: [], from, chainId } as const;
  yield* deployed(step, options.fields);
  const capabilities = yield* offered(options.capabilities, () =>
    signer.capabilities(from, chainId),
  );
  const encoded = yield* Effect.forEach(calls, Call.encode);
  const delegating = yield* Delegating;
  return yield* signer
    .submit({
      calls: encoded,
      atomic,
      from,
      chainId,
      ...(id !== undefined && { id }),
      ...(Object.keys(capabilities).length > 0 && { capabilities }),
      ...(fields !== undefined && { fields }),
      ...(delegating !== undefined && { delegate: delegating(from, chainId) }),
      ...(yield* saving(options.onSigned)),
    })
    .pipe(Effect.catchTag("EstimateReverted", (found) => measured(found, calls, encoded, from)));
});

/**
 * Submits one step: what a signer is asked to sign at once. A wallet signs it as one, a batch or a
 * call. A key signs a transaction for each call of it, and one for all with `Delegation.batching`.
 * Calls are planned first, as {@link SubmitCallsOptions} `batch` says, and have to be one step. It
 * hands them to the network, and does not wait.
 *
 * A failure says that nothing was sent, but for two: `Tx.Partial`, a part was, and `Tx.Lost`, the
 * wallet did not say.
 */
export const submit: <
  const I extends
    | Step<any, any>
    | Call.Call<any, any, any>
    | ReadonlyArray<Call.Call<any, any, any>>,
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
  | TxReverted<
      I extends Step<infer E, any>
        ? E
        : (I extends ReadonlyArray<infer C> ? C : I) extends infer U
          ? U extends { readonly data: Fn.Data<any, infer E, any, any> }
            ? E
            : never
          : never
    >
  // what a type of your own in the calls fails with
  | (I extends Step<any, infer F>
      ? F
      : (I extends ReadonlyArray<infer C> ? C : I) extends infer U
        ? U extends { readonly data: Fn.Data<any, any, any, infer F> }
          ? F
          : never
        : never)
  | Unsaved
  | AbiError
  | SignerError
  | Transport.Error,
  Sender | Transport.Transport | Needs
> = ((input: Input | Step<unknown, unknown>, options?: SubmitCallsOptions) =>
  raised(submitting(input, options))) as never;
