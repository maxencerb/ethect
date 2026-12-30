import { Effect, type Scope } from "effect";
import { addListener } from "../../internal/provider.ts";
import type { Address } from "../../primitives/Address.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { requests } from "../../transport/requests.ts";
import { Transport } from "../../transport/service.ts";
import type { SignerError, SignerRejected } from "../errors.ts";

/**
 * Sends a request to the wallet: it runs on the transport over the wallet's
 * provider, which the signer keeps to itself. The `Transport` of an
 * application is its node, and is never that one.
 */
export type Link = <A, E>(request: Effect.Effect<A, E, Transport>) => Effect.Effect<A, E>;

/** Sends requests to the wallet of a provider. */
export const over = (provider: Eip1193.Provider): Link =>
  Effect.provideService(Transport, requests(provider));

/**
 * Asks for a signature of an account, once the wallet is on the chain it is for. That may take a
 * while, so the account is looked at last: right before the prompt.
 */
export type Prompt = <A, E>(
  account: Address,
  chainId: number,
  what: "Send" | "Sign",
  sign: Effect.Effect<A, E>,
) => Effect.Effect<A, E | SignerRejected | SignerError>;

/** Fails when the wallet is not to be asked for an account. */
export type Shares = (account: Address) => Effect.Effect<void, SignerError>;

/**
 * Listens to events of the wallet until the scope closes, and says whether it
 * could. A provider that cannot be listened to never says that something
 * changed: what it answers cannot be kept, and it is asked every time.
 */
export const listen = (
  provider: Eip1193.Provider,
  listeners: Readonly<Record<string, (payload: unknown) => void>>,
): Effect.Effect<boolean, never, Scope.Scope> =>
  Effect.isSuccess(
    Effect.forEach(
      Object.entries(listeners),
      ([event, listener]) => addListener(provider, event, listener),
      { discard: true },
    ),
  );
