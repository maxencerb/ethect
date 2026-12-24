/**
 * What an EIP-1193 provider is made of, whatever is behind it: the errors it rejects with, how it
 * answers a request, and its listeners.
 */
import { Cause, type Context, Effect, Exit } from "effect";
import type * as Eip1193 from "@ethect/core/Eip1193";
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

/** What a request is rejected with: an `Error` with the `code` EIP-1193 asks for. */
export class ProviderError extends Error {
  readonly code: number;
  readonly data?: unknown;
  constructor(
    code: number,
    message: string,
    { data, ...options }: { readonly data?: unknown; readonly cause?: unknown } = {},
  ) {
    super(message, options);
    this.code = code;
    if (data !== undefined) this.data = data;
  }
  override get name() {
    return "ProviderError";
  }
}

type Failure = WalletConnectError | RelayError;

const codeOf = ({ reason }: Failure): number => {
  switch (reason) {
    case "TooLong":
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
 * A failure of ours as the error of a provider. What reads a provider keeps the `data` of an error,
 * and drops its `cause`: the reason is in both.
 */
export const failure = (error: Failure, code = codeOf(error)): ProviderError =>
  new ProviderError(code, error.message, {
    data: { _tag: error._tag, reason: error.reason },
    cause: error,
  });

/**
 * Why WalletConnect failed, of a failure that came through `Connection` or a signer: `"NoAnswer"`,
 * `"Unreachable"`, `"ProjectId"`. `undefined` for the failure of the wallet, or of another one.
 */
export const reasonOf = ({
  cause,
}: Signer.Error): WalletConnectError["reason"] | RelayError["reason"] | undefined => {
  if (cause?._tag !== "RpcError") return undefined;
  const { _tag, reason } = Read.fields(cause.data);
  return _tag === "WalletConnectError" || _tag === "RelayError"
    ? (reason as Failure["reason"])
    : undefined;
};

/**
 * `request` of a provider. A page gives up a request by not reading its answer: a wallet cannot be
 * told to stop asking.
 */
export const answering =
  (
    context: Context.Context<never>,
    answer: (method: string, params: unknown) => Effect.Effect<unknown, unknown>,
  ): Eip1193.Provider["request"] =>
  ({ method, params }) =>
    Effect.runPromiseExitWith(context)(answer(method, params)).then((exit) => {
      if (Exit.isSuccess(exit)) return exit.value;
      throw Cause.squash(exit.cause);
    });

export interface Listeners extends Pick<Eip1193.Provider, "on" | "removeListener"> {
  readonly emit: (event: string, payload: unknown) => void;
}

export const listeners = (): Listeners => {
  const byEvent = new Map<string, Set<(payload: any) => void>>();
  return {
    on: (event, listener) => {
      byEvent.set(event, (byEvent.get(event) ?? new Set()).add(listener));
    },
    removeListener: (event, listener) => {
      byEvent.get(event)?.delete(listener);
    },
    // A listener may leave, or make another one leave, while it is called. One that throws keeps
    // nothing from the others: its error is the page's to see, as for any event of a browser.
    emit: (event, payload) => {
      const called = Array.from(byEvent.get(event) ?? []);
      for (const listener of called) {
        try {
          listener(payload);
        } catch (error) {
          queueMicrotask(() => {
            throw error;
          });
        }
      }
    },
  };
};
