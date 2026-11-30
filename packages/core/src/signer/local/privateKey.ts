import type { Layer, Redacted } from "effect";
import { todoLayer } from "../../internal/todo.ts";
import type { SignerError } from "../errors.ts";
import type { Signer } from "../service.ts";
import type { LocalOptions } from "./nonces.ts";

/**
 * A local key. Always a `Redacted`: a plain string does not compile, and the key is never
 * written anywhere. A value that is not a key fails the layer with `SignerError` `"InvalidKey"`.
 * It uses the `Transport` of whoever calls it: one key works on several chains.
 */
export const privateKey: (
  key: Redacted.Redacted<string>,
  options?: LocalOptions,
) => Layer.Layer<Signer, SignerError> = () => todoLayer("Signer.privateKey");
