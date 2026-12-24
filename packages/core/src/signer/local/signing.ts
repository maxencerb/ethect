import { Effect } from "effect";
import * as Call from "../../call/Call.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { ask } from "../../internal/ask.ts";
import { chainId as chainOfTransport } from "../../internal/chainId.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import type * as Authorization from "../../rpc/shapes/chain/Authorization.ts";
import type * as Transport from "../../transport/service.ts";
import type { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { SignerRejected, SignerError } from "../errors.ts";
import { Authorizer, Sender, type Signed, Signer, type TypedData } from "../service.ts";
import { sender } from "./sender.ts";

/** Signs a message under EIP-191: text as its UTF-8 bytes, `raw` as those bytes. */
export const signMessage = (
  message: string | { readonly raw: Hex.Hex },
  options: { readonly from?: Address.Address } = {},
): Effect.Effect<Hex.Hex, SignerRejected | SignerError, Signer> =>
  Signer.use((signer) =>
    Effect.flatMap(sender(signer, options.from), (from) =>
      signer.signMessage(from, typeof message === "string" ? Hex.fromUtf8(message) : message.raw),
    ),
  );

/**
 * Signs EIP-712 typed data: what a struct of `TypedData.make` writes, whose message the compiler
 * checks, or data that came as JSON. To approve a token with a signature, use `Permit`.
 */
export const signTypedData = (
  data: TypedData,
  options: { readonly from?: Address.Address } = {},
): Effect.Effect<Hex.Hex, SignerRejected | SignerError, Signer> =>
  Signer.use((signer) =>
    Effect.flatMap(sender(signer, options.from), (from) => signer.signTypedData(from, data)),
  );

/** Signs a call as a transaction, and sends nothing. Most browser wallets cannot. */
export const signTransaction: (
  call: Call.Call<any, any>,
  options?: { readonly from?: Address.Address; readonly fields?: Tx.Fields },
) => Effect.Effect<
  Signed,
  SignerRejected | TxUnsupported | AbiError | SignerError | Transport.Error,
  Sender | Transport.Transport
> = Effect.fnUntraced(function* (call, options = {}) {
  const signer = yield* Sender;
  const from = yield* sender(signer, options.from);
  const encoded = yield* Call.encode(call);
  return yield* signer.signTransaction(from, encoded, options.fields ?? {});
});

/**
 * Signs that an account runs the code of `delegate` as its own (EIP-7702), for a transaction
 * someone else sends. To hand it over as JSON, encode it with `Authorization.schema` of
 * `@ethect/core/rpc`. In a transaction the account sends itself, `Tx.delegate` signs it, for
 * another nonce.
 *
 * ```text
 * service   Authorizer, Transport
 * RPC       eth_getTransactionCount of the account, "pending", unless `nonce` is given
 * ```
 */
export const signAuthorization: (
  delegate: Address.Address,
  options?: {
    readonly from?: Address.Address;
    /** The nonce of the account when the chain reads the authorization. Default its next one. */
    readonly nonce?: number;
    /**
     * Signs for chain id 0 rather than the chain of the transport: whoever holds the
     * authorization can use it on every chain where the account is at that nonce.
     */
    readonly everyChain?: boolean;
  },
) => Effect.Effect<
  Authorization.Authorization,
  SignerRejected | SignerError | Transport.Error,
  Authorizer | Transport.Transport
> = Effect.fnUntraced(function* (delegate, options = {}) {
  const authorizer = yield* Authorizer;
  const from = yield* sender(authorizer, options.from);
  const chainId = options.everyChain === true ? 0 : yield* chainOfTransport;
  const nonce = options.nonce ?? (yield* ask(getTransactionCount(from, "pending")));
  return yield* authorizer.signAuthorization(from, { chainId, address: delegate, nonce });
});
