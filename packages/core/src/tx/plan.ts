/**
 * How many signatures the calls take.
 *
 * ```text
 * from          the option, else the signer's first account      Signer.accounts
 * chainId       the chain of the transport                       eth_chainId, once per transport
 * capabilities  for several calls that may go together           Signer.capabilities(from, chainId)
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
import type { AsCalls, Calls, Env, ErrorsOf, Input } from "../internal/calls.ts";
import type * as Address from "../primitives/Address.ts";
import type { SignerError } from "../signer/errors.ts";
import { sender } from "../signer/local/sender.ts";
import { Signer } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import { TxUnsupported } from "./errors.ts";
import type { PlanOptions, Step } from "./Tx.ts";

/** Whether several calls were given, and not one. */
export const isCalls = (input: Input): input is Calls => Array.isArray(input);

/** Who sends, and on which chain: what every step says. */
export const origin = (
  from: Address.Address | undefined,
): Effect.Effect<Pick<Step, "from" | "chainId">, SignerError | Transport.Error, Env> =>
  Signer.use((signer) => Effect.all({ from: sender(signer, from), chainId }));

const notAsOne = () =>
  new TxUnsupported({
    reason: "atomic",
    message:
      'The signer cannot run several calls as one, all or nothing. Plan them with batch: "auto" or "never" instead',
  });

/** How many signatures the calls take, and what is in each. Asks nothing of the user. */
export const plan: <const I extends Input>(
  calls: I,
  options?: PlanOptions,
) => Effect.Effect<
  ReadonlyArray<Step<ErrorsOf<AsCalls<I>>>>,
  TxUnsupported | SignerError | Transport.Error,
  Env
> = (input: Input, { batch = "auto", from: asked }: PlanOptions = {}) =>
  Effect.gen(function* () {
    const calls = isCalls(input) ? input : [input];
    const { from, chainId } = yield* origin(asked);
    const step = (calls: Calls, atomic: boolean): Step => ({
      _tag: "Calls",
      calls,
      atomic,
      from,
      chainId,
    });
    const each = calls.map((call) => step([call], true));
    // One call is one signature, and so is each call when none may go together: nothing to ask.
    if (calls.length < 2 || batch === "never") return each;
    const signer = yield* Signer;
    const can = yield* signer.capabilities(from, chainId);
    if (can.atomic !== "unsupported") return [step(calls, true)];
    if (batch === "atomic") return yield* notAsOne();
    return can.unattended ? [step(calls, false)] : each;
  }) as never;
