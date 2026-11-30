import type { Effect } from "effect";
import type { AsCalls, Env, ErrorsOf, Input } from "../internal/calls.ts";
import { todo } from "../internal/todo.ts";
import type { SignerError } from "../signer/errors.ts";
import type * as Transport from "../transport/service.ts";
import type { TxUnsupported } from "./errors.ts";
import type { PlanOptions, Step } from "./Tx.ts";

/** How many signatures the calls take, and what is in each. Asks nothing of the user. */
export const plan: <const I extends Input>(
  calls: I,
  options?: PlanOptions,
) => Effect.Effect<
  ReadonlyArray<Step<ErrorsOf<AsCalls<I>>>>,
  TxUnsupported | SignerError | Transport.Error,
  Env
> = () => todo("Tx.plan");
