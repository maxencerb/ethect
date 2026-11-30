import { Effect, Option } from "effect";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import type * as Address from "../../primitives/Address.ts";
import { type Error, Transport } from "../../transport/service.ts";
import { SignerError } from "../errors.ts";
import { type Capabilities, Signer } from "../service.ts";
import { sender } from "./sender.ts";

/** A node that could not say its chain, as the failure of what was asked of the signer. */
const unreachable = (error: Error) =>
  error._tag === "RpcError"
    ? new SignerError({ reason: "Unknown", message: error.message, cause: error })
    : new SignerError({ reason: "Disconnected", message: error.message });

/** The chain of the transport in context. Without a transport, nothing says which chain is meant. */
const chain: Effect.Effect<number, SignerError> = Effect.flatMap(
  Effect.serviceOption(Transport),
  Option.match({
    onNone: () =>
      Effect.fail(
        new SignerError({
          reason: "UnknownChain",
          message:
            "Signer.capabilities was given no chainId, and there is no transport in context to say which chain is meant",
        }),
      ),
    onSome: (transport) =>
      transportChainId.pipe(
        Effect.provideService(Transport, transport),
        Effect.mapError(unreachable),
      ),
  }),
);

/**
 * What the signer can do for an account on a chain. Default: its first
 * account, on the chain of the transport in context.
 */
export const capabilities = (
  options: { readonly from?: Address.Address; readonly chainId?: number } = {},
): Effect.Effect<Capabilities, SignerError, Signer> =>
  Signer.use((signer) =>
    Effect.gen(function* () {
      const from = yield* sender(signer, options.from);
      return yield* signer.capabilities(from, options.chainId ?? (yield* chain));
    }),
  );
