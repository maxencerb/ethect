import type { Duration, Layer } from "effect";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { both, type Sender, type Signer } from "../service.ts";
import { make } from "./make.ts";

/**
 * Layer: an EIP-1193 wallet. It signs and sends.
 *
 * A send is for the chain of the transport in context. `onWrongChain` says what happens when
 * the wallet is on another one: `"switch"` (the default) asks the wallet to change chain
 * first, `"fail"` fails with `SignerError` `"ChainMismatch"`.
 *
 * A plan of several calls asks the wallet what it can do (`wallet_getCapabilities`), and waits
 * `capabilitiesRequestTimeout` at most, 3 seconds by default. With no answer by then, it plans
 * one signature per call. The ask goes on, and its answer is kept for the next plan.
 */
export const wallet = (
  provider: Eip1193.Provider,
  options?: {
    readonly onWrongChain?: "switch" | "fail";
    readonly capabilitiesRequestTimeout?: Duration.Input;
  },
): Layer.Layer<Signer | Sender> => both(make(provider, options));
