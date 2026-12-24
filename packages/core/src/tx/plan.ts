/**
 * How many signatures the calls take.
 *
 * ```text
 * from          the option, else the sender's first account      Sender.accounts
 * chainId       the chain of the transport                       eth_chainId, once per transport:
 *                                                                each time on a wallet given for no chain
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
import type * as Transport from "../transport/service.ts";
import { deployed, looked } from "./contract.ts";
import { type TxNoContract, TxUnsupported } from "./errors.ts";
import { merge } from "../internal/merge.ts";
import { Options } from "./options.ts";
import type { PlanOptions, Step } from "./Tx.ts";

/** Whether several calls were given, and not one. */
export const isCalls = (input: Input): input is Calls => Array.isArray(input);

/** Who sends, and on which chain: what every step says. */
export const origin = (
  from: Address.Address | undefined,
): Effect.Effect<
  Pick<Step, "from" | "chainId">,
  SignerError | Transport.Error,
  Sender | Transport.Transport
> => Sender.use((signer) => Effect.all({ from: sender(signer, from), chainId }));

const notAsOne = () =>
  new TxUnsupported({
    reason: "atomic",
    message:
      'The signer cannot run several calls as one, all or nothing. Plan them with batch: "auto" or "never" instead',
  });

// The types of the four functions are written with public names alone, helpers of
// `src/internal/` left out: a program that exports what one of them gives, with
// `declaration: true`, has to be able to name every part of it.

/** How many signatures the calls take, and what is in each. Asks nothing of the user. */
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
  const { batch = "auto", from: asked } = merge(yield* Options, given);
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
    // One call is one signature, and so is each call when none may go together: nothing to ask.
    if (calls.length < 2 || batch === "never") return each;
    const signer = yield* Sender;
    const can = yield* signer.capabilities(from, chainId);
    if (can.atomic !== "unsupported") return [step(calls, true)];
    if (batch === "atomic") return yield* notAsOne();
    return can.unattended ? [step(calls, false)] : each;
  });
  const [steps] = yield* Effect.all([split, deployed({ calls, from, chainId })], {
    concurrency: "unbounded",
  });
  // looked at here, so not once more when it is submitted: a click waits for no node
  if (steps[0] !== undefined) looked(steps[0]);
  return steps;
}) as never;
