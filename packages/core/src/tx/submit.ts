/**
 * One signature.
 *
 * ```text
 * given calls instead of a step    the step they make together: Tx.plan, which must give one
 * capabilities asked as optional   Sender.capabilities: one the signer does not have is left out
 * every call is encoded            → AbiError: nothing was asked of the signer
 * Sender.submit({ calls, atomic, from, chainId, id, capabilities, fields })
 *   a call would revert            → TxReverted, read with the errors of that call first, when
 *                                    the signer says which, then with those of the others.
 *                                    Nothing was sent
 * a hash whose nonce the signer      eth_getTransactionByHash(hash), once, and for 2 s at most:
 * did not say, as after a wallet     its nonce and what it carries are kept in what is given. A
 *                                    node that does not have it yet, or does not answer: neither
 * ```
 */
import { Effect } from "effect";
import * as Call from "../call/Call.ts";
import type * as Fn from "../contract/Fn.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { Input } from "../internal/calls.ts";
import type * as Address from "../primitives/Address.ts";
import type * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";
import type { SignerRejected, SignerError } from "../signer/errors.ts";
import { type Capabilities, Sender } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import { type TxPartial, type TxReverted, TxUnsupported } from "./errors.ts";
import { merge } from "../internal/merge.ts";
import { reverted } from "./declared.ts";
import { Options } from "./options.ts";
import { origin, plan } from "./plan.ts";
import type { Pending, Step, SubmitOptions } from "./Tx.ts";
import { knownOf } from "./wait/replaced.ts";

const isStep = (input: Input | Step<unknown, unknown>): input is Step<unknown, unknown> =>
  "_tag" in input && input._tag === "Calls";

const notAsOne = () =>
  new TxUnsupported({
    reason: "atomic",
    message:
      "The signer takes these calls one signature at a time: submit each step of Tx.plan, or send them with Tx.send",
  });

/** The one step the calls make together. A signer that would take several signatures cannot. */
const together = Effect.fnUntraced(function* (input: Input, from: Address.Address | undefined) {
  const [step, ...more] = yield* plan(input, from === undefined ? {} : { from });
  if (more.length > 0) return yield* notAsOne();
  // no call: a step of nothing, which asks no signature
  return step ?? { _tag: "Calls" as const, calls: [], atomic: true, ...(yield* origin(from)) };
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

/** How long the node is given to say what a wallet sent: the hash is worth more than the wait. */
const READ_FOR = "2 seconds";

/**
 * What a signer answered, with the nonce of each transaction and what it carries: a wait finds
 * what replaced one by these, after a reload too. A signer that signs in the program says them. A
 * wallet says the hash alone, and the node is asked for the rest: what the node has is what was
 * signed, which the user may have changed from what was asked.
 *
 * What was submitted is submitted: nothing here fails, and what is not known is absent.
 */
const kept = (pending: Pending): Effect.Effect<Pending, never, Transport.Transport> => {
  if (pending._tag === "Handle" || pending.hashes.length === 0) return Effect.succeed(pending);
  if (pending.nonces !== undefined || pending.fields !== undefined) return Effect.succeed(pending);
  return Effect.forEach(pending.hashes, knownOf, { concurrency: "unbounded" }).pipe(
    Effect.timeout(READ_FOR),
    Effect.map((known): Pending => {
      const { _tag, hashes, from, chainId } = pending;
      // a wallet may have another account send it, whose nonce is not one of this account
      const sent = known.flatMap((one) => (one?.sent?.from === from ? one.sent : []));
      if (sent.length < hashes.length) return pending;
      const nonces = sent.map(({ nonce }) => nonce);
      return { _tag, hashes, nonces, calls: sent.map(({ call }) => call), from, chainId };
    }),
    Effect.catch(() => Effect.succeed(pending)),
  );
};

/** One signature: a step, or calls to sign as one. Hands them to the network. Does not wait. */
export const submit: <
  const I extends
    | Step<any, any>
    | Call.Call<any, any, any>
    | ReadonlyArray<Call.Call<any, any, any>>,
>(
  step: I,
  options?: SubmitOptions,
) => Effect.Effect<
  Pending,
  | SignerRejected
  | TxUnsupported
  | TxPartial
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
  | AbiError
  | SignerError
  | Transport.Error,
  Sender | Transport.Transport
> = Effect.fnUntraced(function* (input: Input | Step<unknown, unknown>, given?: SubmitOptions) {
  const options: SubmitOptions = merge(yield* Options, given);
  const step = isStep(input) ? input : yield* together(input, options.from);
  const { calls, atomic, from, chainId } = step;
  if (calls.length === 0) return { _tag: "Transactions", hashes: [], from, chainId } as const;
  const signer = yield* Sender;
  const capabilities = yield* offered(options.capabilities, () =>
    signer.capabilities(from, chainId),
  );
  const { id, fields } = options;
  return yield* signer
    .submit({
      calls: yield* Effect.forEach(calls, Call.encode),
      atomic,
      from,
      chainId,
      ...(id !== undefined && { id }),
      ...(Object.keys(capabilities).length > 0 && { capabilities }),
      ...(fields !== undefined && { fields }),
    })
    .pipe(
      Effect.catchTag("EstimateReverted", (found) => Effect.fail(reverted(found, { calls }, []))),
      Effect.flatMap(kept),
    );
}) as never;
