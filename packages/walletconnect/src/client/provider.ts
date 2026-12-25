/** What an EIP-1193 provider is made of, whatever is behind it, and the errors it rejects with. */
import { type Context, Effect, Option, Scope } from "effect";
import * as Eip1193 from "@ethect/core/Eip1193";
import type * as Signer from "@ethect/core/Signer";
import type { WalletConnectError } from "../protocol/errors.ts";
import * as Read from "../protocol/read.ts";
import type { RelayError } from "../relay/errors.ts";

/** The codes of EIP-1193, and of the wallets, that this provider answers with. */
export const codes = {
  rejected: 4001,
  unsupported: 4200,
  disconnected: 4900,
  chainDisconnected: 4901,
  unknownChain: 4902,
  invalidParams: -32602,
  internal: -32603,
} as const;

/** What a request is rejected with: core makes an `Error` of it. */
export interface Rejection {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

type Failure = WalletConnectError | RelayError;

const codeOf = ({ reason }: Failure): number => {
  switch (reason._tag) {
    case "TooLong":
    case "InvalidOption":
      return codes.invalidParams;
    case "NoAnswer":
    case "Unsupported":
    case "InvalidUri":
      return codes.internal;
    default:
      // the relay is away, or the session is over: there is nobody to ask
      return codes.disconnected;
  }
};

/**
 * Said in the `data` of a request that no wallet can have: core reads it, and a payment that fails
 * so is one to make again. Without it, core says that it may have been sent.
 */
export const unsent = { sent: false } as const;

/** The failures of a request that went out. Every other one comes before it does. */
const isInDoubt = ({ reason }: Failure): boolean =>
  reason._tag === "NoAnswer" || reason._tag === "Unconfirmed";

/** A failure of ours as the error of a provider, with its reason in what a caller can read. */
export const failure = (error: Failure, code = codeOf(error)): Rejection => ({
  code,
  message: error.message,
  data: { _tag: error._tag, reason: error.reason, ...(isInDoubt(error) ? {} : unsent) },
});

/**
 * Why WalletConnect failed, of a failure that came through `Connection` or a signer: `NoAnswer`,
 * `Unreachable`, `ProjectId`. None for the failure of the wallet, or of another one.
 */
export const reasonOf = ({
  cause,
}: Signer.Error): Option.Option<WalletConnectError["reason"] | RelayError["reason"]> => {
  if (cause?._tag !== "RpcError") return Option.none();
  const { _tag, reason } = Read.fields(cause.data);
  return _tag === "WalletConnectError" || _tag === "RelayError"
    ? Option.some(reason as Failure["reason"])
    : Option.none();
};

/**
 * A provider of `answer`. A session names the chain of each request, so a request that waits on the
 * phone stays on its own. It is never closed: a request that comes, or still waits, once the layer
 * is closed is for `answer` to say why it has no answer, and whether the wallet may have it.
 */
export const make = (
  context: Context.Context<never>,
  answer: (method: string, params: unknown) => Effect.Effect<unknown, Rejection>,
) => {
  const { emit, provider } = Effect.runSyncWith(context)(
    Effect.provideService(Eip1193.make(answer), Scope.Scope, Scope.makeUnsafe()),
  );
  return { emit, provider: { ...provider, namesChain: true } as const };
};
