import type { Layer } from "effect";
import { todoLayer } from "../../internal/todo.ts";
import type { Signer } from "../service.ts";

/** Several signers as one: `from` picks the account. */
export const all: <const L extends ReadonlyArray<Layer.Layer<Signer, any, any>>>(
  ...signers: L
) => Layer.Layer<Signer, Layer.Error<L[number]>, Layer.Services<L[number]>> = () =>
  todoLayer("Signer.all");
