import type { Layer } from "effect";
import { todoLayer } from "../../internal/todo.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import type { Signer } from "../service.ts";

/**
 * An EIP-1193 wallet.
 *
 * A send is for the chain of the transport in context. `onWrongChain` says what happens when
 * the wallet is on another one: `"switch"` (the default) asks the wallet to change chain
 * first, `"fail"` fails with `SignerError` `"ChainMismatch"`.
 */
export const wallet: (
  provider: Eip1193.Provider,
  options?: { readonly onWrongChain?: "switch" | "fail" },
) => Layer.Layer<Signer> = () => todoLayer("Signer.wallet");
