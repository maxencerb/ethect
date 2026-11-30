import type { Effect, Layer } from "effect";
import { todoLayer } from "../../internal/todo.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type { SignerError } from "../errors.ts";
import type { Signer } from "../service.ts";
import type { LocalOptions } from "./nonces.ts";

/** Anything that signs a digest: a KMS, an HSM. The three signatures are built from it. */
export const fromSign: (
  account: {
    readonly address: Address.Address;
    readonly sign: (digest: Hex.Hex) => Effect.Effect<Hex.Hex, SignerError>;
  },
  options?: LocalOptions,
) => Layer.Layer<Signer> = () => todoLayer("Signer.fromSign");
