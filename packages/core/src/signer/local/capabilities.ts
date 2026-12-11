import { Effect } from "effect";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import type * as Address from "../../primitives/Address.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { SignerError } from "../errors.ts";
import { type Capabilities, Sender } from "../service.ts";
import { sender } from "./sender.ts";

/** A node that could not say its chain, as the failure of what was asked of the signer. */
const unreachable = (error: Error) =>
  error._tag === "RpcError"
    ? new SignerError({ reason: "Unknown", message: error.message, cause: error })
    : new SignerError({ reason: "Disconnected", message: error.message });

/** The chain of the transport in context. */
const chain = Effect.mapError(transportChainId, unreachable);

/**
 * What the signer can do for an account on a chain. Default: its first account.
 *
 * With a `chainId` it needs a `Sender` and nothing else. Without one, the chain
 * is the one of the transport in context, which it then needs.
 */
export const capabilities: {
  (options: {
    readonly chainId: number;
    readonly from?: Address.Address;
  }): Effect.Effect<Capabilities, SignerError, Sender>;
  (options?: {
    readonly from?: Address.Address;
  }): Effect.Effect<Capabilities, SignerError, Sender | Transport>;
} = (
  options?: { readonly chainId?: number; readonly from?: Address.Address },
  // the transport is needed by the second form alone, which its signature says
): Effect.Effect<Capabilities, SignerError, any> =>
  Sender.use((signer) =>
    Effect.gen(function* () {
      const from = yield* sender(signer, options?.from);
      return yield* signer.capabilities(from, options?.chainId ?? (yield* chain));
    }),
  );
