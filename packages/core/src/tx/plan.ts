/**
 * How many signatures the calls take.
 *
 * ```text
 * chainId       the chain of the transport, before the wallet    eth_chainId, once per transport:
 *               is asked anything                                each time on a wallet given for no chain
 * from          the option, else the sender's first account      Sender.accounts
 * capabilities  for several calls that may go together           Sender.capabilities(from, chainId)
 *               a wallet: wallet_getCapabilities, kept per account and chain. One that does
 *               not answer within capabilitiesRequestTimeout (3 s) has none: one per call
 * the first call is looked at, beside the capabilities: is its contract there, contract.ts
 *
 *                                  "auto"          "atomic"         "never"
 * atomic "supported" or "ready"    one step        one step         one per call
 * unattended (a local key)         one step *      TxUnsupported    one per call
 * neither                          one per call    TxUnsupported    one per call
 *
 * * `atomic: false` on that step: the calls go out together, not as one.
 *
 * A call without `to`, a deployment, is never one of several run as one: no wallet is known to
 * take one in a batch. Under "auto" it is a step of its own, with the calls before it in one step
 * and those after it in another. Under "atomic" it is TxUnsupported Creation. So is a list that
 * has one, under any batch, for a signer that deploys nothing (`creates: false`): it is asked what
 * it can do before any call goes out. So it is for a wallet that runs calls as one for an account
 * that is a contract (`eth_getCode`): it takes each call as a batch, a lone one too.
 * ```
 */
import { Effect } from "effect";
import { chainId } from "../internal/chainId.ts";
import type * as Call from "../call/Call.ts";
import type * as Fn from "../contract/Fn.ts";
import type { Calls, Input } from "../internal/calls.ts";
import type * as Address from "../primitives/Address.ts";
import type { SignerError } from "../signer/errors.ts";
import { sender } from "../signer/local/sender.ts";
import { Sender } from "../signer/service.ts";
import * as Account from "../signer/wallet/account.ts";
import type * as Transport from "../transport/service.ts";
import { deployed, looked } from "./contract.ts";
import { creation, type TxNoContract, TxUnsupported } from "./errors.ts";
import { merge } from "../internal/merge.ts";
import { Options } from "./options.ts";
import type { PlanOptions, SendOptions, Step } from "./Tx.ts";

/** Whether several calls were given, and not one. */
export const isCalls = (input: Input): input is Calls => Array.isArray(input);

/** Who sends, and on which chain: what every step says. */
export const origin = (
  from: Address.Address | undefined,
): Effect.Effect<
  Pick<Step, "from" | "chainId">,
  SignerError | Transport.Error,
  Sender | Transport.Transport
> => Sender.use((signer) => Effect.all({ chainId, from: sender(signer, from) }));

const notAsOne = () =>
  new TxUnsupported({
    reason: { _tag: "Atomic" },
    message:
      'The signer cannot run several calls as one, all or nothing. A key can, with Delegation.batching. Or plan them with batch: "auto" or "never"',
  });

const createsNothing = () =>
  new TxUnsupported({
    reason: { _tag: "Creation" },
    message:
      "The signer sends calls to contracts, and a deployment, a call without `to`, is none: nothing was sent. Deploy.deterministic deploys through a factory, with a call the signer takes",
  });

// The types of the four functions are written with public names alone, helpers of
// `src/internal/` left out: a program that exports what one of them gives, with
// `declaration: true`, has to be able to name every part of it.

/** Whether a call deploys a contract itself: it has no address. */
export const creates = (call: Calls[number]): boolean => call.to === undefined;

/** The calls in order, those that may run as one together, and each deployment alone. */
const apart = (calls: Calls): ReadonlyArray<Calls> => {
  const groups: Array<Array<Calls[number]>> = [];
  calls.forEach((call, index) => {
    const before = calls[index - 1];
    if (before === undefined || creates(call) || creates(before)) groups.push([call]);
    else groups.at(-1)!.push(call);
  });
  return groups;
};

/** Says how many signatures the calls take, and what is in each. Asks nothing of the user. */
export const plan: <
  const I extends Call.Call<any, any, any> | ReadonlyArray<Call.Call<any, any, any>>,
>(
  calls: I,
  options?: PlanOptions,
) => Effect.Effect<
  // a step holds the errors its calls declare, and what a type of your own in them fails with:
  // those of a list, or of the one call given
  ReadonlyArray<
    Step<
      (I extends ReadonlyArray<infer C> ? C : I) extends infer U
        ? U extends { readonly data: Fn.Data<any, infer E, any, any> }
          ? E
          : never
        : never,
      (I extends ReadonlyArray<infer C> ? C : I) extends infer U
        ? U extends { readonly data: Fn.Data<any, any, any, infer F> }
          ? F
          : never
        : never
    >
  >,
  TxUnsupported | TxNoContract | SignerError | Transport.Error,
  Sender | Transport.Transport
> = Effect.fnUntraced(function* (input: Input, given?: PlanOptions) {
  const { batch = "auto", from: asked, fields }: SendOptions = merge(yield* Options, given);
  const calls = isCalls(input) ? input : [input];
  const { from, chainId } = yield* origin(asked);
  const step = (calls: Calls, atomic: boolean): Step<unknown, unknown> => ({
    _tag: "Calls",
    calls,
    atomic,
    from,
    chainId,
  });
  const each = calls.map((call) => step([call], true));
  const split = Effect.gen(function* () {
    const deploys = calls.some(creates);
    // One call is one signature, and so is each call when none may go together: nothing to ask,
    // but of a deployment, which would be refused once the calls before it went out.
    if (calls.length < 2 || (batch === "never" && !deploys)) return each;
    const signer = yield* Sender;
    const can = yield* signer.capabilities(from, chainId);
    if (deploys) {
      const nothing =
        can.creates === false ||
        (can.atomic === "supported" && !can.unattended && (yield* Account.make()(from, chainId)));
      if (nothing) return yield* createsNothing();
    }
    if (batch === "never") return each;
    if (can.atomic !== "unsupported") {
      if (batch === "atomic" && deploys) return yield* creation();
      return apart(calls).map((group) => step(group, true));
    }
    if (batch === "atomic") return yield* notAsOne();
    return can.unattended ? [step(calls, false)] : each;
  });
  const [steps] = yield* Effect.all([split, deployed({ calls, from, chainId }, fields)], {
    concurrency: "unbounded",
  });
  // looked at here, so not once more when it is submitted: a click waits for no node
  if (steps[0] !== undefined) looked(steps[0]);
  return steps;
}) as never;
