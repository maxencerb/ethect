/**
 * The Safe around the page, as an EIP-1193 provider that says what EIP-5792 says.
 *
 * | The wallet is asked                   | The page around is asked                                  |
 * | ------------------------------------- | --------------------------------------------------------- |
 * | `eth_accounts`, `eth_requestAccounts` | nothing: the Safe, which the handshake named              |
 * | `eth_chainId`                         | nothing: the chain of the Safe                            |
 * | `wallet_getCapabilities`              | nothing: `atomic` is `"supported"`                        |
 * | `wallet_sendCalls`                    | `sendTransactions`. The id of the batch is the safeTxHash |
 * | `eth_sendTransaction`                 | the same, with one call. It answers the safeTxHash too    |
 * | `wallet_getCallsStatus`               | `getTxBySafeTxHash`, then the receipt, by `rpcCall`       |
 * | `personal_sign`                       | `signMessage`, with the text                              |
 * | `eth_signTypedData_v4`                | `signTypedMessage`                                        |
 * | `wallet_switchEthereumChain`          | nothing: refused, but for its own chain                   |
 * | anything else                         | nothing: 4200                                             |
 *
 * ```text
 * a prompt          prompt.ts: one at a time, and for the Safe of this page alone
 * a batch           batches.ts: given to the owners, then asked about
 * a message         signing.ts: signed by as many owners as it takes
 * the page closes   4900, for what was still asked
 * ```
 *
 * The `gas` of a transaction is left out. Safe{Wallet} would make it a limit of the Safe's own,
 * with which calls that fail are in a transaction that succeeds.
 */
import { Effect, Schema, type Scope } from "effect";
import * as Capability from "../../internal/capability.ts";
import { codes } from "../../internal/rpcCodes.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Method from "../../rpc/Method.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import * as Made from "../../transport/made.ts";
import type { Identity } from "./answers.ts";
import { batches } from "./batches.ts";
import { node } from "./node.ts";
import { prompting } from "./prompt.ts";
import { type Refusal, refuse } from "./refusal.ts";
import type { SafeApp } from "./service.ts";
import { signing } from "./signing.ts";

/** A method of the wallet: its params are read and its result is written with its schemas. */
const serve = <M extends Method.Any>(
  method: M,
  respond: (...args: Parameters<M>) => Effect.Effect<M["result"]["Type"], Refusal, SafeApp>,
): readonly [string, (params: unknown) => Effect.Effect<unknown, Refusal, SafeApp>] => {
  const decode = Schema.decodeUnknownEffect(method.params as Schema.Codec<Parameters<M>>);
  const encode = Schema.encodeEffect(method.result as Schema.Codec<unknown>);
  return [
    method.method,
    (params) =>
      decode(params).pipe(
        Effect.mapError(({ message }): Refusal => ({ code: codes.InvalidParams, message })),
        Effect.flatMap((args) => respond(...args)),
        Effect.flatMap((result) =>
          Effect.mapError(encode(result), ({ message }): Refusal => ({
            code: codes.InternalError,
            message,
          })),
        ),
      ),
  ];
};

/** A wallet over the Safe, until the scope closes. */
export const make: (
  safe: Identity,
) => Effect.Effect<Eip1193.Provider, never, SafeApp | Scope.Scope> = Effect.fnUntraced(
  function* (safe) {
    const page = yield* node;
    const prompt = prompting(safe, page);
    const { callsStatus, send, sendAs } = batches(safe, page, prompt);
    const { personalSign, signTypedData } = signing(safe, page, prompt);

    const isSafe = (account: Address.Address | undefined) =>
      account === undefined || account === safe.address
        ? Effect.void
        : refuse(codes.Unauthorized, `The Safe around the page is ${safe.address}, not ${account}`);

    const methods = new Map([
      serve(Wallet.accounts, () => Effect.succeed([safe.address])),
      serve(Wallet.requestAccounts, () => Effect.succeed([safe.address])),
      serve(Wallet.chainId, () => Effect.succeed(safe.chainId)),
      serve(Wallet.getCapabilities, (_account, chainIds) =>
        Effect.succeed(
          chainIds?.includes(safe.chainId) === false
            ? {}
            : { [safe.chainId]: { atomic: { status: "supported" } } },
        ),
      ),
      serve(Wallet.sendCalls, ({ calls, capabilities, chainId, from, id }) =>
        Effect.gen(function* () {
          yield* isSafe(from);
          if (chainId !== safe.chainId) {
            return yield* refuse(
              codes.UnsupportedChainId,
              `The Safe is on chain ${safe.chainId}, and the calls are for chain ${chainId}`,
            );
          }
          const lacking = Capability.required(
            capabilities,
            ...calls.map((call) => call.capabilities),
          );
          if (lacking !== undefined) {
            return yield* refuse(
              codes.UnsupportedNonOptionalCapability,
              `Safe{Wallet} has no capability "${lacking}"`,
            );
          }
          return { id: yield* id === undefined ? send(calls) : sendAs(id, calls) };
        }),
      ),
      serve(Wallet.getCallsStatus, callsStatus),
      serve(Wallet.sendTransaction, ({ chainId = safe.chainId, data, from, to, value }) =>
        chainId === safe.chainId
          ? Effect.andThen(isSafe(from), send([{ to, data, value }]))
          : refuse(
              codes.InvalidParams,
              `The Safe is on chain ${safe.chainId}, and the transaction is for chain ${chainId}`,
            ),
      ),
      serve(Wallet.personalSign, (message, account) =>
        Effect.andThen(isSafe(account), personalSign(message)),
      ),
      serve(Wallet.signTypedDataV4, (account, text) =>
        Effect.andThen(isSafe(account), signTypedData(text)),
      ),
      serve(Wallet.switchEthereumChain, ({ chainId }) =>
        chainId === safe.chainId
          ? Effect.void
          : refuse(
              codes.UnsupportedMethod,
              `a Safe is on one chain, and this one is on ${safe.chainId}. Open a Safe of chain ${chainId} in Safe{Wallet}`,
            ),
      ),
    ]);

    // It tells the app nothing: Safe{Wallet} does not say when its user goes to another Safe. The
    // next prompt finds out.
    const { provider } = yield* Made.make(
      (method, params) =>
        methods.get(method)?.(params) ??
        refuse(codes.UnsupportedMethod, `Safe{Wallet} does not serve ${method} to a page`),
    );
    return provider;
  },
);
