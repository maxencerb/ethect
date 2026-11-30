/** A signer for tests of sending, over the accounts a node has unlocked: no key, no signing code. */
import type { Layer } from "effect";
import { todoLayer } from "../internal/todo.ts";
import type { Signer } from "../signer/service.ts";

/** A `Signer` over the accounts a node has unlocked: no key, for tests of `Tx`. */
export const layer: (options?: {
  readonly atomic?: "supported" | "ready" | "unsupported";
  readonly unattended?: boolean;
}) => Layer.Layer<Signer> = () => todoLayer("TestSigner.layer");
