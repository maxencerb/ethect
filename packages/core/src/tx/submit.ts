import type { Effect } from "effect";
import type { AbiError } from "../errors/AbiError.ts";
import type { AsCalls, Env, ErrorsOf, Input } from "../internal/calls.ts";
import { todo } from "../internal/todo.ts";
import type { Rejected, SignerError } from "../signer/errors.ts";
import type * as Transport from "../transport/service.ts";
import type { TxPartial, TxReverted, TxUnsupported } from "./errors.ts";
import type { Pending, Step, SubmitOptions } from "./Tx.ts";

/** One signature: a step, or calls to sign as one. Hands them to the network. Does not wait. */
export const submit: <const I extends Input | Step<any>>(
  step: I,
  options?: SubmitOptions,
) => Effect.Effect<
  Pending,
  | Rejected
  | TxUnsupported
  | TxPartial
  | TxReverted<I extends Step<infer E> ? E : ErrorsOf<AsCalls<I>>>
  | AbiError
  | SignerError
  | Transport.Error,
  Env
> = () => todo("Tx.submit");
